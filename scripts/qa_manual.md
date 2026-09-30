# 手动 QA 测试清单 - MVP v2

## 前置条件

```bash
cd "C:/Project/python/消费者调解/backend"
PYTHONPATH="C:/Project/python/消费者调解" ../.venv/Scripts/python.exe \
  -m uvicorn main:app --host 0.0.0.0 --port 8000 --log-level debug
```

- CWD 必须是 `backend/`，PYTHONPATH 必须是项目根，两者都不能少
- `.env` 含有效 `DASHSCOPE_API_KEY`
- 浏览器访问: `http://localhost:8000/`

建会话：
```bash
curl -s -X POST http://localhost:8000/api/sessions \
  -H "Content-Type: application/json" -d '{"case_id":"case_art_closure"}'
```

然后打开 `http://localhost:8000/session.html?session_id=<id>`。

> ⚠️ **建会话会立刻打开 2 条阿里云 WebSocket 连接。** 闲置约 180 秒会被服务端断开，
> 而后端**没有任何重连逻辑** —— 建好会话后放置超过 3 分钟再开口，NPC 会静默失联
> （说出去的话没有回应，日志也未必报错）。**拿到 id 后立刻开始。**

---

## 测试场景

### 1. 案例选择 (index.html)
- [ ] 页面加载,显示 1 个案例卡片
- [ ] 案例标题、难度、时长、标签、NPC 名称都正确显示
- [ ] 点击卡片,成功跳转到 session.html
- [ ] 移动端宽度下布局正常

### 2. 训练主屏 (session.html) - 核心
- [ ] 出现「准备开始」蒙层,点「开始谈话」后蒙层消失并弹出麦克风授权
- [ ] 顶部**两个**标签(王女士 / 陈总),不出现评委
- [ ] 默认激活 consumer,状态条为**暖色**（橙 `--consumer-500`）
- [ ] 对话区显示空态提示「开始对话后，内容会显示在这里」
- [ ] 底部状态条文字为「正在对王女士说」，麦克风波纹在动
- [ ] 页面整体不滚动，只有对话区内部滚动

> 开场那一次点击是**必需的**，不是 PTT 回归：`AudioContext` 必须在用户手势的
> 同步段里创建 + `resume()`，否则它会停在 `suspended`，AudioWorklet 的
> `process()` 根本不会被调用，麦克风一个字节都传不出来。

### 3. 麦克风权限
- [ ] 首次点「开始谈话」,浏览器弹出权限询问
- [ ] 拒绝后,显示遮罩「麦克风不可用」并附权限提示
- [ ] 允许后,后端日志开始出现 `RECV audio_chunk ... bytes=1280`
- [ ] 后端日志的 worklet 诊断：`init` 收到、`frames` 递增

> **用 `http://` + 非 localhost 打开时（局域网 IP / 公网 IP），浏览器会把麦克风接口
> 整个隐藏。** 此时训练页会直接显示「麦克风不可用：当前页面不是安全上下文」——
> 这不是代码 bug，只能改用 HTTPS 或从 localhost 打开（见「服务器 / 远程访问」）。

### 4. 连续采集 + 半双工门控
- [ ] 不需要按任何按钮，直接说话就会被采集（不再有 PTT）
- [ ] 说完停顿 → 底部 ASR 回显出现文字，随后生成**调解员气泡**（右对齐、深色）
- [ ] NPC 回应 → 白色气泡左对齐、带角色色左边框
- [ ] NPC 说话期间：底部变灰、显示「对方正在说话…」、**麦克风上传暂停**
- [ ] NPC 说完 → 500ms 内自动恢复角色色，无需任何操作
- [ ] NPC 说话期间对着麦克风说话，**不该**被采集（门控生效，可见后端日志无新 `audio_chunk`）

