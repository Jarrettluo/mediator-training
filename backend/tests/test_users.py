"""多用户 / 权限测试:注册、登录、管理员用户管理端点、历史归属过滤。"""
import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend import auth as auth_module
from backend import config as config_module
from backend import db as db_module
from backend.auth import COOKIE_NAME, create_session_token, hash_password


@pytest.fixture
def user_db(monkeypatch, tmp_path):
    """隔离 SQLite 并播种管理员(uid=phone='admin'),固定 session_secret,清空登录限流。"""
    monkeypatch.setattr(config_module.settings, "sqlite_path", str(tmp_path / "test.db"))
    monkeypatch.setattr(config_module.settings, "admin_username", "admin")
    monkeypatch.setattr(config_module.settings, "admin_password_hash", hash_password("admin-pw"))
    monkeypatch.setattr(config_module.settings, "session_secret", "test-secret-key")
    db_module.init_db()  # 建表 + 播种 admin
    auth_module._login_limiter._hits.clear()  # 登录限流是进程级单例,跨测试累计,这里清空
    auth_module._register_limiter._hits.clear()  # 注册限流同样清空
    yield
    db_module.reset_db()


def _client(cookie_uid="admin"):
    """带指定 uid 的会话 Cookie 的 TestClient(uid=None 表示匿名)。"""
    client = TestClient(app)
    if cookie_uid:
        token = create_session_token("test-secret-key", cookie_uid)
        client.cookies.set(COOKIE_NAME, token)
    return client


def _register(client, phone="13800001111", password="secret6", nickname="小张"):
    return client.post(
        "/api/auth/register",
        json={"phone": phone, "password": password, "nickname": nickname},
    )


# ---------- 注册 ----------

def test_register_success_returns_cookie_and_mediator_role(user_db):
    client = TestClient(app)
    r = _register(client)
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True
    assert body["role"] == "mediator"
    assert body["nickname"] == "小张"
    assert body["uid"].startswith("u_")
    assert COOKIE_NAME in r.cookies


def test_register_duplicate_phone_409(user_db):
    client = TestClient(app)
    assert _register(client).status_code == 200
    assert _register(client).status_code == 409


def test_register_invalid_phone_422(user_db):
    client = TestClient(app)
    r = _register(client, phone="12345")
    assert r.status_code == 422


def test_register_weak_password_422(user_db):
    client = TestClient(app)
    r = _register(client, password="12345")  # < 6 位
    assert r.status_code == 422


# ---------- 登录 ----------

def test_register_then_login_roundtrip(user_db):
    client = TestClient(app)
    _register(client)

    client2 = TestClient(app)
    r = client2.post("/api/auth/login", json={"phone": "13800001111", "password": "secret6"})
    assert r.status_code == 200
    body = r.json()
    assert body["uid"].startswith("u_")
    assert body["nickname"] == "小张"
    assert body["role"] == "mediator"


def test_login_wrong_password_401(user_db):
    client = TestClient(app)
    _register(client)
    r = client.post("/api/auth/login", json={"phone": "13800001111", "password": "wrong"})
    assert r.status_code == 401


def test_login_disabled_user_403(user_db):
    # 用匿名客户端注册,避免 register 回包 Set-Cookie 覆盖掉 admin 的会话
    uid = _register(TestClient(app)).json()["uid"]
    admin = _client("admin")
    assert admin.patch(f"/api/users/{uid}", json={"status": "disabled"}).status_code == 200

    r = _client().post("/api/auth/login", json={"phone": "13800001111", "password": "secret6"})
    assert r.status_code == 403


def test_login_writes_last_login(user_db):
    client = TestClient(app)
    uid = _register(client).json()["uid"]
    _client().post("/api/auth/login", json={"phone": "13800001111", "password": "secret6"})
    assert db_module.get_user_by_uid(uid)["last_login_at"] is not None


# ---------- 用户管理端点 ----------

def test_list_users_requires_admin(user_db):
    med_uid = _register(TestClient(app)).json()["uid"]
    r = _client(med_uid).get("/api/users")
    assert r.status_code == 403


def test_admin_lists_users(user_db):
    _register(TestClient(app))

    r = _client("admin").get("/api/users")
    assert r.status_code == 200
    users = r.json()
    assert len(users) == 2
    assert users[0]["uid"] == "admin"  # 种子 admin 排最前(created_at 最小)
    assert users[0]["role"] == "admin"
    # admin 行不暴露 password_hash
    assert "password_hash" not in users[0]


def test_admin_get_user_detail(user_db):
    med_uid = _register(TestClient(app)).json()["uid"]

    r = _client("admin").get(f"/api/users/{med_uid}")
    assert r.status_code == 200
    body = r.json()
    assert body["uid"] == med_uid
    assert body["phone"] == "13800001111"
    assert body["nickname"] == "小张"
    assert body["role"] == "mediator"
    assert body["status"] == "active"
    assert "history" in body
    assert "password_hash" not in body


