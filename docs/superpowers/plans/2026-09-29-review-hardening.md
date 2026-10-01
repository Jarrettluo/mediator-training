# 评审整改 Implementation Plan（生产级加固）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地早前代码评审剩余的 8 项整改（鉴权与回合/评委死代码已分别在上轮与 `1a9d850` 完成），把后端会话生命周期、断线处理、SQLite 阻塞、前端重连韧性、依赖与死代码修到生产级。

**Architecture:** 全部改动集中在会话生命周期（`session_manager`/`main.py ws_endpoint`/`aliyun_client`）与前端重连路径。断线策略已确认「快速失败」：阿里云上游断开 → 标记 dead → 通知前端 → 前端优雅结束；不自动重连。SQLite 同步阻塞用 `asyncio.to_thread` 消除，不引入 aiosqlite。

**Tech Stack:** FastAPI/Starlette、Python stdlib（`asyncio.to_thread`）、websockets 12、原生 ES module 前端。

**Spec:** 无独立 spec 文件；本计划即规格，逐条约束见 Global Constraints。

## Global Constraints

- 依赖上限：**不新增任何第三方库**。SQLite 阻塞用 stdlib `asyncio.to_thread`，不引入 aiosqlite。
- 断线策略：**只快速失败，不自动重连**。`AliyunClient` 断开后置 dead，`send_audio` 抛错短路；不尝试重连/重灌上下文。
- 会话清理必须**幂等**：`_finalize_session` / `_safe_end` 无论被调用多少次都安全，`end_session` 行重复 UPDATE 无害。
- `TranscriptLog.append` / `.freeze` **保持同步签名不变**（`test_transcript_log.py` / `test_history_store.py` 依赖它们同步写库）；异步调用点用 `asyncio.to_thread` 包一层，不改方法签名。
- 前端 `training.js` 无自动化测试（CLAUDE.md 已知缺口），本次只改其 `session_started` 幂等分支，验证走 `scripts/qa_manual.md` 手工清单 + 现有 `ws.test.mjs`。
- 生产 TODO（不在本计划内落地）：服务器 `.env` 置 `SECURE_COOKIES=true`；空闲回收 reaper 若需要再补。

---

### Task 1: `AliyunClient` 断线快速失败

**Files:**
- Modify: `backend/aliyun_client.py`
- Test: `backend/tests/test_aliyun_client.py`

**Interfaces:**
- Produces：`AliyunClient.dead: bool`（property）、`AliyunClient._mark_dead()`（async，幂等，触发 `on_disconnect` 回调）、`connect(..., on_disconnect=None)` 新参数、`_callbacks["on_disconnect"]`。
- 后续任务消费：Task 5 用 `on_disconnect` 给前端发 `npc_error`。

- [ ] **Step 1: 写失败测试**

```python
# backend/tests/test_aliyun_client.py 追加
import asyncio
from websockets.exceptions import ConnectionClosed

@pytest.mark.asyncio
async def test_mark_dead_fires_on_disconnect_once():
    client = AliyunClient(api_key="sk-test", ws_url="wss://test", voice="v", system_prompt="x")
    on_disconnect = AsyncMock()
    client._callbacks["on_disconnect"] = on_disconnect
    await client._mark_dead()
    await client._mark_dead()  # 第二次应 no-op
    assert client.dead is True
    on_disconnect.assert_awaited_once()


@pytest.mark.asyncio
async def test_recv_loop_marks_dead_on_connection_closed(mock_websocket, mock_settings):
    client = AliyunClient(api_key="sk-test", ws_url="wss://test", voice="v", system_prompt="x")
    on_disconnect = AsyncMock()
    client.ws = mock_websocket
    client._running = True
    client._callbacks["on_disconnect"] = on_disconnect
    mock_websocket.recv.side_effect = ConnectionClosed(None, None)
    await client._recv_loop()
    assert client.dead is True
    on_disconnect.assert_awaited_once()


@pytest.mark.asyncio
async def test_send_audio_raises_when_dead(mock_websocket, mock_settings):
    client = AliyunClient(api_key="sk-test", ws_url="wss://test", voice="v", system_prompt="x")
    client._dead = True
    with pytest.raises(AliyunClientError):
        await client.send_audio(b"\x00\x01")
```

- [ ] **Step 2: 运行确认失败**

