"""自动发言调度 —— 把「调解员说一句」变成「该谁答就谁答」

流程（auto_route 打开时）：
  调解员语音 → AsrClient 转写 → on_asr_final
    → 等一个「落定窗口」把被停顿切碎的句子拼起来
    → 把「【调解员】…」扇出给所有 NPC（全场同步上下文）
    → turn_router.decide() 判下一位（partial 上先猜一次，final 到达即用，省 ~0.4s）
    → 调解员气泡落到下一位的对话对象上
    → 切人 + response.create → 该 NPC 用自己的音色回答

几条硬约束：
- 任何时候只有 1 个 NPC 在说（上一个说完才轮到下一个）。
- 半双工下调解员说话时不会有人应答（前端会暂停麦克风）；万一 ASR 尾音
  在 NPC 开口后才落定，先存起来等这句说完再走路由，不叠音。
- ASR 把一句话在停顿处切碎（「陈总，」「您怎么解释？」）：结尾是逗号类标点
  就多等一会儿，够短也先攒着，拼起来再判。
- 路由 LLM 挂了/超时 → 规则兜底，不让对话卡住。
"""
import asyncio
import difflib
import logging
import time
from typing import Awaitable, Callable, Optional

from backend.aliyun_client import AliyunClientError
from backend.transcript_log import TranscriptEntry
from backend.turn_router import RouteDecision, decide
from websockets.exceptions import ConnectionClosed

logger = logging.getLogger(__name__)

# 一句落定后再等这么久才路由：给「被 VAD 切碎的下一半」一个并回来的机会
SETTLE_SECONDS = 0.25
# 结尾是逗号/顿号这类「没说完」的标点时，多等一会儿
COMMA_SETTLE_SECONDS = 0.75
# 短于这个字数的句子先攒着（ASR 常在停顿处把一句话切成两段）
SHORT_UTTERANCE_CHARS = 4
# 太短的碎句最多等这么久就按原样走
SHORT_HOLD_SECONDS = 1.0
# 结尾算「没说完」的标点
_INCOMPLETE_TAIL = "，,、；;：:…—"
# partial 稳定多久后才开始猜路由
SPECULATE_DELAY_SECONDS = 0.16
# 多短的 partial 不值得猜
SPECULATE_MIN_CHARS = 6
# partial 与 final 的相似度阈值：够像才复用猜出来的路由
SPECULATE_SIMILAR_RATIO = 0.55
# 触发 response.create 后多久没收到 response.created 就认为上游出错
TRIGGER_WATCHDOG_SECONDS = 8.0
# NPC 说完到处理 deferred 之间的缓冲（等尾音播完）
DEFERRED_SETTLE_SECONDS = 0.6
# 上下文行前缀：告诉每个 NPC 这句是「旁听」还是「该你说了」。
# 实测（probe_copy3）：只靠「XX说：…」不加标记时，模型会把别人的话当台词照念
# （王女士复读陈总那句「仓库系统显示库存不足」）。加了这两个标记后两 NPC
# 各说各的、开口干净。
LISTEN_PREFIX = "（旁听，不必回应）"
TURN_PREFIX = "（现在轮到你回答）"


def _similar(a: str, b: str) -> bool:
    """partial 与 final 是不是同一句话（ASR 会改写，用相似度近似）。"""
    if not a or not b:
        return False
    if a == b:
        return True
    a = a.rstrip("。？！?!，, ")
    b = b.rstrip("。？！?!，, ")
    if a and b.startswith(a) and len(a) >= 0.7 * len(b):
        return True   # 只是尾音没等到（没标点 / 少了最后几个字）
    return difflib.SequenceMatcher(None, a, b).ratio() >= SPECULATE_SIMILAR_RATIO


