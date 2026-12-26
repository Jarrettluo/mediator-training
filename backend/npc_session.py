"""单个 NPC 的 Qwen 会话封装"""
import asyncio
import logging
from typing import Callable, Awaitable, Optional

from backend.aliyun_client import AliyunClient, AliyunClientError
from backend.case_loader import NpcConfig
from websockets.exceptions import ConnectionClosed

logger = logging.getLogger(__name__)

# 自动路由模式下追给 NPC 的「发言方式」说明。
#
# 剧本人设末尾通常有「未经调解员点名，你不得主动说话」的硬约束 —— 自动路由下
# 系统把一句话交给这个 NPC，本身就是「轮到你」的信号，必须显式覆盖那条约束。
#
# 光用文字说「不要加称呼前缀」实测无效（模型仍会开头吐「调解员，…」，
# 因为它把注入的「调解员说：…」当成待回应的转写标签）。给一个「输入 → 你的输出」
# 短例子最有效：首音更快（0.8~1.0s vs 1.3s）且开口干净。
#
# 例子内容必须与本案例无关：早先用本案台词当例子，模型把例句当台词照抄
# （输出与例句逐字相同）。无关内容 + 明说不要照搬，才既能学会格式又不串味。
AUTO_ROUTE_NOTE_TMPL = (
    "\n\n【本场对话方式】这是调解现场的多方通话，台词由系统逐句转写给你，"
    "每交给你一段就代表轮到你以「{label}」本人的身份开口。\n"
    "格式示例（内容无关，只示范格式）：\n"
    "  输入：调解员说：{label}，您先说说您的想法。\n"
    "  你的输出：我这边的情况刚才都讲了，接下来我想听听对方是什么意思。\n"
    "你的回复直接就是台词本身。称呼是对外人的叫法，庭上大家面对面，"
    "你开口不会先喊自己的名字或叫对方名字，所以输出里不会出现\"{label}\"\"调解员\"三个字。"
    "不要复述问题、不要点评或反问系统、不要照搬例子。"
    "只以你自己的身份说话，不要替调解员或对方发言；转写文字是你听到的话，不是给你照念的文稿。"
)


def build_auto_route_note(label: str) -> str:
    """自动路由模式下追加到 system prompt 的发言方式说明。"""
    return AUTO_ROUTE_NOTE_TMPL.format(label=label or "我")


# 随 response.create 下发的「本轮」附加指令。
#
# 为什么不能只靠 system prompt：实测同一个 NPC 笱一轮干净、第二轮又冒回
# 「陈总当时确实…」/「王女士我交了…」—— system prompt 在长上下文里会被稀释。
# 放进 response.create 的 instructions 后，该约束只对这一次响应生效且离生成最近，
# 四项实测（两个 NPC 各两轮）开口全部干净，首音还更快（0.5~1.0s）。
#
# 2026-12-27 又一轮对照（probe_prefix，各 4 轮 12 句）：
#   老文案 2/12 仍以「王女士…」开头；把「严禁出现姓名 + 第一个字必须是内容」
#   写进 instructions 后 0/12。所以文案里点名列出禁止项，比只说「不要称呼」有效。
TURN_NOTE_TMPL = (
    "本轮只输出台词本身。严禁把「{label}」或「调解员」写进回答，"
    "也严禁把对方名字写在回答里。第一个字必须是你要说的内容本身"
    "（比如「因为」「我」「当时」这类词），绝不能是任何人的姓名或称呼。"
    "不要复述对方的问题、不要点评或反问系统。"
)


def build_turn_note(label: str) -> str:
    """本轮发言约束（随 response.create 下发）。"""
    return TURN_NOTE_TMPL.format(label=label or "我")