### 5. 切换 NPC（不打断）
- [ ] 点「陈总」→ 对话区清空、指示头变「正在与陈总对话」、状态条变**冷色**（蓝 `--operator-500`）
- [ ] 切换瞬间听不到旧 NPC 的尾巴音频
- [ ] **旧 NPC 不被打断** —— 它在切走前那句话会继续说完，整段文本落到自己的标签里
- [ ] 在 A 标签时 B 说话 → B 标签出现红色未读角标（>9 显示 `9+`）
- [ ] 切回 B → 角标清零，之前的气泡仍在
- [ ] 标签预览显示该角色最后一句（截断到 24 字）

### 6. 气泡细节
- [ ] NPC 流式字幕逐字出现（服务端不下发 delta 时为整段一次性出现）
- [ ] 整段转写到达到来时**原地替换**流式行，不追加重复气泡
- [ ] 调解员的话落在「他正在对谁说话」的那个标签里
- [ ] 切换标签后，流式中的半截字幕丢弃；等整段到达才重新出现

### 7. 训练结束
- [ ] 点击顶部 [结束] 按钮 → 弹确认框
- [ ] 「继续调解」关闭弹窗且不跳转
- [ ] 「结束」跳转首页
- [ ] 数据库中该 session 标记为 `ended`
- [ ] 点蒙层也能关闭弹窗

### 8. 历史列表 (history.html)
- [ ] 列出刚完成的训练
- [ ] 显示案例名、开始时间、时长
- [ ] 点击进入详情

> 中途关掉页面而不走「结束」的会话**不会**出现在历史里 —— `/api/history`
> 只返回 `ended_at IS NOT NULL` 的行。

### 9. 历史详情 (history-detail.html)
- [ ] 显示完整对话记录
- [ ] 各角色颜色正确
- [ ] 包含回合号
- [ ] 不再出现「评委提示」这一角色标签

### 10. 设置 (settings.html)
- [ ] 后端 API 状态显示"✓ 正常"
- [ ] API Key 显示"已配置"
- [ ] 点击"清空缓存"工作正常

### 11. PWA
- [ ] Chrome DevTools → Application → Manifest 解析成功
- [ ] Service Worker 注册成功
- [ ] 离线状态下,首页仍可访问(缓存命中)
- [ ] iOS Safari"分享 → 添加到主屏幕"可安装

---

## 真机（必做，无法自动化）

| # | 检查项 | 说明 |
|---|---|---|
| 1 | 回声 | 扬声器外放时 NPC 是否听见自己。半双工门控是主防线，AEC 兜底 |
| 2 | 判停手感 | `silence_duration_ms: 800` 是否合适——过短会把思考停顿判为说完，过长则响应迟钝 |
| 3 | 半双工切换 | 有无吞字、有无卡顿 |
| 4 | 切标签手感 | 手机窄屏下两个标签是否够点，预览文字有无溢出 |
| 5 | HTTPS | 手机 `getUserMedia` 需要安全上下文。用 `scripts/gen_https_cert.py` 生成证书后以 `--ssl-keyfile/--ssl-certfile` 起 uvicorn，访问 `:8443` |

## 服务器 / 远程访问

**手机端必须有 HTTPS，否则麦克风完全不可用。** `http://<局域网IP>:8000` 是不安全
上下文，浏览器不给 `getUserMedia`（训练页会直接提示「麦克风不可用」，不是权限问题）。
`localhost` 是例外，所以桌面本机调试用 http 没问题。

自签证书 + 8443（`CORS` 已放行该端口）：

```bash
python scripts/gen_https_cert.py          # 生成 → backend/certs/
cd "C:/Project/python/消费者调解/backend"
PYTHONPATH="C:/Project/python/消费者调解" ../.venv/Scripts/python.exe \
  -m uvicorn main:app --host 0.0.0.0 --port 8443 \
  --ssl-keyfile certs/key.pem --ssl-certfile certs/cert.pem
```

手机访问 `https://<局域网IP>:8443/`，首次会提示证书不受信任，选择继续。

