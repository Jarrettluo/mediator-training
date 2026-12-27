"""FastAPI 主入口 - WebSocket 端点 + REST API"""
import asyncio
import base64
import json
import logging
import re
import secrets
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect, HTTPException, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from pydantic import BaseModel
from websockets.exceptions import ConnectionClosed

from backend.config import settings
from backend.case_loader import CaseConfig, CaseLoader, CaseLoadError, case_config_from_payload
from backend.session_manager import session_manager, SessionManager, Session, SESSION_IDLE_TTL_SECONDS
from backend.audio_router import AudioRouter
from backend.aliyun_client import AliyunClientError
from backend.asr_client import AsrClient
from backend.director import TurnDirector
from backend import turn_router
from backend.transcript_log import TranscriptLog, TranscriptEntry
from backend.db import (
    init_db,
    create_session_row,
    end_session as db_end_session,
    get_case_from_db,
    list_cases_from_db,
    delete_case_from_db,
    create_user,
    get_user_by_uid,
    get_user_by_phone,
    list_users,
    update_user,
    update_last_login,
    update_user_password,
)
from backend.history_store import (
    list_all as list_history,
    get as get_history,
    clear as clear_history,
)
from backend.auth import (
    COOKIE_NAME,
    hash_password,
    verify_password,
    create_session_token,
    verify_session_token,
    is_login_allowed,
    is_register_allowed,
    require_auth,
    require_admin,
    validate_prod_secrets,
    _RateLimiter,
)
from backend import llm, review

logging.basicConfig(level=settings.log_level)
logger = logging.getLogger(__name__)

# 剧本解析限流(进程内,按 IP):LLM 调用有成本,防刷
_parse_limiter = _RateLimiter(max_attempts=20, window_seconds=60)

# 会话创建互斥锁:消除 max_active_sessions 检查与 `await session_manager.create`
# 之间的 TOCTOU 窗口(两请求并发都读到一个空位,双双创建)。
_session_create_lock = asyncio.Lock()


async def _safe_end(session_id: str, sm: SessionManager, timeout: float = 4.0, force_timeout: float = 1.5) -> None:
    """异步关闭 NPCs,带超时。失败也不影响客户端(已收到 session_ended)。"""
    # 先缓存 Session 引用:`sm.end()` 内部会先 pop 再 close;若 close 挂起导致超时,
    # 依赖 `sm._sessions` 再拿就拿不到了,所以这里提前持有引用用于强制关闭。
    session = sm.get(session_id)
    try:
        await asyncio.wait_for(sm.end(session_id), timeout=timeout)
    except asyncio.TimeoutError:
        logger.warning(f"Session {session_id} end() timed out, forcing close")
        if session:
            for npc in session.npc_sessions.values():
                try:
                    await asyncio.wait_for(npc.close(), timeout=force_timeout)
                except Exception:
                    pass
    except Exception as e:
        logger.exception(f"Session {session_id} end() error: {e}")


async def _finalize_session(session_id: str, log: TranscriptLog) -> None:
    """结束会话(主动或断开):标记 history 结束 + 关闭上游连接。幂等、best-effort。"""
    try:
        await asyncio.to_thread(log.freeze, 1)
    except Exception as e:
        logger.warning(f"freeze failed for {session_id}: {e}")
    review.schedule_review(session_id)
    await _safe_end(session_id, session_manager)


async def _reaper_loop() -> None:
    """周期回收 idle 超时的孤儿会话,释放上游 WS 连接与内存。

    每次 POST /api/sessions 会 eager 开 2 条阿里云 WS;若客户端从不连 WS、
    或网络无 FIN 掉线,会话会永远滞留。这里按 last_activity 判 idle 回收。
    """
    while True:
        await asyncio.sleep(60)
        try:
            reaped = await session_manager.reap_idle(SESSION_IDLE_TTL_SECONDS)
            for session in reaped:
                if session.ever_connected:
                    # 连过 WS 但被判 idle:补写结束标记,让已录的转写进入历史
                    try:
                        await asyncio.to_thread(db_end_session, session.session_id, 1)
                    except Exception as e:
                        logger.warning(f"reaper freeze failed for {session.session_id}: {e}")
                    review.schedule_review(session.session_id)
                logger.info(f"reaped idle session {session.session_id}")
        except Exception:
            logger.exception("session reaper error")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # 生产配置防线:占位/弱密钥 fail-fast,避免带上线后被人伪造登录。
    validate_prod_secrets()
    init_db()  # 建表 + 幂等播种管理员 users 行(seed_admin 内联)
    # 种子导入:scripts/*/ → cases 表(source='seed')。DB 为主,文件仅启动时兜底。
    # 坏一个种子就 fail-fast(抛 CaseLoadError),不静默跳过。
    try:
        seeded = CaseLoader().seed_from_scripts()
        if seeded:
            logger.info(f"seed: imported {seeded} case(s) from scripts/")
    except CaseLoadError:
        logger.exception("seed import failed —— 修复 scripts/ 内容后重启")
        raise
    if not settings.secure_cookies:
        logger.warning(
            "secure_cookies=False: 会话 Cookie 未加 Secure 标记,仅限 localhost 开发;"
            "任何非 localhost 部署前请置 SECURE_COOKIES=true 并更换 SESSION_SECRET/ADMIN_PASSWORD_HASH"
        )
    reaper_task = asyncio.create_task(_reaper_loop())
    logger.info("Application started")
    try:
        yield
    finally:
        reaper_task.cancel()
        try:
            await reaper_task
        except asyncio.CancelledError:
            pass


