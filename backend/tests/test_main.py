"""测试 FastAPI 主应用 + WebSocket"""
import asyncio
import json
import pytest
from fastapi.testclient import TestClient
from unittest.mock import AsyncMock, MagicMock, patch
from backend.main import app, ActiveSession
from backend.case_loader import CaseConfig, NpcConfig
from backend import main as main_module
from backend import session_manager as sm_module
from backend import case_loader as cl_module


@pytest.fixture
def sample_case_config():
    return CaseConfig(
        case_id="case_test",
        title="测试案件",
        summary="测试",
        difficulty="beginner",
        difficulty_label="初级",
        estimated_minutes=10,
        tags=[],
        npcs={
            "consumer": NpcConfig("consumer", "王女士", "消费者", "王女士", "v1", None, "你是消费者"),
            "operator": NpcConfig("operator", "陈总", "经营者", "陈总", "v2", None, "你是经营者"),
        },
    )


@pytest.fixture(autouse=True)
def mock_session_manager(sample_case_config, mock_settings, tmp_path, monkeypatch):
    """注入 mock SessionManager (同时替换 main 模块引用)"""
    # 重置并初始化 DB,避免测试间数据污染
    from backend.db import init_db, reset_db
    reset_db()
    init_db()

    mock_sm = MagicMock()
    mock_sm.create = AsyncMock(return_value="sess_test_001")
    mock_sm.get = MagicMock(return_value=MagicMock(
        session_id="sess_test_001",
        case_config=sample_case_config,
        npc_sessions={},
        owner_uid="admin",
        ever_connected=False,
    ))
    mock_sm.end = AsyncMock()
    sm_module.session_manager = mock_sm
    main_module.session_manager = mock_sm
    yield
    # 恢复原始单例(避免污染其他测试)
    import backend.session_manager as _sm
    main_module.session_manager = _sm.session_manager


def test_health_endpoint():
    """/api/health 应返回 ok 及组件配置状态"""
    client = TestClient(app)
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert isinstance(body["dashscope_configured"], bool)
    assert isinstance(body["llm_configured"], bool)


def test_login_page_served_publicly():
    """/login.html 应公开可直接访问（登录门在前端 + API 层，静态页不挂 require_auth）"""
    client = TestClient(app)
    r = client.get("/login.html")
    assert r.status_code == 200
    # 品牌标志已从 Font Awesome 天平换成 Kubai speech（2026-12-26）
    assert "brand-icon" in r.text
    assert "kubai-icon" in r.text


def test_protected_pages_redirect_to_login_when_unauthenticated():
    """未登录访问受保护页面:服务端应 302 到登录页。

    兜底背景:浏览器/微信 webview 长期缓存旧 JS 时,前端守卫可能根本没跑起来,
    服务端 302 保证不会停在“壳页”。
    """
    client = TestClient(app)
    for path in ("/", "/index.html", "/session.html", "/history.html",
                 "/history-detail.html", "/settings.html", "/admin.html",
                 "/user-detail.html", "/case-detail.html"):
        r = client.get(path, follow_redirects=False)
        assert r.status_code == 302, f"{path} -> {r.status_code}"
        assert r.headers["location"].endswith("/login.html"), path


def test_protected_pages_served_when_authenticated(authed_client):
    """已登录访问受保护页面:应正常 200。"""
    for path in ("/", "/index.html", "/session.html"):
        r = authed_client.get(path, follow_redirects=False)
        assert r.status_code == 200, f"{path} -> {r.status_code}"


def test_list_cases(authed_client):
    """/api/cases 应返回案例列表(含来源/上传人/更新时间元信息)"""
    row = {
        "case_id": "c1", "title": "测试1", "summary": "x", "difficulty": "beginner",
        "difficulty_label": "初级", "estimated_minutes": 10, "tags": ["a"],
        "source": "seed", "uploaded_by": None,
        "created_at": "2026-09-30 00:00:00", "updated_at": "2026-09-30 00:00:00",
        "npcs": [{"name": "王女士"}],
    }
    with patch.object(main_module, "list_cases_from_db", return_value=[row]):
        client = authed_client
        r = client.get("/api/cases")
        assert r.status_code == 200
        data = r.json()
        assert len(data) == 1
        assert data[0]["case_id"] == "c1"
        assert data[0]["source"] == "seed"
        assert data[0]["uploaded_by"] is None
        assert data[0]["npc_names"] == ["王女士"]