Run: `cd "C:/Project/python/消费者调解" && PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/test_aliyun_client.py -q`
Expected: FAIL（`AliyunClient` 无 `dead` / `_mark_dead` / `on_disconnect`，`ConnectionClosed` 缺 `on_disconnect` 处理）。

- [ ] **Step 3: 改 `backend/aliyun_client.py`**

`__init__` 里 `self._callbacks = {...}` 追加 `"on_disconnect": None`，并加 `self._dead = False`。新增 property + `_mark_dead`：

```python
    @property
    def dead(self) -> bool:
        return self._dead

    async def _mark_dead(self) -> None:
        if self._dead:
            return
        self._dead = True
        cb = self._callbacks.get("on_disconnect")
        if cb:
            try:
                await cb()
            except Exception:
                logger.exception("on_disconnect callback error")
```

`connect(...)` 签名加 `on_disconnect: Optional[Callable[[], Awaitable[None]]] = None`，函数体内 `self._callbacks["on_disconnect"] = on_disconnect` 且 `self._dead = False`（在建立连接的同一组回调赋值里）。`send_audio` 开头加：

```python
        if self._dead:
            raise AliyunClientError("upstream WebSocket is dead")
```

`close()` 里 `self._running = False` 之后加 `self._dead = True`。`_recv_loop` 的 `except ConnectionClosed` 分支改为 `await self._mark_dead()` 再 `break`；外层 `except Exception` 分支也加 `await self._mark_dead()`。

- [ ] **Step 4: 运行确认通过**

Run: 同上
Expected: PASS（新增 3 个 + 原 7 个全绿）

- [ ] **Step 5: Commit**

```bash
git add backend/aliyun_client.py backend/tests/test_aliyun_client.py
git commit -m "feat(hardening): AliyunClient 断线置 dead + on_disconnect 回调 + send_audio 短路"
```

---

### Task 2: `SessionManager.create` 部分连接回滚

**Files:**
- Modify: `backend/session_manager.py`
- Test: `backend/tests/test_session_manager.py`

- [ ] **Step 1: 写失败测试**

```python
# backend/tests/test_session_manager.py 追加
@pytest.mark.asyncio
async def test_create_rolls_back_partial_connections_on_failure(sample_case_config, mock_settings):
    with patch("backend.session_manager.NpcSession") as MockNpc:
        good = MagicMock(); good.start = AsyncMock(); good.close = AsyncMock()
        bad = MagicMock(); bad.start = AsyncMock(side_effect=RuntimeError("boom")); bad.close = AsyncMock()
        MockNpc.side_effect = [good, bad]
        sm = SessionManager()
        with pytest.raises(RuntimeError):
            await sm.create(sample_case_config, api_key="sk-test", ws_url="wss://test")
        good.close.assert_awaited_once()  # 已启动的第 1 个 NPC 被回滚关闭
        assert sm.list_active() == []      # 不登记半成品会话
```

- [ ] **Step 2: 运行确认失败**

Run: `PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/test_session_manager.py -q`
Expected: FAIL（`good.close` 未被调用，`create` 直接抛错不回滚）

- [ ] **Step 3: 改 `backend/session_manager.py`**

把 `create` 里的 `for npc_id, persona in ...` 循环包进 `try/except`：`try` 内正常 `await npc.start(...)` 并 `npc_sessions[npc_id] = npc`；`except Exception` 分支先 `logger.exception(...)`，再遍历 `npc_sessions.values()` 逐个 `try: await npc.close() except Exception: pass`，然后 `raise`。

- [ ] **Step 4: 运行确认通过**（同上 Expected: PASS）

- [ ] **Step 5: Commit**

```bash
git add backend/session_manager.py backend/tests/test_session_manager.py
git commit -m "fix(hardening): create() 部分启动失败时回滚已建 NPC 连接"
```

---

### Task 3: 同步 SQLite → `asyncio.to_thread`

> 行为等价重构：不改 `db.py` / `transcript_log.py` 任何同步签名，只在 async 调用点包一层。正确性由现有集成测试兜底。

**Files:**
- Modify: `backend/main.py`

- [ ] **Step 1: 改 `backend/main.py` 5 处调用点**

① `create_session` 里 `create_session_row(session_id, req.case_id)` →
```python
    await asyncio.to_thread(create_session_row, session_id, req.case_id)
```