app = FastAPI(title="调解员训练 API", version="2.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def revalidate_frontend_assets(request: Request, call_next):
    """前端静态资源一律回源校验,避免浏览器拿旧 JS/CSS。

    `FileResponse` / `StaticFiles` 只发 `etag` 和 `last-modified`,**没有
    `Cache-Control`**。缺这个头时浏览器按启发式新鲜度(约 `last-modified`
    至今的 10%)直接复用旧副本,那段时间内**连请求都不发** —— 现象就是
    「改了 JS,Ctrl+R 刷新,界面还是旧的」,而本项目的约定恰恰是「无构建
    步骤,改完刷新即可」。

    用 `no-cache`(可缓存但每次必须先校验)而不是 `no-store`:内容没变时
    仍是廉价的 304。真正的离线缓存由 `service-worker.js` 负责,它已经是
    网络优先,不受这里影响。
    """
    response = await call_next(request)
    if not request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


# ============ REST API ============

class LoginRequest(BaseModel):
    phone: str
    password: str


class RegisterRequest(BaseModel):
    phone: str
    password: str
    nickname: Optional[str] = None


def _public_user(user: dict) -> dict:
    """剔除敏感字段,返回可公开的用户对象。"""
    return {
        "uid": user["uid"],
        "phone": user["phone"],
        "nickname": user.get("nickname"),
        "role": user["role"],
    }


def _auth_response(user: dict) -> JSONResponse:
    """登录/注册成功后复用:签出 uid 会话 cookie 并返回 {ok, uid, nickname, role}。"""
    token = create_session_token(settings.session_secret, user["uid"])
    resp = JSONResponse({
        "ok": True,
        "uid": user["uid"],
        "nickname": user.get("nickname"),
        "role": user["role"],
    })
    resp.set_cookie(
        COOKIE_NAME, token,
        httponly=True, samesite="lax", secure=settings.secure_cookies,
        max_age=7 * 24 * 3600, path="/",
    )
    return resp


@app.post("/api/auth/login")
async def login(req: LoginRequest, request: Request):
    ip = request.client.host if request.client else "unknown"
    if not is_login_allowed(ip):
        raise HTTPException(429, "尝试过于频繁，请稍后再试")
    user = await asyncio.to_thread(get_user_by_phone, req.phone)
    if not user or not await asyncio.to_thread(verify_password, req.password, user["password_hash"]):
        raise HTTPException(401, "账号或密码错误")
    if user.get("status") != "active":
        raise HTTPException(403, "账号已被禁用")
    await asyncio.to_thread(update_last_login, user["uid"])
    return _auth_response(user)


@app.post("/api/auth/register")
async def register(req: RegisterRequest, request: Request):
    ip = request.client.host if request.client else "unknown"
    if not is_register_allowed(ip):
        raise HTTPException(429, "尝试过于频繁，请稍后再试")
    phone = req.phone.strip()
    if not re.fullmatch(r"1\d{10}", phone):
        raise HTTPException(422, "手机号须为 11 位且以 1 开头")
    if len(req.password) < 6:
        raise HTTPException(422, "密码至少 6 位")
    nickname = (req.nickname or "").strip() or None
    if await asyncio.to_thread(get_user_by_phone, phone):
        raise HTTPException(409, "该手机号已注册")
    # PBKDF2 是 CPU 密集操作,必须丢进线程池,不能在事件循环里同步算。
    password_hash = await asyncio.to_thread(hash_password, req.password)
    uid = await asyncio.to_thread(create_user, phone, password_hash, nickname)
    return _auth_response({"uid": uid, "nickname": nickname, "role": "mediator"})


@app.post("/api/auth/logout")
async def logout():
    resp = JSONResponse({"ok": True})
    resp.delete_cookie(COOKIE_NAME, path="/")
    return resp


@app.get("/api/auth/me")
async def auth_me(request: Request):
    uid = verify_session_token(settings.session_secret, request.cookies.get(COOKIE_NAME))
    if not uid:
        return {"authenticated": False}
    user = get_user_by_uid(uid)
    if not user or user.get("status") != "active":
        return {"authenticated": False}
    return {"authenticated": True, **_public_user(user)}


# ============ 管理员用户管理 ============

@app.get("/api/users", dependencies=[Depends(require_admin)])
async def api_list_users(search: str = "", role: str = "", status: str = ""):
    """管理员列出用户(附各自案例数),支持搜索/角色/状态过滤。"""
    return await asyncio.to_thread(list_users, search, role, status)


@app.get("/api/users/{uid}", dependencies=[Depends(require_admin)])
async def api_get_user(uid: str):
    """管理员查看某用户详情 + 该用户的案例历史。"""
    user = await asyncio.to_thread(get_user_by_uid, uid)
    if not user:
        raise HTTPException(404, "用户不存在")
    history = await asyncio.to_thread(list_history, 200, "time_desc", uid)
    return {
        **_public_user(user),
        "status": user["status"],
        "created_at": user.get("created_at"),
        "last_login_at": user.get("last_login_at"),
        "case_count": len(history),
        "history": history,
    }


class PatchUserReq(BaseModel):
    role: Optional[str] = None
    status: Optional[str] = None


@app.patch("/api/users/{uid}")
async def api_patch_user(uid: str, req: PatchUserReq, user: dict = Depends(require_admin)):
    """管理员修改用户角色/状态;禁止修改自己(防误降权/锁死)。"""
    if uid == user["uid"]:
        raise HTTPException(403, "不能修改当前登录账号")
    if req.role is not None and req.role not in ("admin", "mediator"):
        raise HTTPException(422, "无效的角色")
    if req.status is not None and req.status not in ("active", "disabled"):
        raise HTTPException(422, "无效的状态")
    updated = await asyncio.to_thread(update_user, uid, role=req.role, status=req.status)
    if not updated:
        raise HTTPException(404, "用户不存在")
    return {"ok": True}


class ResetPasswordReq(BaseModel):
    password: str


@app.post("/api/users/{uid}/reset-password", dependencies=[Depends(require_admin)])
async def api_reset_password(uid: str, req: ResetPasswordReq):
    """管理员重置某用户密码。允许重置自己(改密码不会锁死账号)。"""
    if len(req.password) < 6:
        raise HTTPException(422, "密码至少 6 位")
    updated = await asyncio.to_thread(
        update_user_password, uid, hash_password(req.password)
    )
    if not updated:
        raise HTTPException(404, "用户不存在")
    return {"ok": True}


@app.get("/api/health")
async def health():
    """存活 + 组件配置状态。只回布尔,不泄露 Key 本身。"""
    return {
        "status": "ok",
        "dashscope_configured": bool(settings.dashscope_api_key),
        "llm_configured": llm.is_configured(),
    }


@app.get("/api/cases", dependencies=[Depends(require_auth)])
async def list_cases():
    """列出所有可用剧本(含元信息:来源 / 上传人 / 更新时间)。"""
    rows = await asyncio.to_thread(list_cases_from_db)
    return [
        {
            "case_id": r["case_id"],
            "title": r["title"],
            "summary": r["summary"],
            "difficulty": r["difficulty"],
            "difficulty_label": r["difficulty_label"],
            "estimated_minutes": r["estimated_minutes"],
            "tags": r["tags"],
            "source": r.get("source"),
            "uploaded_by": r.get("uploaded_by"),
            "created_at": r.get("created_at"),
            "updated_at": r.get("updated_at"),
            "npc_names": [n["name"] for n in r["npcs"]],
        }
        for r in rows
    ]


@app.get("/api/cases/{case_id}", dependencies=[Depends(require_auth)])
async def get_case(case_id: str):
    """获取案例详情(含 NPC 及元信息)"""
    r = await asyncio.to_thread(get_case_from_db, case_id)
    if not r:
        raise HTTPException(404, "剧本不存在")
    return {
        "case_id": r["case_id"],
        "title": r["title"],
        "summary": r["summary"],
        "difficulty": r["difficulty"],
        "difficulty_label": r["difficulty_label"],
        "estimated_minutes": r["estimated_minutes"],
        "tags": r["tags"],
        "source": r.get("source"),
        "uploaded_by": r.get("uploaded_by"),
        "created_at": r.get("created_at"),
        "updated_at": r.get("updated_at"),
        "npcs": [
            {
                "npc_id": p["npc_id"],
                "name": p["name"],
                "display_name": p["display_name"],
                "role_label": p["role_label"],
                "voice": p["voice"],
                "avatar": p["avatar"],
                "gender": p.get("gender"),
                "initial_demand": p["initial_demand"],
                "bottom_line": p["bottom_line"],
            }
            for p in r["npcs"]
        ],
    }


MAX_PARSE_TEXT_BYTES = 200_000  # 上传剧本文本上限(~200KB)
MAX_SUMMARY_BYTES = 50_000  # 案例 summary 单字段上限(~50KB)
MAX_PROMPT_FIELD_BYTES = 200_000  # NPC system_prompt 单字段上限(~200KB)


class ParseCaseReq(BaseModel):
    text: str


@app.post("/api/cases/parse", dependencies=[Depends(require_admin)])
async def parse_case_endpoint(req: ParseCaseReq, request: Request):
    """用 LLM 把自由格式剧本文本解析成结构化案例(不落库,供预览/编辑)。"""
    ip = request.client.host if request.client else "unknown"
    if not _parse_limiter.allow(ip):
        raise HTTPException(429, "解析过于频繁，请稍后再试")
    text = req.text.strip()
    if not text:
        raise HTTPException(422, "剧本文本为空")
    if len(text.encode("utf-8")) > MAX_PARSE_TEXT_BYTES:
        raise HTTPException(413, "剧本文本过大(上限约 200KB)")
    try:
        return await llm.parse_case(text)
    except llm.LLMNotConfiguredError as exc:
        raise HTTPException(503, str(exc))
    except llm.LLMParseError as exc:
        raise HTTPException(422, f"解析失败：{exc}")


def _validate_case_field_sizes(case: CaseConfig) -> None:
    """入库前校验会被拼进 LLM prompt 的文本字段大小,防超大数据塞库/塞 prompt。"""
    checks = [("summary", case.summary, MAX_SUMMARY_BYTES)]
    for npc in case.npcs.values():
        checks.append((f"{npc.npc_id}.system_prompt", npc.system_prompt, MAX_PROMPT_FIELD_BYTES))
    for label, value, cap in checks:
        if len((value or "").encode("utf-8")) > cap:
            raise HTTPException(422, f"字段 {label} 过大(上限约 {cap // 1000}KB)")


@app.post("/api/cases")
async def create_case(request: Request, user: dict = Depends(require_admin)):
    """把(编辑后的)案例 JSON 入库。case_id 可空,后台生成 case_<hex8>。记录上传人 = 登录用户 uid。"""
    # 先读体并限流体积,再解析 —— 与姊妹端点 parse 的 200KB 上限保持一致。
    raw = await request.body()
    if len(raw) > MAX_PARSE_TEXT_BYTES:
        raise HTTPException(413, "请求体过大(上限约 200KB)")
    try:
        payload = json.loads(raw)
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(422, "请求体不是合法 JSON")
    if not isinstance(payload, dict):
        raise HTTPException(422, "请求体必须是 JSON 对象")

    case_id = str(payload.get("case_id") or "").strip()
    if case_id:
        if not re.fullmatch(r"[A-Za-z0-9_\-]{1,64}", case_id):
            raise HTTPException(422, "case_id 只能含字母/数字/下划线/连字符(≤64 位)")
        if await asyncio.to_thread(get_case_from_db, case_id):
            raise HTTPException(409, f"case_id 已存在：{case_id}")
    else:
        while True:
            case_id = f"case_{secrets.token_hex(4)}"
            if not await asyncio.to_thread(get_case_from_db, case_id):
                break

    try:
        case = case_config_from_payload(payload)
    except CaseLoadError as exc:
        raise HTTPException(422, str(exc))
    _validate_case_field_sizes(case)
    case.case_id = case_id
    await asyncio.to_thread(
        CaseLoader().upsert_config, case, "imported", user["uid"]
    )
    return {"case_id": case_id}


@app.delete("/api/cases/{case_id}", dependencies=[Depends(require_admin)])
async def delete_case(case_id: str):
    """删除案例。内置剧本(source=seed)会在下次启动时重新导入。"""
    if not await asyncio.to_thread(get_case_from_db, case_id):
        raise HTTPException(404, "剧本不存在")
    await asyncio.to_thread(delete_case_from_db, case_id)
    return {"deleted": case_id}


class CreateSessionReq(BaseModel):
    case_id: str


@app.post("/api/sessions")
async def create_session(req: CreateSessionReq, user: dict = Depends(require_auth)):
    """创建训练会话(记录训练人员 = 登录用户 uid)"""
    # 锁内完成「容量检查 + 创建」,避免两个并发请求同时读到一个空位、双双创建。
    async with _session_create_lock:
        if len(session_manager.list_active()) >= settings.max_active_sessions:
            raise HTTPException(429, "并发训练会话数已达上限，请稍后再试")
        loader = CaseLoader()
        try:
            case = loader.load(req.case_id)
        except CaseLoadError as e:
            logger.warning(f"case load failed for {req.case_id}: {e}")
            raise HTTPException(404, "剧本不存在")
        session_id = await session_manager.create(
            case_config=case,
            api_key=settings.dashscope_api_key,
            ws_url=settings.ali_ws_url,
            owner_uid=user["uid"],
            vad_silence_duration_ms=settings.vad_silence_duration_ms,
            vad_threshold=settings.vad_threshold,
            auto_route=settings.auto_route,
            ping_seconds=settings.npc_ping_seconds if settings.auto_route else 0.0,
        )
    # 创建 session row in DB
    await asyncio.to_thread(create_session_row, session_id, req.case_id, user["uid"])
    return {"session_id": session_id}


@app.get("/api/history")
async def api_list_history(
    limit: int = 50,
    sort: str = "time_desc",
    uid: str = "",
    user: dict = Depends(require_auth),
):
    """列出训练历史。sort: time_desc|time_asc|score_desc。

    调解员只看自己的历史;管理员可看全部,或按 uid 过滤。
    """
    limit = max(1, min(limit, 200))
    if user["role"] != "admin":
        uid = user["uid"]  # 调解员强制只看自己
    return await asyncio.to_thread(list_history, limit, sort, uid or None)


@app.get("/api/history/{session_id}")
async def api_get_history(session_id: str, user: dict = Depends(require_auth)):
    """获取单条历史详情。调解员仅能看自己的(越权按 404 处理,不泄露存在性)。"""
    detail = await asyncio.to_thread(get_history, session_id)
    if not detail:
        raise HTTPException(404, "not found")
    if user["role"] != "admin" and detail.get("trainer") != user["uid"]:
        raise HTTPException(404, "not found")
    return detail


@app.delete("/api/history", dependencies=[Depends(require_admin)])
async def api_clear_history():
    """清空全部历史记录(管理员维护,已结束会话 + 其转写与评审),返回删除条数。"""
    deleted = await asyncio.to_thread(clear_history)
    return {"deleted": deleted}


# ============ WebSocket ============

class ActiveSession:
    """单个活跃 WebSocket 连接的会话上下文"""
    def __init__(
        self,
        session: Session,
        log: TranscriptLog,
        router: AudioRouter,
        director: Optional[TurnDirector] = None,
    ):
        self.session = session
        self.log = log
        self.router = router
        # 自动路由调度器（auto_route 关时为 None，旧的「手动切标签」跨不变）
        self.director = director
        # 客户端当前"应该听到"的 NPC。
        # 用于过滤掉旧 NPC 残留的 audio_chunk,防止切换瞬间的尾巴与新 NPC 开头叠加
        self._frontend_active_npc: Optional[str] = None
        # 每个 NPC 的 audio_chunk 计数(用于日志定位是哪一轮响应的第几块)
        self._npc_chunk_count: dict[str, int] = {npc_id: 0 for npc_id in session.npc_sessions}
        # 已告知前端「该 NPC 上游断线」的去重标记(npc_error 只发一次)
        self._npc_disconnects: set[str] = set()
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
            npc.client._callbacks["on_disconnect"] = lambda _npc_id=npc_id: self._on_npc_disconnect(_npc_id)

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
        # 写入 transcript log
        if role == "assistant":
            role_label = npc_id
        else:
            role_label = "mediator"
        entry = TranscriptEntry(
            round=1,
            role=role_label,
            text=text,
            npc_id=npc_id,
        )
        await self.log.append_async(entry)
        if hasattr(self, "_ws_send"):
            await self._ws_send({
                "type": "transcript",
                "role": role_label,
                "text": text,
                "round": 1,
                # npc 对 NPC 发言就是它自己，对调解员发言则是"这句话说给谁听"。
                # 前端据此把调解员气泡放进正确的标签，而不是当前的 active 标签。
                "npc": npc_id,
            })
        # 自动路由：这个 NPC 说的话同步给其他 NPC（全场上下文一致）
        if role == "assistant" and self.director:
            await self.director.on_npc_said(npc_id, text)

    async def _on_npc_transcript_delta(self, npc_id: str, role: str, delta: str):
        """流式转写增量:边说边出字。

        不过滤非活跃 NPC —— 切走后旧 NPC 说完的那句，字幕要照常送到前端，
        由前端按 role 分流成"未读"。音频则相反，仍由 _on_npc_audio 丢弃。
        不写 log（等 done 事件再统一落库）。
        """
        role_label = npc_id if role == "assistant" else "mediator"
        if hasattr(self, "_ws_send"):
            await self._ws_send({
                "type": "transcript_delta", "role": role_label, "delta": delta
            })

    async def _on_npc_response_started(self, npc_id: str, response_id: str) -> None:
        """Aliyun response.created 到达 → 通知前端该 NPC 开始新一轮响应。"""
        if hasattr(self, "_ws_send"):
            await self._ws_send({
                "type": "npc_response_started",
                "npc": npc_id,
                "response_id": response_id,
            })
        if self.director:
            await self.director.on_npc_started(npc_id)

    async def _on_npc_response_done(self, npc_id: str):
        # 下发给前端：半双工门控需要知道 NPC 这一轮说完了（音频可能还在播）。
        if hasattr(self, "_ws_send"):
            await self._ws_send({"type": "npc_response_done", "npc": npc_id})
        if self.director:
            await self.director.on_npc_done(npc_id)

    async def _on_npc_disconnect(self, npc_id: str):
        """上游语音连接断开(快速失败):通知前端优雅结束训练。幂等(每个 NPC 只发一次)。"""
        if npc_id in self._npc_disconnects:
            return
        self._npc_disconnects.add(npc_id)
        if hasattr(self, "_ws_send"):
            await self._ws_send({
                "type": "npc_error",
                "npc": npc_id,
                "message": "语音服务连接中断",
            })


@app.websocket("/ws/{session_id}")
async def ws_endpoint(ws: WebSocket, session_id: str):
    token = ws.cookies.get(COOKIE_NAME)
    uid = verify_session_token(settings.session_secret, token)
    user = get_user_by_uid(uid) if uid else None
    # 未登录/账号不存在/已禁用 一律 4401 关闭;身份只认 cookie。
    if not user or user.get("status") != "active":
        await ws.close(code=4401)
        return
    session = session_manager.get(session_id)
    if not session:
        await ws.accept()
        await ws.send_json({"type": "error", "message": "session not found"})
        await ws.close()
        return
    # 会话归属校验:非创建者一律 4403 关闭(身份只认 cookie,不认 URL 参数)。
    if session.owner_uid != user["uid"]:
        await ws.close(code=4403)
        return
    # 会话只允许建立一次 WS 连接:重复连接 4409,防止并发客户端抢占同一个会话。
    if session.ever_connected:
        await ws.close(code=4409)
        return
    await ws.accept()
    session.ever_connected = True

    # 构建会话上下文。断线即快速失败销毁会话(无重连/回填路径),
    # 所以每次 WS 首次建立时转写必为空,直接新建空日志即可。
    log = TranscriptLog(session_id)
    router = AudioRouter(session.npc_sessions)
    ctx = ActiveSession(session, log, router)

    async def send_json(data):
        await ws.send_json(data)
    ctx._ws_send = send_json

    # 自动路由：调解员的声音不再喂给 NPC，而是进独立的 ASR；路由判定后
    # 再让该说话的 NPC 用“注入文字 + response.create”开口。
    # 取会话创建时的快照（session.auto_route），避免中途改配置导致半程生效。
    # `is True` 而不是真值判断：测试里的 Session 是 MagicMock，属性会变成
    # MagicMock（真值且不可 JSON 序列化），只有显式 True 才算开启。
    auto_route = session.auto_route is True
    asr: Optional[AsrClient] = None
    if auto_route:
        director = TurnDirector(
            case=session.case_config,
            log=log,
            audio_router=router,
            npcs=session.npc_sessions,
            send=send_json,
            set_frontend_active=lambda npc_id: setattr(ctx, "_frontend_active_npc", npc_id),
            on_npc_dead=ctx._on_npc_disconnect,
        )
        ctx.director = director
        asr = AsrClient(
            api_key=settings.dashscope_api_key,
            ws_url=settings.asr_ws_url,
            model=settings.asr_model,
            max_sentence_silence=settings.asr_sentence_silence_ms,
            silence_keepalive_seconds=settings.asr_silence_keepalive_seconds,
        )
        asr.configure(
            on_partial=director.on_asr_partial,
            on_final=director.on_asr_final,
            on_unavailable=director.on_asr_unavailable,
        )
        ctx.asr = asr

    # 推送 session_started
    await ws.send_json({
        "type": "session_started",
        "session_id": session_id,
        "auto_route": auto_route,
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
                "gender": p.gender,
            }
            for p in session.case_config.npcs.values()
        ],
    })

    try:
        while True:
            raw = await ws.receive_text()
            session.last_activity = time.time()
            msg = json.loads(raw)
            msg_type = msg.get("type")

            if msg_type == "activate_npc":
                npc_id = msg["npc"]
                if ctx.director:
                    # 自动路由：手动点标签 = 直接接管，让这个角色现在就说
                    try:
                        await ctx.director.force_npc(npc_id, speak=True)
                    except Exception:
                        logger.exception(f"[{session_id[:8]}] force_npc failed")
                    continue
                old_npc = router.active_npc
                logger.info(
                    f"[{session_id[:8]}] SWITCH {old_npc} -> {npc_id}"
                )
                # 生成共享上下文摘要(让新 NPC 知道刚才别人说了什么)
                summary = log.get_summary_for_npc(npc_id)
                # 1) 通知客户端立刻静音 —— 旧 NPC 的音频仍在 stream，
                #    但前端不该再听到（它的整段文本稍后会作为未读出现）。
                await ws.send_json({"type": "npc_stop_audio"})
                # 2) 先更新前端激活标记 —— _on_npc_audio 会丢弃旧 NPC 的尾巴
                ctx._frontend_active_npc = npc_id
                # 3) 切换路由器:不取消旧 NPC 响应 + 注入上下文 + 触发新 NPC 响应
                try:
                    await router.set_active(npc_id, context_summary=summary)
                except (AliyunClientError, ConnectionClosed):
                    # 目标 NPC 上游已死:发 npc_error 优雅结束,而非异常冒到外层 finalize 拖垮健康 NPC
                    logger.warning(f"[{session_id[:8]}] activate {npc_id} failed: upstream dead")
                    await ctx._on_npc_disconnect(npc_id)
                    break
                # 4) 客户端解除静音
                await ws.send_json({"type": "npc_activated", "npc": npc_id})

            elif msg_type == "audio_chunk":
                audio_bytes = base64.b64decode(msg["data"])
                # 只在每 10 块打 DEBUG,避免刷屏
                if not hasattr(ctx, "_mediator_chunk_count"):
                    ctx._mediator_chunk_count = 0
                ctx._mediator_chunk_count += 1
                if ctx._mediator_chunk_count == 1 or ctx._mediator_chunk_count % 10 == 1:
                    logger.debug(
                        f"[{session_id[:8]}] RECV audio_chunk from mediator "
                        f"#{ctx._mediator_chunk_count} bytes={len(audio_bytes)} "
                        f"-> {('asr' if asr else router.active_npc)}"
                    )
                if asr is not None:
                    await asr.send_audio(audio_bytes)
                    continue
                try:
                    await router.feed_mediator_audio(audio_bytes)
                except (AliyunClientError, ConnectionClosed):
                    # 当前激活 NPC 上游已死:发 npc_error 优雅结束(继续上传只会反复失败)
                    dead_npc = router.active_npc or "unknown"
                    logger.warning(f"[{session_id[:8]}] feed audio to {dead_npc} failed: upstream dead")
                    await ctx._on_npc_disconnect(dead_npc)
                    break

            elif msg_type == "client_info":
                # 客户端诊断上报(MIC_INFO):机型/浏览器/麦克风实况,排查弱麦问题用。
                # 不落库,仅进日志;grep "CLIENT_INFO" 即可定位。
                logger.info(
                    f"[{session_id[:8]}] CLIENT_INFO "
                    f"platform={msg.get('platform')} wechat={msg.get('wechat')} "
                    f"sampleRate={msg.get('sampleRate')} mic={msg.get('mic')} "
                    f"screen={msg.get('screen')} dpr={msg.get('dpr')} "
                    f"ua={str(msg.get('ua', ''))[:200]}"
                )

            elif msg_type == "mic_stats":
                # 麦克风电平统计(每 ~60s):avg/max 低到贴地 → 弱麦实锤。
                logger.info(
                    f"[{session_id[:8]}] MIC_STATS avg={msg.get('avg')} "
                    f"max={msg.get('max')} samples={msg.get('samples')}"
                )

            elif msg_type == "end_session":
                # 先确认告诉客户端"已结束",再异步清理 NPCs,避免 Aliyun 关闭
                # 卡住导致用户觉得结束按钮没反应。
                await asyncio.to_thread(log.freeze, 1)
                await ws.send_json({"type": "session_ended"})
                review.schedule_review(session_id)
                asyncio.create_task(_safe_end(session_id, session_manager))
                break

    except WebSocketDisconnect:
        logger.info(f"WebSocket disconnected for {session_id}, finalizing session")
        await _finalize_session(session_id, log)
    except Exception as e:
        logger.exception(f"WebSocket error: {e}")
        await _finalize_session(session_id, log)
    finally:
        # 自动路由的旁路资源：ASR 上游连接 + 调度器定时任务，跟着 WS 一起收。
        if asr is not None:
            try:
                await asr.close()
            except Exception:
                logger.debug("asr close failed", exc_info=True)
        if ctx.director is not None:
            try:
                await ctx.director.close()
            except Exception:
                logger.debug("director close failed", exc_info=True)