def test_admin_get_missing_user_404(user_db):
    assert _client("admin").get("/api/users/nope").status_code == 404


def test_admin_patch_role_and_status(user_db):
    med_uid = _register(TestClient(app)).json()["uid"]
    admin = _client("admin")

    assert admin.patch(f"/api/users/{med_uid}", json={"role": "admin"}).status_code == 200
    assert db_module.get_user_by_uid(med_uid)["role"] == "admin"

    assert admin.patch(f"/api/users/{med_uid}", json={"status": "disabled"}).status_code == 200
    assert db_module.get_user_by_uid(med_uid)["status"] == "disabled"


def test_admin_patch_self_forbidden(user_db):
    r = _client("admin").patch("/api/users/admin", json={"role": "mediator"})
    assert r.status_code == 403


def test_admin_search_users(user_db):
    _register(TestClient(app), phone="13900002222", nickname="李四")

    r = _client("admin").get("/api/users", params={"search": "139"})
    assert r.status_code == 200
    assert [u["phone"] for u in r.json()] == ["13900002222"]


# ---------- 历史归属过滤 ----------

def _seed_history(mediator_uid):
    db_module.create_session_row("s_admin", "case_x", "admin")
    db_module.end_session("s_admin", 1)
    db_module.create_session_row("s_med", "case_x", mediator_uid)
    db_module.end_session("s_med", 1)


def test_history_mediator_sees_only_own(user_db):
    med_uid = _register(TestClient(app)).json()["uid"]
    _seed_history(med_uid)

    r = _client(med_uid).get("/api/history")
    assert r.status_code == 200
    assert [i["session_id"] for i in r.json()] == ["s_med"]


def test_history_admin_sees_all_and_uid_filter(user_db):
    med_uid = _register(TestClient(app)).json()["uid"]
    _seed_history(med_uid)

    admin = _client("admin")
    r = admin.get("/api/history")
    assert {i["session_id"] for i in r.json()} == {"s_admin", "s_med"}

    r2 = admin.get("/api/history", params={"uid": med_uid})
    assert [i["session_id"] for i in r2.json()] == ["s_med"]


def test_history_detail_mediator_forbidden_other(user_db):
    med_uid = _register(TestClient(app)).json()["uid"]
    _seed_history(med_uid)

    # 调解员看别人的会话 → 404(越权按不存在处理,不泄露存在性)
    assert _client(med_uid).get("/api/history/s_admin").status_code == 404
    # 管理员不受限
    assert _client("admin").get("/api/history/s_admin").status_code == 200


def test_history_sort_score_desc_null_last(user_db):
    db_module.create_session_row("s1", "c", "admin")
    db_module.end_session("s1", 1)
    db_module.create_session_row("s2", "c", "admin")
    db_module.end_session("s2", 1)
    db_module.create_session_row("s3", "c", "admin")
    db_module.end_session("s3", 1)
    db_module.upsert_review("s1", "done", 50, [], "", "", None)
    db_module.upsert_review("s3", "done", 90, [], "", "", None)  # s2 无评分

    r = _client("admin").get("/api/history", params={"sort": "score_desc"})
    ids = [i["session_id"] for i in r.json()]
    # 90 → 50 → 未评分(s2 排最末)
    assert ids.index("s3") < ids.index("s1") < ids.index("s2")


# ---------- 重置密码 ----------

def test_admin_reset_password_then_relogin(user_db):
    uid = _register(TestClient(app), phone="13800001111", password="oldpass9").json()["uid"]

    res = _client("admin").post(f"/api/users/{uid}/reset-password", json={"password": "newpass9"})
    assert res.status_code == 200

    # 旧密码失效,新密码可登录
    assert _client().post("/api/auth/login", json={"phone": "13800001111", "password": "oldpass9"}).status_code == 401
    assert _client().post("/api/auth/login", json={"phone": "13800001111", "password": "newpass9"}).status_code == 200


def test_reset_password_requires_admin(user_db):
    med_uid = _register(TestClient(app)).json()["uid"]
    r = _client(med_uid).post(f"/api/users/{med_uid}/reset-password", json={"password": "zzzzzz"})
    assert r.status_code == 403


def test_reset_password_weak_422(user_db):
    uid = _register(TestClient(app)).json()["uid"]
    r = _client("admin").post(f"/api/users/{uid}/reset-password", json={"password": "12345"})
    assert r.status_code == 422


def test_reset_password_missing_user_404(user_db):
    r = _client("admin").post("/api/users/nope/reset-password", json={"password": "zzzzzz"})
    assert r.status_code == 404


# ---------- 管理员页服务端守卫 ----------

def test_admin_page_served_to_admin(user_db):
    assert _client("admin").get("/admin.html").status_code == 200
    assert _client("admin").get("/user-detail.html").status_code == 200


def test_admin_page_redirects_non_admin(user_db):
    med_uid = _register(TestClient(app)).json()["uid"]
    r = _client(med_uid).get("/admin.html", follow_redirects=False)
    assert r.status_code == 302
    assert r.headers["location"].endswith("/index.html")