class TurnDirector:
    """自动路由的运行时状态机。由 ActiveSession 装配、由 ASR 回调驱动。"""

    def __init__(
        self,
        *,
        case,
        log,
        audio_router,
        npcs: dict,
        send: Callable[[dict], Awaitable[None]],
        set_frontend_active: Callable[[str], None],
        on_npc_dead: Callable[[str], Awaitable[None]],
    ):
        self.case = case
        self.log = log
        self.audio_router = audio_router
        self.npcs = npcs
        self._send = send
        self._set_frontend_active = set_frontend_active
        self._on_npc_dead = on_npc_dead

        self._state = "idle"            # idle | routing | speaking
        self._current_npc: Optional[str] = None
        self.last_speaker: Optional[str] = None
        self.utterance_count = 0

        self._partial = ""
        self._final_text = ""           # 已落定、还没路由的文本（可能多句拼起来）
        self._finalized_sids: list[int] = []
        self._settle_task: Optional[asyncio.Task] = None
        self._spec: Optional[tuple[str, asyncio.Task]] = None
        self._deferred: Optional[str] = None
        self._deferred_task: Optional[asyncio.Task] = None
        self._watchdog: Optional[asyncio.Task] = None

    # ---------- 对外状态 ----------

    @property
    def state(self) -> str:
        return self._state

    def label(self, npc_id: str) -> str:
        npc = self.case.npcs.get(npc_id)
        return (npc.role_label or npc.name or npc_id) if npc else npc_id

    def _first_npc(self) -> str:
        return next(iter(self.npcs.keys()), "")

    # ---------- ASR 回调 ----------

    async def on_asr_partial(self, text: str, sentence_id: Optional[int]) -> None:
        """ASR 中途结果：整句当前文本（会被服务端改写）。"""
        if sentence_id is not None and sentence_id in self._finalized_sids:
            return  # 这句已经落定了，迟到的 partial 不再回显
        self._partial = text
        # 前端回显区用整段替换（ASR 会重写已吐出的字）
        await self._send({"type": "transcript_delta", "role": "mediator", "text": text})
        self._maybe_speculate()

    async def on_asr_final(self, text: str, sentence_id: Optional[int]) -> None:
        """ASR 一句落定。不直接路由：先进「落定窗口」拼句。"""
        if sentence_id is not None:
            self._finalized_sids.append(sentence_id)
            del self._finalized_sids[:-50]
        self._partial = ""
        text = (text or "").strip()
        if not text:
            return
        self._final_text += text
        self._arm_settle()

    async def on_asr_unavailable(self, reason: str = "asr_unavailable") -> None:
        """ASR 重连也用尽：告诉前端训练得结束（没有转写就没有路由）。"""
        logger.warning(f"ASR unavailable: {reason}")
        await self._send({"type": "npc_error", "npc": "asr", "message": "语音识别连接中断"})

    # ---------- NPC 生命周期回调 ----------

    async def on_npc_started(self, npc_id: str) -> None:
        """response.created 到达：这个 NPC 真的开始说了。"""
        if self._state == "speaking" and self._current_npc and npc_id != self._current_npc:
            return  # 已被手动接管/切走的旧响应，别把状态拉回去
        self._current_npc = npc_id
        self.last_speaker = npc_id
        self._state = "speaking"
        self._cancel_watchdog()

    async def on_npc_done(self, npc_id: str) -> None:
        """response.done 到达。"""
        if self._current_npc and npc_id != self._current_npc:
            return  # 旧 NPC 的尾巴，不影响当前轮转
        if self._state == "speaking":
            self._state = "idle"
            self._current_npc = None
        if self._deferred:
            self._arm_deferred_flush()

    async def on_npc_said(self, npc_id: str, text: str) -> None:
        """某个 NPC 说完一句：同步给其他 NPC（它自己的上下文里本来就有）。"""
        label = self.label(npc_id)
        for other_id, npc in self.npcs.items():
            if other_id == npc_id:
                continue
            try:
                await npc.push_text(f"{LISTEN_PREFIX}\n{label}说：{text}")
            except (AliyunClientError, ConnectionClosed):
                logger.warning(f"push npc text to {other_id} failed")
            except Exception:
                logger.exception("push npc text failed")

    # ---------- 落定窗口 ----------

    def _arm_settle(self) -> None:
        """（重新）起一个落定计时器：文本越长越像一句完整的话，等得越短。"""
        if self._settle_task and not self._settle_task.done():
            self._settle_task.cancel()
        text = self._final_text.rstrip()
        if text.endswith(tuple(_INCOMPLETE_TAIL)):
            delay = COMMA_SETTLE_SECONDS
        elif len(text) < SHORT_UTTERANCE_CHARS:
            delay = SHORT_HOLD_SECONDS
        else:
            delay = SETTLE_SECONDS

        async def fire():
            await asyncio.sleep(delay)
            self._settle_task = None
            await self._flush_final()

        self._settle_task = asyncio.create_task(fire())

    async def _flush_final(self) -> None:
        text = self._final_text.strip()
        self._final_text = ""
        if not text:
            return
        await self._submit(text)

    async def _submit(self, text: str) -> None:
        """一句完整的话：扇出 + 写入日志 + 路由 + 触发。"""
        self._cancel_settle()

        if self._state != "idle":
            # 上一句还在判/还在说：等它完了再走（不叠音）。
            # 这里先不广播：延迟后重新 _submit 会再广播一次，会重复塞给 NPC。
            self._deferred = text
            return

        await self._broadcast(text, "mediator")
        self._state = "routing"
        decision = await self._decide(text)
        next_npc = decision.next_npc

        # 调解员气泡落在「下一位」的对象上；无人应答时落回当前激活的那个
        pocket = next_npc or self.audio_router.active_npc or self._first_npc()
        await self._write_mediator(text, pocket)
        self.utterance_count += 1

        logger.info(
            f"[route] next={next_npc or '-'} src={decision.source} "
            f"{decision.latency_ms}ms raw={decision.raw!r} utt={text[:40]!r}"
        )
        await self._send({
            "type": "route_decision",
            "next": next_npc,
            "source": decision.source,
            "latency_ms": decision.latency_ms,
            "npc": pocket,
        })

        if not next_npc:
            self._state = "idle"
            if self._deferred:
                self._arm_deferred_flush()
            return
        await self._activate(next_npc)

    async def _decide(self, text: str) -> RouteDecision:
        """用 partial 上猜的路由（若与 final 足够像），否则现判。"""
        spec, self._spec = self._spec, None
        if spec and _similar(spec[0], text):
            try:
                cached = await spec[1]
            except asyncio.CancelledError:
                raise
            except Exception:
                cached = None
            if cached is not None:
                logger.debug(
                    f"[route] speculative hit: {spec[0][:20]!r} "
                    f"(final={text[:20]!r})"
                )
                return cached
        return await decide(self.case, self._history(), text, self.last_speaker)

    def _history(self) -> list[tuple[str, str]]:
        return [(e.role, e.text) for e in self.log.entries]

    async def _write_mediator(self, text: str, pocket: str) -> None:
        entry = TranscriptEntry(round=1, role="mediator", text=text, npc_id=pocket)
        await self.log.append_async(entry)
        await self._send({
            "type": "transcript",
            "role": "mediator",
            "text": text,
            "round": 1,
            "npc": pocket,
        })

    async def _broadcast(self, text: str, role: str) -> None:
        """把一句话转给所有 NPC（转写体：「调解员说：…」）。

        用「XX 说：…」而不是【XX】标题式前缀：后者会被模型当成台词提示，
        实测会让 NPC 开头吐出「陈总调解员，…」这种把称呼念出来的句子。
        """
        name = "调解员" if role == "mediator" else self.label(role)
        line = f"{LISTEN_PREFIX}\n{name}说：{text}"
        for npc_id, npc in self.npcs.items():
            if role == npc_id:
                continue  # 自己说的是 assistant 消息，不重复塞
            try:
                await npc.push_text(line)
            except (AliyunClientError, ConnectionClosed):
                logger.warning(f"push to {npc_id} failed (upstream dead)")
            except Exception:
                logger.exception("broadcast to npc failed")

    async def _activate(self, npc_id: str) -> None:
        """切到某个 NPC 并让他开口。"""
        await self._send({"type": "npc_stop_audio"})
        self._set_frontend_active(npc_id)
        try:
            await self.audio_router.set_active(npc_id)
            # 该你了：单独一条短标记，紧挨着 response.create（实测比在问题
            # 前面拼「轮到你」更稳，且不会被当成台词念出来）
            await self.npcs[npc_id].push_text(TURN_PREFIX)
            await self.npcs[npc_id].trigger_response()
        except (AliyunClientError, ConnectionClosed):
            logger.warning(f"[route] activate {npc_id} failed: upstream dead")
            self._state = "idle"
            self._current_npc = None
            await self._on_npc_dead(npc_id)
            return
        await self._send({"type": "npc_activated", "npc": npc_id})
        self._state = "speaking"
        self._current_npc = npc_id
        self._arm_watchdog(npc_id)

    # ---------- 手动接管 ----------

    async def force_npc(self, npc_id: str, *, speak: bool = False) -> None:
        """调解员点了某个角色 → 直接切过去（手动接管）。

        speak=False 时只选中不发话（开场默认选中第一个角色时会用到，避免 NPC 自说自话）。
        """
        if npc_id not in self.npcs:
            return
        logger.info(f"[route] manual override → {npc_id} speak={speak}")
        self._cancel_settle()
        self._cancel_watchdog()
        await self._send({"type": "npc_stop_audio"})
        self._set_frontend_active(npc_id)
        try:
            await self.audio_router.set_active(npc_id)
            if speak:
                await self.npcs[npc_id].push_text(TURN_PREFIX)
                await self.npcs[npc_id].trigger_response()
        except (AliyunClientError, ConnectionClosed):
            logger.warning(f"[route] manual activate {npc_id} failed: upstream dead")
            self._state = "idle"
            self._current_npc = None
            await self._on_npc_dead(npc_id)
            return
        await self._send({"type": "npc_activated", "npc": npc_id, "manual": True})
        if speak:
            self._state = "speaking"
            self._current_npc = npc_id
            self._arm_watchdog(npc_id)
        else:
            self._state = "idle"
            self._current_npc = None

    # ---------- 定时器 / 补漏 ----------

    def _maybe_speculate(self) -> None:
        if self._state != "idle" or self._deferred is not None or self._final_text:
            return
        # 上一次投机还在跑就等它 —— 每来一个字就取消重发，一句 5 秒的话会
        # 白打 6~8 次 LLM（钱和限流都是真的），而且取消到一半的请求已经计费。
        if self._spec and not self._spec[1].done():
            return
        text = self._partial
        if len(text) < SPECULATE_MIN_CHARS:
            return
        if self._spec and self._spec[0] == text:
            return
        history = self._history()
        last = self.last_speaker
        task = asyncio.create_task(self._speculate(text, history, last))
        self._spec = (text, task)

    async def _speculate(self, text: str, history, last) -> Optional[RouteDecision]:
        await asyncio.sleep(SPECULATE_DELAY_SECONDS)
        # 只有「此刻 ASR 仍停在这段文字上」才值得花一次 LLM。
        # partial 是整句累计文本：t 时刻为 text，t+0.2s 变成 text+后半句。
        # 因此判「是否还是同一句的开头」而不是相等。
        if self._state != "idle" or not self._partial.startswith(text[:len(text)]):
            return None
        return await decide(self.case, history, text, last)

    def _cancel_settle(self) -> None:
        if self._settle_task and not self._settle_task.done():
            self._settle_task.cancel()
        self._settle_task = None

    def _arm_deferred_flush(self) -> None:
        if self._deferred_task and not self._deferred_task.done():
            return

        async def flush():
            await asyncio.sleep(DEFERRED_SETTLE_SECONDS)
            self._deferred_task = None
            text, self._deferred = self._deferred, None
            if text and self._state == "idle":
                await self._submit(text)

        self._deferred_task = asyncio.create_task(flush())

    def _arm_watchdog(self, npc_id: str) -> None:
        self._cancel_watchdog()

        async def watch():
            await asyncio.sleep(TRIGGER_WATCHDOG_SECONDS)
            if self._state == "speaking" and self._current_npc == npc_id:
                logger.warning(f"[route] no response.created from {npc_id} in "
                               f"{TRIGGER_WATCHDOG_SECONDS}s → 回到 idle")
                self._state = "idle"
                self._current_npc = None
                if self._deferred:
                    self._arm_deferred_flush()

        self._watchdog = asyncio.create_task(watch())

    def _cancel_watchdog(self) -> None:
        if self._watchdog and not self._watchdog.done():
            self._watchdog.cancel()
        self._watchdog = None

    async def close(self) -> None:
        for task in (self._spec and self._spec[1], self._settle_task,
                     self._deferred_task, self._watchdog):
            if task and not task.done():
                task.cancel()