② `api_list_history` 里 `return list_history(limit)` →
```python
    return await asyncio.to_thread(list_history, limit)
```

③ `api_get_history` 里 `detail = get_history(session_id)` →
```python
    detail = await asyncio.to_thread(get_history, session_id)
```

④ `_on_npc_transcript` 里 `self.log.append(TranscriptEntry(...))` → 先构造 entry 再丢线程：
```python
        entry = TranscriptEntry(
            round=1, role=role_label, text=text, npc_id=npc_id,
        )
        await asyncio.to_thread(self.log.append, entry)
```

⑤ `ws_endpoint` 的 `end_session` 分支里 `log.freeze(1)` →
```python
                await asyncio.to_thread(log.freeze, 1)
```

- [ ] **Step 2: 运行现有测试确认行为不变**

Run: `cd "C:/Project/python/消费者调解" && PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q`
Expected: 全部 PASS（65 个，无新增）。若有「未 await coroutine」类警告即说明漏改，回去补。

- [ ] **Step 3: Commit**

```bash
git add backend/main.py
git commit -m "perf(hardening): DB 写入切到 asyncio.to_thread 消除事件循环阻塞"
```

---

### Task 4: WS 断开 → 会话清理（修会话泄漏）

**Files:**
- Modify: `backend/main.py`
- Test: `backend/tests/test_main.py`

- [ ] **Step 1: 写失败测试（单元测 `_finalize_session`）**

```python
# backend/tests/test_main.py 追加
import asyncio as _asyncio

@pytest.mark.asyncio
async def test_finalize_session_freezes_log_and_ends():
    log = MagicMock()
    log.freeze = MagicMock()
    with patch.object(main_module.session_manager, "end", new=AsyncMock()) as mock_end:
        await main_module._finalize_session("sess_x", log)
        log.freeze.assert_called_once_with(1)
        mock_end.assert_awaited_once_with("sess_x")
```

- [ ] **Step 2: 运行确认失败**

Run: `PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/test_main.py -q`
Expected: FAIL（`AttributeError: module 'backend.main' has no attribute '_finalize_session'`）

- [ ] **Step 3: 改 `backend/main.py`**

在 `_safe_end` 之后加：

```python
async def _finalize_session(session_id: str, log) -> None:
    """结束会话(主动或断开):标记 history 结束 + 关闭上游连接。幂等、best-effort。"""
    try:
        await asyncio.to_thread(log.freeze, 1)
    except Exception as e:
        logger.warning(f"freeze failed for {session_id}: {e}")
    await _safe_end(session_id, session_manager)
```

把 `ws_endpoint` 里的两个例外分支改为调用它：

```python
    except WebSocketDisconnect:
        logger.info(f"WebSocket disconnected for {session_id}, finalizing session")
        await _finalize_session(session_id, log)
    except Exception as e:
        logger.exception(f"WebSocket error: {e}")
        await _finalize_session(session_id, log)
```

> 说明：断开（用户直接关页面/网络中断）时 `receive_text()` 抛 `WebSocketDisconnect`，此前只打日志 → Session 与 2 条阿里云上游 WS 永久泄漏。现在统一 freeze（让半途会话进历史）+ `_safe_end`（关闭上游 + 弹内存）。正常 `end_session` 路径走 `break` 不进这两分支，不重复处理。

- [ ] **Step 4: 运行确认通过**（同上 Expected: PASS）

- [ ] **Step 5: Commit**

```bash
git add backend/main.py backend/tests/test_main.py
git commit -m "fix(hardening): WS 断开即清理会话，修复 Session/上游连接泄漏"
```

---

### Task 5: NPC 断线通知前端 + 优雅终止

**Files:**
- Modify: `backend/main.py`（依赖 Task 1 的 `on_disconnect`）
- Modify: `frontend/js/pages/training.js`
- Test: `backend/tests/test_main.py`

- [ ] **Step 1: 写失败测试**

```python
# backend/tests/test_main.py 追加
@pytest.mark.asyncio
async def test_npc_disconnect_notifies_frontend(active_session_ctx):
    ctx, sent = active_session_ctx
    await ctx._on_npc_disconnect("consumer")
    assert {"type": "npc_error", "npc": "consumer", "message": "语音服务连接中断"} in sent
```