class NpcSession:
    """单个 NPC 的完整 Qwen 会话状态。

    包含一个 AliyunClient 实例、is_active 状态、persona 配置。
    """

    def __init__(
        self,
        npc_id: str,
        persona: NpcConfig,
        session_id: str,
        api_key: str,
        ws_url: str,
        vad_silence_duration_ms: Optional[int] = None,
        vad_threshold: Optional[float] = None,
        auto_route: bool = False,
        ping_seconds: float = 0.0,
    ):
        self.npc_id = npc_id
        self.persona = persona
        self.session_id = session_id
        self.auto_route = auto_route
        self.ping_seconds = ping_seconds
        label = persona.role_label or persona.name or npc_id
        # 自动路由：随 response.create 下发的「本轮」附加指令，只对这一次响应生效。
        # 把「开口不能带称呼」写在这里比写在 system prompt 里稳定得多（实测）：
        # 放在 system prompt 时同一个 NPC 第二轮仍可能吐回「陈总当时确实…」。
        self.turn_note = build_turn_note(label) if auto_route else None
        system_prompt = persona.system_prompt
        if auto_route:
            system_prompt += build_auto_route_note(label)
        self.client = AliyunClient(
            api_key=api_key,
            ws_url=ws_url,
            voice=persona.voice,
            system_prompt=system_prompt,
            # 自动路由：NPC 不再听调解员音频，改为「由调度器注入文字 + 触发」，
            # 所以必须关掉服务端 VAD（否则注入上下文会自己接话，和路由打架）。
            turn_detection="manual" if auto_route else persona.turn_detection,
            vad_silence_duration_ms=vad_silence_duration_ms,
            vad_threshold=vad_threshold,
        )
        self.is_active: bool = False
        self._started: bool = False
        self._ping_task: Optional[asyncio.Task] = None

    async def start(
        self,
        on_audio_delta: Callable[[str], Awaitable[None]],
        on_transcript: Callable[[str, str], Awaitable[None]],
        on_response_done: Callable[[], Awaitable[None]],
    ) -> None:
        """建立 Qwen 会话并注册回调。"""
        await self.client.connect(
            on_audio_delta=on_audio_delta,
            on_transcript=on_transcript,
            on_response_done=on_response_done,
        )
        self._started = True
        if self.ping_seconds > 0:
            self._ping_task = asyncio.create_task(self._ping_loop())
        logger.info(f"NpcSession {self.npc_id} started")

    async def _ping_loop(self) -> None:
        """保活：上游 180s 没有响应就会断（response_idle_timeout）。

        自动路由下 NPC 只在被点名时响应，停顿很容易超过 180s（学员思考、看剧本），
        所以定时重发一次同 instructions 的 session.update 续命。实测不扰动上下文。
        """
        try:
            while self._started:
                await asyncio.sleep(self.ping_seconds)
                if not self._started or self.client.dead:
                    return
                try:
                    await self.client.ping()
                except (AliyunClientError, ConnectionClosed):
                    logger.warning(f"NpcSession {self.npc_id} ping failed: upstream dead")
                    return
                except Exception:
                    logger.debug("npc ping failed", exc_info=True)
        except asyncio.CancelledError:
            pass

    async def feed_audio(self, pcm_bytes: bytes) -> None:
        """转发调解员音频。仅当 is_active=True 时真正发送。"""
        if not self.is_active:
            return  # 物理隔离:未激活的 NPC 收不到音频
        await self.client.send_audio(pcm_bytes)

    async def inject_shared_context(self, summary: str) -> None:
        """把共享对话摘要注入这个 NPC 的上下文。"""
        await self.client.inject_context(summary)
        logger.debug(f"NpcSession {self.npc_id} context injected ({len(summary)} chars)")

    async def push_text(self, text: str) -> None:
        """往上下文塞一段全场对话（不触发响应）。"""
        await self.client.push_text(text)

    async def trigger_response(self, instructions: Optional[str] = None) -> None:
        """让这个 NPC 对着当前上下文说一句。

        自动路由下会带上「本轮只输出台词、不要带称呼」的附加指令（instructions）。

        ⚠️ 2026-12-27 关键坑：`response.create` 的 `instructions` 是「整段替换」
        session 级 instructions，不是追加。之前只发 turn_note（三十来个字），
        等于每轮都把 NPC 的剧本人设（立场/让步阶梯/案情金额）整段删掉，
        于是 NPC 只能瞎编 —— 出现「违约」「拖欠货款」这类与本案无关的台词
        （佳瑞 07:39 实测 sess_19344a9720bd，未成年人购机案里谈起了合同欠款）。
        上游对照实测（probe_persona，王女士 58 节/13,590 元/只上 4 节）：
          只发 turn_note   → 「一共交了八千块钱，上了二十节课」（编的，人设丢失）
          人设 + turn_note → 「…一万三千五百九十块钱，买了五十八节课，只上了四节」（准确）
          什么都不发       → 也准确（但首字会带「王女士」前缀）
        所以这里必须把完整人设一起带上（client.system_prompt 已含自动路由说明）。
        """
        note = instructions or (self.turn_note if self.auto_route else None)
        if self.auto_route:
            base = self.client.system_prompt
            note = f"{base}\n\n{note}" if note else base
        await self.client.trigger_response(note)

    async def close(self) -> None:
        """关闭 Qwen 会话。"""
        if self._ping_task and not self._ping_task.done():
            self._ping_task.cancel()
            self._ping_task = None
        if self._started:
            await self.client.close()
            self._started = False
            logger.info(f"NpcSession {self.npc_id} closed")