> **部署到公网服务器时**：不要用自签证书（浏览器会硬拦），用真实域名的证书
> （Let's Encrypt / 云厂商证书），或在前置 nginx 上终止 TLS 再转发到 8000。
> 前端 WebSocket 会按页面协议自动选 `ws:`/`wss:`（`frontend/js/ws.js:23`），无需改配置。

## 探针验证（Task 2 / Task 3，用完即删）

两个只在真机上能跑的验证。**探针页不参与生产路径**，结论出来后就删掉。

```bash
./scripts/probe_worklet.sh                # 建会话 + 假麦克风开探针页（默认 8000）
```

**A. AudioWorklet 全链路** —— 探针页上核对三处：`init 消息` 变为绿色「已收到」、
`worklet frames` 持续递增、`本地已发 chunk` 持续递增；再看后端日志出现
`RECV audio_chunk ... bytes=1280`。三项齐了才算通。

**B. ASR delta 事件** —— 去掉 `--use-fake-device-for-media-stream` 用真麦克风说话，
然后在后端日志里数事件：

```bash
grep -o "Aliyun event: type=[a-z_.]*" <后端日志> | sort | uniq -c | sort -rn
```

结论已由官方协议文档确认为「会下发」，详见 `docs/reference/asr-delta-verification.md`。

## 已知限制
- 暂未实现 AI 训练点评(后续版本)
- 暂未实现多剧本(MVP 只 1 个)
- 拟真插画头像可能缺失,使用 initials 头像降级
- **评委角色已移除**（v2 改为「消费者 / 经营者」两方）。`EvaluatorAgent` 类及其模块已删除，
  `main.py` 不再构造它；只剩 `case_loader.py` 解析 `EvaluatorRule` / `evaluator_rules`
  而**没有任何消费方**，属待清理的残留
- **阿里云连接断开后无重连**：`AliyunClient._recv_loop` 收到 `ConnectionClosed` 只
  `break` 并打 warning，`is_active` 不回滚，后续音频静默丢失
- **回合推进依赖剧本的 `turn_detection` 必须是 `server_vad`**：`commit_and_respond` 已随
  PTT 删除，唯一能触发响应的是阿里云自动判停。配 `"manual"`（映射为 `None`）会两边都没有
  —— NPC 不回应，且调解员的转写也不会出现（音频缓冲从未被提交）。当前两个 NPC 均为
  `server_vad`，`silence_duration_ms: 800`
- **`smart_turn` 是另一条路径**（映射为 `{"type":"smart_turn"}`），语义与 `server_vad`
  不同，本用例未验证过


## 登录鉴权（手工）
1. 未登录直接访问 `http://localhost:8000/` → 自动跳 `login.html`。
2. 空用户名/空密码提交 → toast 提示，不发请求。
3. 错密码 → 「用户名或密码错误」，页面不跳转。
4. 正确口令登录 → 跳首页，刷新仍保持登录（Cookie 生效）。
5. 连续错 5 次 → 「尝试过于频繁」，第 6 次被 429 拦下。
6. 首页「退出」/设置页「退出登录」→ 清 cookie 跳回 login.html。
7. 重新登录后开一次训练，确认 WS 正常入会（未登录时 ws 应 4401 拒绝）。


## 断线/重连韧性（手工）
1. 训练中直接关浏览器标签 → 后端日志出现 finalizing/`end()`，`/api/history` 不再残留该 session，阿里云上游连接被关闭。
2. 训练中掐断后端与阿里云的网络（或静置约 180s 触发上游 `session timeout`）→ 前端弹「连接中断…训练即将结束」并在约 1.2s 后自动回首页。
3. 训练中刷新页面（浏览器 WS 重连）→ 不重放「开始谈话」蒙层、标签/未读角标不回弹。
4. 重连后切换 NPC，对方 context 摘要仍能带出切换前已发生的对话（`TranscriptLog.restore` 回填）。