`make_active_session()` 里 NPC 的 `client._callbacks` 已是 `{}`，`ActiveSession.__init__` 会调用 `_install_callbacks`，需要把 `on_disconnect` 也接上（Step 3 一并做）。

- [ ] **Step 2: 运行确认失败**（Expected: FAIL，`ActiveSession` 无 `_on_npc_disconnect`）

- [ ] **Step 3: 改 `backend/main.py`**

`_install_callbacks` 循环里加一行：

```python
            npc.client._callbacks["on_disconnect"] = lambda _npc_id=npc_id: self._on_npc_disconnect(_npc_id)
```

新增方法：

```python
    async def _on_npc_disconnect(self, npc_id: str):
        if hasattr(self, "_ws_send"):
            await self._ws_send({
                "type": "npc_error",
                "npc": npc_id,
                "message": "语音服务连接中断",
            })
```

改 `frontend/js/pages/training.js` 的 `bindWSHandlers`，在 `ws.on("error", ...)` 之后加：

```js
  ws.on("npc_error", (msg) => {
    showToast(`连接中断：${msg.message || "语音服务"}，训练即将结束`);
    setTimeout(() => { ws.send({ type: "end_session" }); }, 1200);
  });
```

- [ ] **Step 4: 运行确认通过**（后端 同上 PASS；前端 `node --test "frontend/js/**/*.test.mjs"` 仍 58 全绿）

- [ ] **Step 5: Commit**

```bash
git add backend/main.py backend/tests/test_main.py frontend/js/pages/training.js
git commit -m "feat(hardening): NPC 上游断线推 npc_error，前端优雅结束训练"
```

---

### Task 6: 前端重连韧性 + TranscriptLog 回填

**Files:**
- Modify: `backend/transcript_log.py`（新增 `restore`）
- Modify: `backend/main.py`（`ws_endpoint` 用 `restore` 建 log）
- Modify: `frontend/js/pages/training.js`（`session_started` 幂等）
- Test: `backend/tests/test_transcript_log.py`

- [ ] **Step 1: 写失败测试**

```python
# backend/tests/test_transcript_log.py 追加
from backend.db import append_transcript

@pytest.mark.asyncio
async def test_restore_reads_existing_transcript():
    create_session_row("sess_rc", "case_test")
    append_transcript("sess_rc", 1, "consumer", "我要退款", "consumer")
    log = await TranscriptLog.restore("sess_rc")
    assert len(log.entries) == 1
    assert log.entries[0].text == "我要退款"
    assert "消费者" in log.get_summary_for_npc("operator")
```

- [ ] **Step 2: 运行确认失败**（Expected: FAIL，`TranscriptLog` 无 `restore`）

- [ ] **Step 3: 改 `backend/transcript_log.py`**

顶部加 `import asyncio`（`from backend.db import append_transcript, end_session, get_session_transcript`），加类方法：

```python
    @classmethod
    async def restore(cls, session_id: str) -> "TranscriptLog":
        """从 SQLite 回填历史转写(重连时恢复切换摘要上下文)。"""
        rows = await asyncio.to_thread(get_session_transcript, session_id)
        log = cls(session_id)
        for row in rows:
            log.entries.append(TranscriptEntry(
                round=row["round"], role=row["role"], text=row["text"],
                npc_id=row["npc_id"],
            ))
        return log
```

改 `backend/main.py` 的 `ws_endpoint`：`log = TranscriptLog(session_id)` → `log = await TranscriptLog.restore(session_id)`。

改 `frontend/js/pages/training.js`：在 `const state = {...}` 附近加模块级 `let initialized = false;`，把 `session_started` handler 改为：

```js
  ws.on("session_started", (msg) => {
    document.getElementById("case-title").textContent = msg.case.title;
    npcs = msg.npcs;
    if (!initialized) {
      initialized = true;
      buildSwitcher();
      activateNpc(npcs[0].npc_id);
      showStartOverlay();
    } else {
      // 重连:不重建 UI、不重放蒙层,只把后端路由恢复到当前激活 NPC
      if (state.active) {
        ws.send({ type: "activate_npc", npc: state.active });
      }
      player.setMuted(false);
      updateGate();
    }
  });
```

- [ ] **Step 4: 运行确认通过**