# ============ 静态文件(前端) ============

FRONTEND_DIR = Path(__file__).parent.parent / "frontend"
if FRONTEND_DIR.is_dir():
    # 静态资源 (assets 含图标/头像)
    app.mount("/static", StaticFiles(directory=FRONTEND_DIR / "assets"), name="static")
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIR / "assets"), name="assets")
    app.mount("/css", StaticFiles(directory=FRONTEND_DIR / "css"), name="css")
    app.mount("/js", StaticFiles(directory=FRONTEND_DIR / "js"), name="js")

    def _guarded_page(request: Request, filename: str):
        """受保护页面:未登录时服务端直接 302 到登录页。

        前端还有 auth-guard.js 守卫;这里是服务端兜底 —— 即便浏览器/微信 webview
        长期缓存了旧 JS(模块加载失败,守卫代码没跑起来),也不会停在空白壳页上。
        login.html / manifest / sw / 静态资源不在保护范围(登录页需可访问)。
        """
        if not verify_session_token(settings.session_secret, request.cookies.get(COOKIE_NAME)):
            root = request.scope.get("root_path", "") or ""
            return RedirectResponse(f"{root}/login.html", status_code=302)
        return FileResponse(FRONTEND_DIR / filename)

    def _admin_page(request: Request, filename: str):
        """管理员专用页面:未登录 302 登录页,非管理员 302 首页(服务端兜底)。

        前端还有 requireAdmin() 守卫;这里是服务端兜底 —— 即便缓存了旧 JS 守卫没跑,
        调解员也无法拿到管理中心/用户详情壳页(数据层 /api/users* 亦 403,双保险)。
        """
        uid = verify_session_token(settings.session_secret, request.cookies.get(COOKIE_NAME))
        user = get_user_by_uid(uid) if uid else None
        root = request.scope.get("root_path", "") or ""
        if not user or user.get("status") != "active":
            return RedirectResponse(f"{root}/login.html", status_code=302)
        if user.get("role") != "admin":
            return RedirectResponse(f"{root}/index.html", status_code=302)
        return FileResponse(FRONTEND_DIR / filename)

    @app.get("/")
    async def index(request: Request):
        return _guarded_page(request, "index.html")

    @app.get("/index.html")
    async def index_page(request: Request):
        return _guarded_page(request, "index.html")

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
    async def session_page(request: Request):
        return _guarded_page(request, "session.html")

    @app.get("/history.html")
    async def history_page(request: Request):
        return _guarded_page(request, "history.html")

    @app.get("/history-detail.html")
    async def history_detail_page(request: Request):
        return _guarded_page(request, "history-detail.html")

    @app.get("/settings.html")
    async def settings_page(request: Request):
        return _guarded_page(request, "settings.html")

    @app.get("/login.html")
    async def login_page():
        return FileResponse(FRONTEND_DIR / "login.html")

    @app.get("/register.html")
    async def register_page():
        return FileResponse(FRONTEND_DIR / "register.html")

    @app.get("/about.html")
    async def about_page():
        # 公开页：未登录也能从登录页点进来
        return FileResponse(FRONTEND_DIR / "about.html")

    @app.get("/admin.html")
    async def admin_page(request: Request):
        return _admin_page(request, "admin.html")

    @app.get("/user-detail.html")
    async def user_detail_page(request: Request):
        return _admin_page(request, "user-detail.html")

    @app.get("/case-detail.html")
    async def case_detail_page(request: Request):
        return _admin_page(request, "case-detail.html")