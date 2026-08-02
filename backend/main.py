"""FastAPI 主入口 - WebSocket 端点 + REST API"""
import asyncio
import json
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel

from backend.config import settings
from backend.case_loader import CaseLoader, CaseConfig, RoundConfig
from backend.session_manager import session_manager, SessionManager, Session
from backend.audio_router import AudioRouter
from backend.round_tracker import RoundTracker
from backend.evaluator import EvaluatorAgent
from backend.transcript_log import TranscriptLog, TranscriptEntry
from backend.db import init_db, create_session_row
from backend.history_store import list_all as list_history, get as get_history

logging.basicConfig(level=settings.log_level)
logger = logging.getLogger(__name__)


async def _safe_end(session_id: str, sm: SessionManager) -> None:
    """异步关闭 NPCs,带超时。失败也不影响客户端(已收到 session_ended)。"""
    try:
        await asyncio.wait_for(sm.end(session_id), timeout=4.0)
    except asyncio.TimeoutError:
        logger.warning(f"Session {session_id} end() timed out, forcing close")
        session = sm._sessions.pop(session_id, None)
        if session:
            for npc in session.npc_sessions.values():
                try:
                    await asyncio.wait_for(npc.close(), timeout=1.5)
                except Exception:
                    pass
    except Exception as e:
        logger.exception(f"Session {session_id} end() error: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    logger.info("Application started")
    yield


app = FastAPI(title="调解员训练 API", version="2.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ============ REST API ============

@app.get("/api/health")
async def health():
    return {"status": "ok"}


@app.get("/api/cases")
async def list_cases():
    """列出所有可用剧本"""
    loader = CaseLoader()
    cases = loader.list_all()
    return [
        {
            "case_id": c.case_id,
            "title": c.title,
            "summary": c.summary,
            "difficulty": c.difficulty,
            "difficulty_label": c.difficulty_label,
            "estimated_minutes": c.estimated_minutes,
            "tags": c.tags,
            "npc_names": [p.name for p in c.npcs.values()],
        }
        for c in cases
    ]


@app.get("/api/cases/{case_id}")
async def get_case(case_id: str):
    """获取案例详情"""
    loader = CaseLoader()
    try:
        c = loader.load(case_id)
    except Exception as e:
        raise HTTPException(404, str(e))
    return {
        "case_id": c.case_id,
        "title": c.title,
        "summary": c.summary,
        "difficulty": c.difficulty,
        "difficulty_label": c.difficulty_label,
        "estimated_minutes": c.estimated_minutes,
        "tags": c.tags,
        "npcs": [
            {
                "npc_id": p.npc_id,
                "name": p.name,
                "display_name": p.display_name,
                "role_label": p.role_label,
                "voice": p.voice,
                "avatar": p.avatar,
            }
            for p in c.npcs.values()
        ],
        "rounds": [{"id": r.id, "title": r.title} for r in c.rounds],
    }


class CreateSessionReq(BaseModel):
    case_id: str


@app.post("/api/sessions")
async def create_session(req: CreateSessionReq):
    """创建训练会话"""
    loader = CaseLoader()
    try:
        case = loader.load(req.case_id)
    except Exception as e:
        raise HTTPException(404, str(e))
    session_id = await session_manager.create(
        case_config=case,
        api_key=settings.dashscope_api_key,
        ws_url=settings.ali_ws_url,
    )
    # 创建 session row in DB
    create_session_row(session_id, req.case_id)
    return {"session_id": session_id}


@app.get("/api/history")
async def api_list_history(limit: int = 50):
    """列出训练历史"""
    return list_history(limit)


@app.get("/api/history/{session_id}")
async def api_get_history(session_id: str):
    """获取单条历史详情"""
    detail = get_history(session_id)
    if not detail:
        raise HTTPException(404, "not found")
    return detail


# ============ WebSocket ============

class ActiveSession:
    """单个活跃 WebSocket 连接的会话上下文"""
    def __init__(self, session: Session, log: TranscriptLog, router: AudioRouter,
                 tracker: RoundTracker, evaluator: EvaluatorAgent):
        self.session = session
        self.log = log
        self.router = router
        self.tracker = tracker
        self.evaluator = evaluator
        # 客户端当前"应该听到"的 NPC。
        # 用于过滤掉旧 NPC 残留的 audio_chunk,防止切换瞬间的尾巴与新 NPC 开头叠加
        self._frontend_active_npc: Optional[str] = None
        # 每个 NPC 的 audio_chunk 计数(用于日志定位是哪一轮响应的第几块)
        self._npc_chunk_count: dict[str, int] = {npc_id: 0 for npc_id in session.npc_sessions}
        self.npc_responses_done: dict[str, asyncio.Event] = {
            npc_id: asyncio.Event() for npc_id in session.npc_sessions
        }
        # 被中断的 NPC,丢弃其后续 transcript/transcript_delta,直到新 response.created
        self._suppressed_npcs: set[str] = set()
        # 把 NpcSession 的回调接过来
        self._install_callbacks()

    def _install_callbacks(self):
        """把 NpcSession 的 on_audio/on_transcript/on_done 接到 ws 推送 + 后端处理"""
        for npc_id, npc in self.session.npc_sessions.items():
            npc.client._callbacks["on_audio_delta"] = lambda audio, _npc_id=npc_id: self._on_npc_audio(_npc_id, audio)
            npc.client._callbacks["on_transcript"] = lambda role, text, _npc_id=npc_id: self._on_npc_transcript(_npc_id, role, text)
            npc.client._callbacks["on_transcript_partial"] = lambda role, delta, _npc_id=npc_id: self._on_npc_transcript_delta(_npc_id, role, delta)
            npc.client._callbacks["on_response_started"] = lambda response_id, _npc_id=npc_id: self._on_npc_response_started(_npc_id, response_id)
            npc.client._callbacks["on_response_done"] = lambda _npc_id=npc_id: self._on_npc_response_done(_npc_id)

    def suppress_npc_transcript(self, npc_id: str) -> None:
        """打断后丢弃该 NPC 的 transcript / transcript_delta,直到新 response.created 出现。"""
        self._suppressed_npcs.add(npc_id)

    async def _on_npc_audio(self, npc_id: str, audio_b64: str):
        # 只转发客户端当前激活 NPC 的音频。
        # 切换瞬间旧 NPC 的 in-flight chunks 会被这里丢掉,避免尾巴叠到新 NPC 头上
        if self._frontend_active_npc and npc_id != self._frontend_active_npc:
            logger.debug(
                f"[{self.session.session_id[:8]}] audio DROP npc={npc_id} "
                f"(active={self._frontend_active_npc}) bytes={len(audio_b64)}"
            )
            return
        self._npc_chunk_count[npc_id] = self._npc_chunk_count.get(npc_id, 0) + 1
        n = self._npc_chunk_count[npc_id]
        # 每 10 块打一条 DEBUG 日志,首块和被丢弃块各打一条
        if n == 1 or n % 10 == 1:
            logger.debug(
                f"[{self.session.session_id[:8]}] audio FWD npc={npc_id} "
                f"chunk#{n} bytes={len(audio_b64)}"
            )
        if hasattr(self, "_ws_send"):
            await self._ws_send({"type": "audio_chunk", "npc": npc_id, "data": audio_b64})

    async def _on_npc_transcript(self, npc_id: str, role: str, text: str):
        # 被取消响应的整段转写不能落库,也不能覆盖前端已冻结的字幕
        if npc_id in self._suppressed_npcs:
            logger.debug(
                f"[{self.session.session_id[:8]}] transcript DROP npc={npc_id} "
                f"(suppressed) text={text[:40]}"
            )
            return
        # 写入 transcript log
        if role == "assistant":
            role_label = npc_id
        else:
            role_label = "mediator"
        self.log.append(TranscriptEntry(
            round=self.tracker.current_round,
            role=role_label,
            text=text,
            npc_id=npc_id,
        ))
        if hasattr(self, "_ws_send"):
            await self._ws_send({
                "type": "transcript", "role": role_label, "text": text, "round": self.tracker.current_round
            })
        # 检查 completion signals(NPC 发言时)
        if role_label in ("consumer", "operator"):
            self.tracker.update_with_transcript(role_label, text)

    async def _on_npc_transcript_delta(self, npc_id: str, role: str, delta: str):
        """流式转写增量:边说边出字。供前端面板实时追加,不写 log(等 done 事件再统一落库)。"""
        # 切换 NPC 后,旧 NPC 的尾部字增量应被丢弃,不要覆盖前端冻结的文字
        if self._frontend_active_npc and npc_id != self._frontend_active_npc:
            return
        if npc_id in self._suppressed_npcs:
            return
        role_label = npc_id if role == "assistant" else "mediator"
        if hasattr(self, "_ws_send"):
            await self._ws_send({
                "type": "transcript_delta", "role": role_label, "delta": delta
            })

    async def _on_npc_response_started(self, npc_id: str, response_id: str) -> None:
        """Aliyun response.created 到达 → 该 NPC 进入新响应,解除字幕抑制。"""
        self._suppressed_npcs.discard(npc_id)
        if hasattr(self, "_ws_send"):
            await self._ws_send({
                "type": "npc_response_started",
                "npc": npc_id,
                "response_id": response_id,
            })

    async def _on_npc_response_done(self, npc_id: str):
        self.npc_responses_done[npc_id].set()


@app.websocket("/ws/{session_id}")
async def ws_endpoint(ws: WebSocket, session_id: str):
    await ws.accept()
    session = session_manager.get(session_id)
    if not session:
        await ws.send_json({"type": "error", "message": "session not found"})
        await ws.close()
        return

    # 构建会话上下文
    log = TranscriptLog(session_id)
    router = AudioRouter(session.npc_sessions)
    rounds = session.case_config.rounds or [RoundConfig(id=1, title="默认")]
    tracker = RoundTracker(rounds)
    evaluator = EvaluatorAgent(tracker, log)
    ctx = ActiveSession(session, log, router, tracker, evaluator)

    async def send_json(data):
        await ws.send_json(data)
    ctx._ws_send = send_json

    # 推送 session_started
    await ws.send_json({
        "type": "session_started",
        "session_id": session_id,
        "case": {
            "case_id": session.case_config.case_id,
            "title": session.case_config.title,
        },
        "npcs": [
            {
                "npc_id": p.npc_id,
                "name": p.name,
                "display_name": p.display_name,
                "role_label": p.role_label,
                "voice": p.voice,
                "avatar": p.avatar,
            }
            for p in session.case_config.npcs.values()
            if not p.always_silent
        ],
    })

    try:
        while True:
            raw = await ws.receive_text()
            msg = json.loads(raw)
            msg_type = msg.get("type")

            if msg_type == "activate_npc":
                npc_id = msg["npc"]
                old_npc = router.active_npc
                logger.info(
                    f"[{session_id[:8]}] SWITCH {old_npc} -> {npc_id}"
                )
                # 冻结旧 NPC 字幕(其后续 transcript_delta / transcript 都不再下发/落库)
                if old_npc and old_npc != npc_id:
                    ctx.suppress_npc_transcript(old_npc)
                # 生成共享上下文摘要
                summary = log.get_summary_for_npc(npc_id)
                # 1) 通知客户端立刻停止当前 NPC 残留音频
                await ws.send_json({"type": "npc_stop_audio"})
                # 2) 先更新前端激活标记 —— _on_npc_audio 会丢弃旧 NPC 的尾巴
                #    (必须在 router.set_active 之前,这样旧 NPC 的 cancel 还未生效
                #     时收到的 in-flight audio_chunk 也能被丢掉)
                ctx._frontend_active_npc = npc_id
                # 3) 切换路由器:取消旧 NPC 响应 + 注入上下文给新 NPC + 触发响应
                await router.set_active(npc_id, context_summary=summary)
                # 4) 客户端解除静音
                await ws.send_json({"type": "npc_activated", "npc": npc_id})

            elif msg_type == "audio_chunk":
                import base64
                audio_bytes = base64.b64decode(msg["data"])
                # 只在每 10 块打 DEBUG,避免刷屏
                if not hasattr(ctx, "_mediator_chunk_count"):
                    ctx._mediator_chunk_count = 0
                ctx._mediator_chunk_count += 1
                if ctx._mediator_chunk_count == 1 or ctx._mediator_chunk_count % 10 == 1:
                    logger.debug(
                        f"[{session_id[:8]}] RECV audio_chunk from mediator "
                        f"#{ctx._mediator_chunk_count} bytes={len(audio_bytes)} "
                        f"-> {router.active_npc}"
                    )
                await router.feed_mediator_audio(audio_bytes)

            elif msg_type == "ptt_release":
                # PTT 按钮松开 → 手动模式下提交音频并触发响应。
                # (NPC 的 turn_detection 为 null,Aliyun 不会自动响应,
                # 必须显式 commit + create。否则 NPC 永远不会开始生成。)
                active_npc_id = router.active_npc
                logger.info(
                    f"[{session_id[:8]}] PTT_RELEASE active={active_npc_id}"
                )
                # 先打断当前 NPC 可能在说话的内容(字幕立即冻结,音频也立刻切),
                # 避免这次 PTT 的回声 / 旧响应尾巴污染面板。
                if active_npc_id:
                    ctx.suppress_npc_transcript(active_npc_id)
                    await router.interrupt_active()
                    npc = session.npc_sessions[active_npc_id]
                    try:
                        await npc.client.commit_and_respond()
                        logger.info(
                            f"[{session_id[:8]}] PTT_RELEASE sent commit+create "
                            f"to {active_npc_id}"
                        )
                    except Exception as e:
                        logger.warning(f"commit_and_respond failed: {e}")

            elif msg_type == "end_session":
                # 先确认告诉客户端"已结束",再异步清理 NPCs,避免 Aliyun 关闭
                # 卡住导致用户觉得结束按钮没反应。
                log.freeze(tracker.current_round)
                await ws.send_json({"type": "session_ended"})
                asyncio.create_task(_safe_end(session_id, session_manager))
                break

            elif msg_type == "ping":
                await ws.send_json({"type": "pong"})

    except WebSocketDisconnect:
        logger.info(f"WebSocket disconnected for {session_id}")
    except Exception as e:
        logger.exception(f"WebSocket error: {e}")


# ============ 静态文件(前端) ============

FRONTEND_DIR = Path(__file__).parent.parent / "frontend"
if FRONTEND_DIR.is_dir():
    # 静态资源 (assets 含图标/头像)
    app.mount("/static", StaticFiles(directory=FRONTEND_DIR / "assets"), name="static")
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIR / "assets"), name="assets")
    app.mount("/css", StaticFiles(directory=FRONTEND_DIR / "css"), name="css")
    app.mount("/js", StaticFiles(directory=FRONTEND_DIR / "js"), name="js")

    @app.get("/")
    async def index():
        return FileResponse(FRONTEND_DIR / "index.html")

    @app.get("/index.html")
    async def index_page():
        return FileResponse(FRONTEND_DIR / "index.html")

    @app.get("/manifest.json")
    async def manifest():
        return FileResponse(FRONTEND_DIR / "manifest.json")

    @app.get("/service-worker.js")
    async def sw():
        return FileResponse(FRONTEND_DIR / "service-worker.js", media_type="application/javascript")

    @app.get("/audio-worklet-processor.js")
    async def worklet():
        # AudioWorklet 需要 application/javascript MIME,且必须同源
        return FileResponse(
            FRONTEND_DIR / "audio-worklet-processor.js",
            media_type="application/javascript",
        )

    @app.get("/session.html")
    async def session_page():
        return FileResponse(FRONTEND_DIR / "session.html")

    @app.get("/history.html")
    async def history_page():
        return FileResponse(FRONTEND_DIR / "history.html")

    @app.get("/history-detail.html")
    async def history_detail_page():
        return FileResponse(FRONTEND_DIR / "history-detail.html")

    @app.get("/settings.html")
    async def settings_page():
        return FileResponse(FRONTEND_DIR / "settings.html")