Run（后端）: `PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q` → PASS
Run（前端）: `node --test "frontend/js/**/*.test.mjs"` → 58 PASS（training.js 无单测，靠手工清单）

- [ ] **Step 5: 补手工清单**

在 `scripts/qa_manual.md` 追加：

```markdown
## 断线/重连韧性（手工）
1. 训练中直接关浏览器标签 → 后端日志出现 end/finalize，`list_active` 不再残留该 session。
2. 训练中杀后端与阿里云之间的网络（或用一分钟静置触发 180s 上游断开）→ 前端弹「连接中断」并回首页。
3. 训练中刷新页面（浏览器 WS 重连）→ 不重放「开始谈话」蒙层、标签/未读不回弹、切换 NPC 上下文摘要仍能带出之前的对话。
```

- [ ] **Step 6: Commit**

```bash
git add backend/transcript_log.py backend/main.py frontend/js/pages/training.js backend/tests/test_transcript_log.py scripts/qa_manual.md
git commit -m "fix(hardening): WS 重连幂等 + TranscriptLog.restore 回填上下文"
```

---

### Task 7: 依赖清理 + 死代码移除

**Files:**
- Modify: `backend/requirements.txt`
- Create: `backend/requirements-dev.txt`
- Modify: `backend/history_store.py`
- Modify: `backend/tests/test_history_store.py`

- [ ] **Step 1: 改 `backend/requirements.txt`（只留运行时依赖）**

```txt
fastapi==0.110.0
uvicorn[standard]==0.27.1
websockets==12.0
pydantic==2.6.1
pydantic-settings==2.2.1
python-dotenv==1.0.1
```

（移除 `sqlalchemy`、`aiosqlite`、`httpx`、`pytest`、`pytest-asyncio`、`pytest-cov`）

- [ ] **Step 2: 新建 `backend/requirements-dev.txt`**

```txt
-r requirements.txt
pytest==8.0.1
pytest-asyncio==0.23.5
pytest-cov==4.1.0
httpx==0.27.0
```

- [ ] **Step 3: 删 `history_store.freeze_history`**

删掉 `freeze_history` 函数体，同时 `history_store.py` 顶部移除未用的 `import json` 与 `Optional`（若 `get` 的返回标注用到 `Optional` 则保留）。同步删 `backend/tests/test_history_store.py` 里 3 处 `history_store.freeze_history(...)` 调用行（其余断言不变）。

- [ ] **Step 4: 运行确认通过**

Run: `PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/test_history_store.py backend/tests/test_transcript_log.py -q` → PASS
（再跑全量确认无别处引用 `freeze_history`/`sqlalchemy`/`aiosqlite`：`grep -rn "freeze_history\|sqlalchemy\|aiosqlite" backend/` 应为空）

- [ ] **Step 5: Commit**

```bash
git add backend/requirements.txt backend/requirements-dev.txt backend/history_store.py backend/tests/test_history_store.py
git commit -m "chore(hardening): 移除未用依赖 sqlalchemy/aiosqlite 与 freeze_history 死代码"
```

---

### Task 8: 全量验证与收尾

- [ ] **Step 1: 后端全量**

`cd "C:/Project/python/消费者调解" && PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q`
Expected: 65 + 新增约 6 = 全 PASS。

- [ ] **Step 2: 前端全量**

`node --test "frontend/js/**/*.test.mjs"` → 58 PASS。

- [ ] **Step 3: 手工过 Task 6 的 3 条断线/重连清单**（真机/浏览器）。

- [ ] **Step 4: 确认 `.env` 未入库**：`git status` 无 `backend/.env`。

---

## Self-Review 结论

- **Spec coverage**：8 项整改 → 7 个任务 + 验证，逐条对上；空闲回收 reaper 明确记为生产 TODO（见 Global Constraints），不在本计划内。
- **Placeholder scan**：Task 3 为行为等价重构，正确性靠现有集成测试兜底，已在任务内说明，非隐藏 TODO。
- **Type consistency**：`on_disconnect`（Task 1 定义 → Task 5 消费）、`_finalize_session(session_id, log)`（Task 4 定义 → 自身测试）、`TranscriptLog.restore`（Task 6 定义 → main 消费），命名前后一致；`from backend.db import get_session_transcript` 在 Task 6 补充。