def test_create_session(sample_case_config, authed_client):
    """POST /api/sessions 应创建 session"""
    with patch.object(cl_module.CaseLoader, "load", return_value=sample_case_config):
        client = authed_client
        r = client.post("/api/sessions", json={"case_id": "case_test"})
        assert r.status_code == 200
        data = r.json()
        assert "session_id" in data


def test_create_session_records_trainer_username(sample_case_config, authed_client):
    """创建会话时应把登录用户名记为训练人员。"""
    from backend import db
    from backend.config import settings
    with patch.object(cl_module.CaseLoader, "load", return_value=sample_case_config):
        r = authed_client.post("/api/sessions", json={"case_id": "case_test"})
        assert r.status_code == 200
        sid = r.json()["session_id"]
    assert db.get_session(sid)["username"] == settings.admin_username


def test_clear_history_endpoint(authed_client):
    """DELETE /api/history 应清空已结束会话并返回删除条数。"""
    from backend import db
    db.create_session_row("sess_h1", "case_test", "admin")
    db.end_session("sess_h1", 1)

    r = authed_client.delete("/api/history")
    assert r.status_code == 200
    assert r.json() == {"deleted": 1}
    assert db.get_session("sess_h1") is None


def test_create_session_rejected_when_at_capacity(authed_client):
    """并发会话数达上限时 POST /api/sessions 应返回 429。"""
    from backend.config import settings
    fake_active = list(range(settings.max_active_sessions + 1))
    with patch.object(main_module.session_manager, "list_active", return_value=fake_active):
        r = authed_client.post("/api/sessions", json={"case_id": "case_test"})
        assert r.status_code == 429


def make_active_session():
    npc = MagicMock()
    npc.client = MagicMock()
    npc.client._callbacks = {}
    session = MagicMock(
        session_id="sess_test_001",
        npc_sessions={"consumer": npc},
    )
    log = MagicMock()
    log.append_async = AsyncMock()  # _on_npc_transcript 用到的异步写日志
    ctx = ActiveSession(
        session=session,
        log=log,
        router=MagicMock(),
    )
    ctx._frontend_active_npc = "consumer"
    ctx._ws_send = AsyncMock()
    return ctx, log


@pytest.fixture
def active_session_ctx():
    """返回 (ctx, sent),sent 收集所有下发到前端的 WS 消息。"""
    ctx, _ = make_active_session()
    sent = []

    async def collect(data):
        sent.append(data)

    ctx._ws_send = collect
    return ctx, sent


@pytest.mark.asyncio
async def test_mediator_transcript_carries_target_npc(active_session_ctx):
    """调解员的整段转写必须带 npc 字段，前端才知道气泡该进哪个标签。"""
    ctx, sent = active_session_ctx

    await ctx._on_npc_transcript("consumer", "user", "王女士您好", )

    msg = [m for m in sent if m["type"] == "transcript"][0]
    assert msg["role"] == "mediator"
    assert msg["npc"] == "consumer"
    assert msg["text"] == "王女士您好"


@pytest.mark.asyncio
async def test_npc_response_done_is_forwarded(active_session_ctx):
    """response.done 必须下发给前端 —— 半双工门控靠它解除暂停。"""
    ctx, sent = active_session_ctx

    await ctx._on_npc_response_done("consumer")

    assert {"type": "npc_response_done", "npc": "consumer"} in sent


@pytest.mark.asyncio
async def test_inactive_npc_transcript_delta_is_still_forwarded(active_session_ctx):
    """切走后旧 NPC 的流式字幕仍要下发 —— 前端的未读角标依赖它。"""
    ctx, sent = active_session_ctx
    ctx._frontend_active_npc = "operator"   # 当前在看经营者

    await ctx._on_npc_transcript_delta("consumer", "assistant", "我还有话")

    assert {"type": "transcript_delta", "role": "consumer", "delta": "我还有话"} in sent


@pytest.mark.asyncio
async def test_inactive_npc_audio_is_still_dropped(active_session_ctx):
    """字幕放行，但音频不放行 —— 未读的那句话不该被听见。"""
    ctx, sent = active_session_ctx
    ctx._frontend_active_npc = "operator"

    await ctx._on_npc_audio("consumer", "AAAA")

    assert [m for m in sent if m["type"] == "audio_chunk"] == []


@pytest.mark.asyncio
async def test_finalize_session_freezes_log_and_ends():
    """断开/结束时统一 freeze 并关闭上游连接。"""
    log = MagicMock()
    log.freeze = MagicMock()
    with patch.object(main_module.session_manager, "end", new=AsyncMock()) as mock_end, \
            patch.object(main_module.review, "schedule_review") as mock_review:
        await main_module._finalize_session("sess_x", log)

    log.freeze.assert_called_once_with(1)
    mock_end.assert_awaited_once_with("sess_x")
    mock_review.assert_called_once_with("sess_x")


@pytest.mark.asyncio
async def test_safe_end_forces_close_on_timeout():
    """end() 在 pop 后挂起时,兜底应仍能强制关闭已缓存的 NPC 连接(修复上游 WS 泄漏)。"""
    npc = MagicMock()
    npc.close = AsyncMock()

    session = MagicMock(npc_sessions={"consumer": npc})
    sm = MagicMock()
    sm.get = MagicMock(return_value=session)

    async def endless(sid):
        await asyncio.sleep(60)  # 模拟 end() 卡在某个 npc.close(),已先 pop 掉 session

    sm.end = AsyncMock(side_effect=endless)

    await main_module._safe_end("sess_hang", sm, timeout=0.05, force_timeout=0.05)

    npc.close.assert_awaited()  # 兜底强制关闭执行了


@pytest.mark.asyncio
async def test_npc_disconnect_notifies_frontend(active_session_ctx):
    """上游语音断线应给前端下发 npc_error。"""
    ctx, sent = active_session_ctx

    await ctx._on_npc_disconnect("consumer")

    assert {"type": "npc_error", "npc": "consumer", "message": "语音服务连接中断"} in sent


def test_dead_npc_activate_sends_npc_error_not_finalize(sample_case_config, authed_client, auth_token):
    """切换到已死 NPC 应发 npc_error 并 break,而非 _finalize_session 把健康 NPC 一并关闭。"""
    from backend.aliyun_client import AliyunClientError

    session = MagicMock(
        session_id="sess_dead_001",
        case_config=sample_case_config,
        npc_sessions={"consumer": MagicMock(), "operator": MagicMock()},
        owner_uid="admin",
        ever_connected=False,
    )
    mock_sm = MagicMock()
    mock_sm.get = MagicMock(return_value=session)
    mock_sm.end = AsyncMock()
    main_module.session_manager = mock_sm

    with patch.object(main_module, "AudioRouter") as MockRouter:
        mock_router = MagicMock()
        mock_router.active_npc = None
        mock_router.set_active = AsyncMock(side_effect=AliyunClientError("upstream WebSocket is dead"))
        mock_router.feed_mediator_audio = AsyncMock()
        MockRouter.return_value = mock_router

        cookie_name, token = auth_token
        with authed_client.websocket_connect(f"/ws/sess_dead_001", cookies={cookie_name: token}) as ws:
            assert ws.receive_json()["type"] == "session_started"
            ws.send_json({"type": "activate_npc", "npc": "consumer"})
            assert ws.receive_json()["type"] == "npc_stop_audio"
            err = ws.receive_json()
            assert err["type"] == "npc_error"
            assert err["npc"] == "consumer"
            # 此刻仍走 break 而非 finalize 路径
            mock_sm.end.assert_not_awaited()


@pytest.mark.asyncio
async def test_create_session_lock_serializes_capacity_check(sample_case_config, monkeypatch):
    """并发两个创建请求且上限=1:仅一个成功、另一个 429(消除 TOCTOU)。"""
    monkeypatch.setattr(main_module.settings, "max_active_sessions", 1)

    created = {"n": 0}
    sm = MagicMock()

    def list_active():
        return list(range(created["n"]))

    sm.list_active = MagicMock(side_effect=list_active)

    async def create(**kwargs):
        await asyncio.sleep(0.05)  # 制造并发窗口:两者可能同时通过容量检查
        created["n"] += 1
        return f"sess_{created['n']}"

    sm.create = AsyncMock(side_effect=create)
    main_module.session_manager = sm

    req = main_module.CreateSessionReq(case_id="case_test")

    async def call():
        try:
            await main_module.create_session(req, user={"uid": "admin", "role": "admin"})
            return 200
        except main_module.HTTPException as e:
            return e.status_code

    with patch.object(cl_module.CaseLoader, "load", return_value=sample_case_config), \
            patch.object(main_module, "create_session_row"):
        results = await asyncio.gather(call(), call())

    assert sorted(results) == [200, 429]
    assert created["n"] == 1
