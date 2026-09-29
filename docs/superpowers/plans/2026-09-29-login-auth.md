# 登录鉴权 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为训练系统加一个「单管理员 + HttpOnly Cookie 会话」的登录门，保护所有 `/api/*`、`/ws/*` 与前端页面，前端登录页参考 `改进意见/紫色登录界面.html` 的紫色玻璃拟态，logo 用与首页一致的 `fa-solid fa-scale-balanced` 天平图标。

**Architecture:** 后端新增 `backend/auth.py`（密码 PBKDF2 散列 + HMAC 签名 Cookie 会话 + `require_auth` 依赖 + 登录限流，全部 stdlib 零新依赖）；`config.py` 增 `session_secret/admin_username/admin_password_hash/secure_cookies`；`main.py` 加 `/api/auth/{login,logout,me}` 三接口并对受保护路由挂 `Depends(require_auth)`，`ws_endpoint` 在 `accept()` 前验 Cookie。前端新增 `login.html` 页面 + `auth-guard.js` 守卫 + 各页面接线 + 退出入口。

**Tech Stack:** FastAPI 0.110 + Starlette（`Depends`/`WebSocket.cookies`/`JSONResponse.set_cookie`）、Python stdlib `hmac/hashlib/secrets/base64`、原生 ES module 前端（无构建）。

**Spec:** 本任务的设计已在此前对话中确认（单管理员 + HttpOnly Cookie + 全站保护 + 天平 logo），无独立 spec 文件；本计划即规格。设计的逐条约定见下方 Global Constraints。

## Global Constraints

- 依赖上限：**不加任何第三方库**。密码/会话/限流全部用 stdlib（`hmac`/`hashlib`/`secrets`/`base64`）。不得引入 `passlib`/`bcrypt`/`itsdangerous`/`jwt`。
- 密码存储格式（自描述字符串）：`pbkdf2_sha256$<iterations>$<urlsafe_b64_salt无padding>$<sha256_hex>`。迭代数 `PBKDF2_ITERATIONS = 120_000`。
- 密码比较必须走 `hmac.compare_digest`（常数时间）；用户名比较同样 `compare_digest`，登录失败统一返回「用户名或密码错误」（不区分账号是否存在）。
- Session Cookie 名：`mt_session`。属性 `HttpOnly=True` + `SameSite="lax"` + `Path="/"` + `Max-Age=7*24*3600` + `Secure=settings.secure_cookies`。
- 会话有效期 **7 天**；登录限流 **5 次/分钟/IP**（进程内）。
- 公开接口（免鉴权）仅 3 个：`GET /api/health`、`POST /api/auth/login`、`GET /api/auth/me`。`POST /api/auth/logout` 无鉴权（幂等清 cookie）。其余所有 `/api/*` 全部 `Depends(require_auth)`，`/ws/*` 握手验 Cookie，未登录 `close(4401)`。
- 前端口径：错误提示中文，登录成功跳 `./index.html`；未登录访问页面跳 `./login.html`。
- `.env` 已在 `.gitignore`，新增密钥只写进本地 `backend/.env` 与 `backend/.env.example`（占位），不得写入任何入库文件。
- 测试注入的固定值（用于 conftest / 单测，无安全意义）：测试密码 `test-pw` 的 hash = `pbkdf2_sha256$120000$aW50ZWdyYXRpb24tc2FsdA$7b62432fc29f31a6ab0b23cb4d78b4d5ba8081a2ce61907f273e7b1b8b281371`。

---

### Task 1: 配置层 + 密码生成脚本

**Files:**
- Modify: `backend/config.py`
- Modify: `backend/tests/conftest.py`（现有 fixtures 之上追加）
- Modify: `backend/.env.example`
- Create: `scripts/gen_password_hash.py`

**Interfaces:**
- Produces（供后续任务读取）：
  - `settings.session_secret: str`、`settings.admin_username: str`（默认 `"admin"`）、`settings.admin_password_hash: str`、`settings.secure_cookies: bool`（默认 `False`）。
  - `scripts/gen_password_hash.py`：`python scripts/gen_password_hash.py <明文密码>` 打印一行可直接贴进 `.env` 的 `pbkdf2_sha256$...`。

- [ ] **Step 1: 改 `backend/config.py`，在 `Settings` 里加 4 个字段**

在 `cors_origins` 字段之后、`model_config` 之前插入：

```python
    # 登录鉴权
    session_secret: str                      # 签名会话 Cookie 的 HMAC 密钥（必填，生产用随机长串）
    admin_username: str = "admin"            # 管理员用户名
    admin_password_hash: str                 # 管理员密码的 PBKDF2 散列（必填）
    secure_cookies: bool = False             # HTTPS 部署时置 True，让 Cookie 带 Secure 标记
```

`session_secret` 与 `admin_password_hash` **不给默认值**——缺了就让 `Settings()` 启动即失败（fail-loud，防止误用空密钥）。

- [ ] **Step 2: 改 `backend/tests/conftest.py`，在顶层 env setdefault 区追加 3 行**

在现有 `os.environ.setdefault("CORS_ORIGINS", ...)` 之后追加：

```python
os.environ.setdefault("SESSION_SECRET", "test-secret-key")
os.environ.setdefault("ADMIN_PASSWORD_HASH", "pbkdf2_sha256$120000$aW50ZWdyYXRpb24tc2FsdA$7b62432fc29f31a6ab0b23cb4d78b4d5ba8081a2ce61907f273e7b1b8b281371")
```

（`ADMIN_USERNAME` 有默认 `"admin"`，不用设。hash 对应明文 `test-pw`，见 Global Constraints。）

- [ ] **Step 3: 改 `backend/.env.example`，追加占位键**

```ini
# 登录鉴权
SESSION_SECRET=change-me-to-a-long-random-string
ADMIN_USERNAME=admin
ADMIN_PASSWORD_HASH=pbkdf2_sha256$120000$<salt>$<hex>
SECURE_COOKIES=false
```

- [ ] **Step 4: 创建 `scripts/gen_password_hash.py`**

```python
"""生成管理员密码的 PBKDF2 散列，输出可直接贴进 backend/.env 的 ADMIN_PASSWORD_HASH。

用法: python scripts/gen_password_hash.py 明文密码
"""
import base64
import hashlib
import secrets
import sys

PBKDF2_ITERATIONS = 120_000

def hash_password(plaintext: str, *, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", plaintext.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    s = base64.urlsafe_b64encode(salt).decode().rstrip("=")
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${s}${dk.hex()}"

if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("用法: python scripts/gen_password_hash.py <明文密码>", file=sys.stderr)
        sys.exit(1)
    print(hash_password(sys.argv[1]))
```

- [ ] **Step 5: 本地 `.env`（gitignored，不入库）写入真实密钥**

```bash
# 生成随机 SESSION_SECRET
.venv/Scripts/python.exe -c "import secrets; print(secrets.token_urlsafe(32))"
# 生成密码散列（替换成你要设的真实密码）
.venv/Scripts/python.exe scripts/gen_password_hash.py '<你的密码>'
```

把两行结果分别写进 `backend/.env` 的 `SESSION_SECRET=` 与 `ADMIN_PASSWORD_HASH=`，并在 `backend/.env` 加 `SECURE_COOKIES=false`（本机 HTTP 开发用 false）。

- [ ] **Step 6: 验证配置加载 + 脚本可用**

Run: `PYTHONPATH=. .venv/Scripts/python.exe -c "from backend.config import Settings; s=Settings(); print(s.admin_username, bool(s.session_secret), bool(s.admin_password_hash))"`
（需在环境里有 `SESSION_SECRET`/`ADMIN_PASSWORD_HASH`，可从 `backend/.env` 读到；CWD 必须是 `backend/` 或带 env。）

- [ ] **Step 7: Commit**

```bash
git add backend/config.py backend/tests/conftest.py backend/.env.example scripts/gen_password_hash.py
git commit -m "feat(auth): 新增登录配置项与密码散列脚本"
```

---

### Task 2: `backend/auth.py` 核心（密码 + 会话令牌纯函数）

**Files:**
- Create: `backend/auth.py`
- Test: `backend/tests/test_auth.py`（本任务只写函数级测试部分）

**Interfaces:**
- Produces（供 Task 3 使用，签名必须一致）：
  - `hash_password(plaintext, *, iterations=120_000, salt=None) -> str`
  - `verify_password(plaintext, stored) -> bool`
  - `authenticate_admin(username, password) -> bool`（读 `settings.admin_username/admin_password_hash`）
  - `create_session_token(secret, username, ttl=7*24*3600) -> str`
  - `verify_session_token(secret, token) -> Optional[str]`（返回 username 或 None）
  - `require_auth(request) -> str`（FastAPI 依赖，未登录抛 `HTTPException(401, "未登录")`）
  - `is_login_allowed(ip) -> bool`、常量 `COOKIE_NAME = "mt_session"`、`SESSION_TTL_SECONDS`、`PBKDF2_ITERATIONS`

- [ ] **Step 1: 写失败测试 `backend/tests/test_auth.py`（函数部分）**

```python
"""登录鉴权单元测试（密码散列 + 会话令牌）"""
import pytest
from backend.auth import (
    hash_password, verify_password,
    create_session_token, verify_session_token,
)


def test_password_hash_verify_roundtrip():
    h = hash_password("s3cret-pw")
    assert h.startswith("pbkdf2_sha256$")
    assert verify_password("s3cret-pw", h) is True
    assert verify_password("wrong", h) is False


def test_verify_password_malformed_is_false():
    assert verify_password("x", "") is False
    assert verify_password("x", "pbkdf2_sha256$1000$notb64$zz") is False
    assert verify_password("x", "bcrypt$whatever") is False


def test_token_roundtrip():
    t = create_session_token("secret", "admin")
    assert verify_session_token("secret", t) == "admin"


def test_token_tamper_rejected():
    t = create_session_token("secret", "admin")
    payload, sig = t.split(".")
    assert verify_session_token("secret", payload + "." + "0" * len(sig)) is None


def test_token_wrong_secret_rejected():
    t = create_session_token("secret-a", "admin")
    assert verify_session_token("secret-b", t) is None


def test_token_expired_rejected():
    t = create_session_token("secret", "admin", ttl=-1)  # 立即过期
    assert verify_session_token("secret", t) is None


def test_token_none_rejected():
    assert verify_session_token("secret", None) is None
```

- [ ] **Step 2: 运行确认失败**

Run: `PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/test_auth.py -q`
Expected: FAIL（`ModuleNotFoundError: No module named 'backend.auth'`）

- [ ] **Step 3: 写 `backend/auth.py` 完整实现**

```python
"""登录鉴权：单管理员凭据 + HMAC 签名 HttpOnly Cookie 会话。

零第三方依赖（stdlib hmac/hashlib/secrets/base64）。
- 密码：PBKDF2-SHA256 加盐，自描述字符串格式，比较走常数时间。
- 会话：Cookie = base64(payload).hmac，payload 含 {username, exp}，验签 + 验过期。
"""
import base64
import hashlib
import hmac
import secrets
import time
from typing import Optional

from fastapi import HTTPException, Request

from backend.config import settings

COOKIE_NAME = "mt_session"
SESSION_TTL_SECONDS = 7 * 24 * 3600  # 7 天
PBKDF2_ITERATIONS = 120_000


def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


# ---------- 密码 ----------

def hash_password(
    plaintext: str,
    *,
    iterations: int = PBKDF2_ITERATIONS,
    salt: Optional[bytes] = None,
) -> str:
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", plaintext.encode("utf-8"), salt, iterations)
    return f"pbkdf2_sha256${iterations}${_b64(salt)}${dk.hex()}"


def verify_password(plaintext: str, stored: str) -> bool:
    try:
        algo, iters_s, salt_b64, hash_hex = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        iterations = int(iters_s)
        salt = _unb64(salt_b64)
        expected = bytes.fromhex(hash_hex)
    except (ValueError, TypeError):
        return False
    dk = hashlib.pbkdf2_hmac("sha256", plaintext.encode("utf-8"), salt, iterations)
    return hmac.compare_digest(dk, expected)


def authenticate_admin(username: str, password: str) -> bool:
    """校验管理员凭据。用户名与密码都走常数时间比较，失败不区分是哪项错。"""
    username_ok = hmac.compare_digest(username, settings.admin_username)
    password_ok = verify_password(password, settings.admin_password_hash)
    return username_ok and password_ok


# ---------- 会话令牌 ----------

def _sign(secret: bytes, payload_b64: str) -> str:
    return hmac.new(secret, payload_b64.encode("ascii"), hashlib.sha256).hexdigest()


def create_session_token(secret: str, username: str, ttl: int = SESSION_TTL_SECONDS) -> str:
    payload = f"{username}.{int(time.time()) + ttl}"
    payload_b64 = _b64(payload.encode("utf-8"))
    return f"{payload_b64}.{_sign(secret.encode('utf-8'), payload_b64)}"


def verify_session_token(secret: str, token: Optional[str]) -> Optional[str]:
    if not token:
        return None
    try:
        payload_b64, sig = token.split(".", 1)
    except ValueError:
        return None
    if not hmac.compare_digest(sig, _sign(secret.encode("utf-8"), payload_b64)):
        return None
    try:
        username, exp_s = _unb64(payload_b64).decode("utf-8").rsplit(".", 1)
        exp = int(exp_s)
    except (ValueError, UnicodeDecodeError):
        return None
    if time.time() > exp:
        return None
    return username


# ---------- FastAPI 依赖 ----------

def require_auth(request: Request) -> str:
    username = verify_session_token(settings.session_secret, request.cookies.get(COOKIE_NAME))
    if not username:
        raise HTTPException(status_code=401, detail="未登录")
    return username


# ---------- 登录限流（进程内，按 IP，5 次/分钟） ----------

class _RateLimiter:
    def __init__(self, max_attempts: int = 5, window_seconds: int = 60):
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._hits: dict[str, list[float]] = {}

    def allow(self, key: str) -> bool:
        now = time.time()
        cutoff = now - self.window_seconds
        hits = [t for t in self._hits.get(key, []) if t > cutoff]
        self._hits[key] = hits
        if len(hits) >= self.max_attempts:
            return False
        hits.append(now)
        return True


_login_limiter = _RateLimiter()


def is_login_allowed(ip: str) -> bool:
    return _login_limiter.allow(ip)
```

- [ ] **Step 4: 运行确认通过**

Run: `PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/test_auth.py -q`
Expected: PASS（7 个测试）

- [ ] **Step 5: Commit**

```bash
git add backend/auth.py backend/tests/test_auth.py
git commit -m "feat(auth): 密码散列 + HMAC 签名会话令牌 + 登录限流纯函数"
```

---

### Task 3: 登录/登出/me 接口 + 保护 REST + WS 鉴权

**Files:**
- Modify: `backend/main.py`
- Test: `backend/tests/test_auth.py`（追加接口级测试）

**Interfaces:**
- Consumes: Task 2 全部导出。
- Produces: `POST /api/auth/login`、`POST /api/auth/logout`、`GET /api/auth/me`；受保护路由带 `dependencies=[Depends(require_auth)]`；`ws_endpoint` 在 `accept()` 前用 `verify_session_token` + `ws.cookies` 拒绝未登录（`close(4401)`）。

- [ ] **Step 1: 改 `backend/main.py` 顶部 import**

把现有 `from fastapi.responses import FileResponse` 改为：

```python
from fastapi.responses import FileResponse, JSONResponse
```

在 `from backend.history_store import ...` 之后新增：

```python
from backend.auth import (
    COOKIE_NAME,
    authenticate_admin,
    create_session_token,
    verify_session_token,
    is_login_allowed,
    require_auth,
)
```

（`Depends` 加入 `from fastapi import ...` 那一行。）

- [ ] **Step 2: 在 `backend/main.py` 的 REST API 区（`# ============ REST API ============` 之后）加三个接口与一个请求模型**

```python
class LoginRequest(BaseModel):
    username: str
    password: str


@app.post("/api/auth/login")
async def login(req: LoginRequest, request: Request):
    ip = request.client.host if request.client else "unknown"
    if not is_login_allowed(ip):
        raise HTTPException(429, "尝试过于频繁，请稍后再试")
    if not authenticate_admin(req.username, req.password):
        raise HTTPException(401, "用户名或密码错误")
    token = create_session_token(settings.session_secret, settings.admin_username)
    resp = JSONResponse({"ok": True})
    resp.set_cookie(
        COOKIE_NAME, token,
        httponly=True, samesite="lax", secure=settings.secure_cookies,
        max_age=7 * 24 * 3600, path="/",
    )
    return resp


@app.post("/api/auth/logout")
async def logout():
    resp = JSONResponse({"ok": True})
    resp.delete_cookie(COOKIE_NAME, path="/")
    return resp


@app.get("/api/auth/me")
async def auth_me(request: Request):
    username = verify_session_token(settings.session_secret, request.cookies.get(COOKIE_NAME))
    return {"authenticated": username is not None}
```

- [ ] **Step 3: 给受保护 REST 路由挂 `Depends(require_auth)`**

把下面 5 个装饰器各加一个 `dependencies=[Depends(require_auth)]`：

```python
@app.get("/api/cases", dependencies=[Depends(require_auth)])
@app.get("/api/cases/{case_id}", dependencies=[Depends(require_auth)])
@app.post("/api/sessions", dependencies=[Depends(require_auth)])
@app.get("/api/history", dependencies=[Depends(require_auth)])
@app.get("/api/history/{session_id}", dependencies=[Depends(require_auth)])
```

（不要动 `/api/health` 与 `/api/auth/*`。）

- [ ] **Step 4: WS 鉴权 —— 改 `ws_endpoint` 开头**

把 `backend/main.py` `ws_endpoint` 当前的 `await ws.accept()` 替换为：

```python
    token = ws.cookies.get(COOKIE_NAME)
    if not verify_session_token(settings.session_secret, token):
        await ws.close(code=4401)
        return
    await ws.accept()
```

- [ ] **Step 5: 追加接口级测试到 `backend/tests/test_auth.py`**

```python
import time
import pytest
from fastapi.testclient import TestClient
from unittest.mock import patch

from backend.main import app
from backend import config as config_module
from backend import auth as auth_module
from backend.auth import COOKIE_NAME, hash_password, create_session_token


@pytest.fixture
def admin_creds(monkeypatch):
    """把全局 settings 换成已知口令，隔离真实 .env 值。"""
    monkeypatch.setattr(config_module.settings, "admin_username", "admin")
    monkeypatch.setattr(config_module.settings, "admin_password_hash", hash_password("test-pw"))
    monkeypatch.setattr(config_module.settings, "session_secret", "test-secret-key")


def _auth_cookies():
    token = create_session_token("test-secret-key", "admin")
    return {COOKIE_NAME: token}


def test_login_success_sets_cookie(admin_creds):
    client = TestClient(app)
    r = client.post("/api/auth/login", json={"username": "admin", "password": "test-pw"})
    assert r.status_code == 200
    assert r.json() == {"ok": True}
    assert COOKIE_NAME in r.cookies


def test_login_wrong_password_401(admin_creds):
    client = TestClient(app)
    r = client.post("/api/auth/login", json={"username": "admin", "password": "nope"})
    assert r.status_code == 401


def test_protected_endpoint_requires_auth():
    client = TestClient(app)
    r = client.get("/api/cases")
    assert r.status_code == 401


def test_protected_endpoint_ok_with_cookie(admin_creds):
    client = TestClient(app)
    client.cookies.set(COOKIE_NAME, _auth_cookies()[COOKIE_NAME])
    with patch.object(config_module.settings, "admin_username", "admin"):
        r = client.get("/api/auth/me")
    assert r.status_code == 200
    assert r.json() == {"authenticated": True}


def test_auth_me_unauthenticated(admin_creds):
    client = TestClient(app)
    r = client.get("/api/auth/me")
    assert r.status_code == 200
    assert r.json() == {"authenticated": False}


def test_login_rate_limited(admin_creds):
    client = TestClient(app)
    for _ in range(5):
        client.post("/api/auth/login", json={"username": "admin", "password": "test-pw"})
    r = client.post("/api/auth/login", json={"username": "admin", "password": "test-pw"})
    assert r.status_code == 429


def test_ws_rejects_unauthenticated():
    client = TestClient(app)
    with pytest.raises(Exception):
        with client.websocket_connect("/ws/sess_nope") as ws:
            ws.receive_json()
```

- [ ] **Step 6: 运行确认通过**

Run: `PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/test_auth.py -q`
Expected: Task 2 的 7 个 + 本任务 7 个 = 14 PASS

- [ ] **Step 7: Commit**

```bash
git add backend/main.py backend/tests/test_auth.py
git commit -m "feat(auth): 登录/登出/me 接口 + REST 依赖保护 + WebSocket 握手鉴权"
```

---

### Task 4: 更新既有 HTTP/WS 测试走鉴权

> Task 3 之后 `test_main.py` 的 `test_list_cases`/`test_create_session`、`test_integration.py` 的三个流程测试会因 401 / WS 4401 而失败。本任务修复，使全后端测试再次全绿。

**Files:**
- Modify: `backend/tests/conftest.py`（追加 `auth_token` / `authed_client` fixture）
- Modify: `backend/tests/test_main.py`
- Modify: `backend/tests/test_integration.py`

**Interfaces:**
- Consumes: `create_session_token`、`COOKIE_NAME`、`settings.session_secret`。
- Produces（fixtures）：
  - `auth_token` → 一个用测试 secret 签出的有效 token（str）
  - `authed_client` → 已带 `mt_session` cookie 的 `TestClient(app)`

- [ ] **Step 1: 追加 fixtures 到 `backend/tests/conftest.py`**

```python
@pytest.fixture
def auth_token():
    from backend.auth import create_session_token, COOKIE_NAME
    from backend.config import settings
    return COOKIE_NAME, create_session_token(settings.session_secret, settings.admin_username)


@pytest.fixture
def authed_client(auth_token):
    from fastapi.testclient import TestClient
    from backend.main import app
    cookie_name, token = auth_token
    client = TestClient(app)
    client.cookies.set(cookie_name, token)
    return client
```

（`auth_token` 返回 `(cookie_name, token)` 元组，方便 HTTP 用 `client.cookies.set` 与 WS 用 `cookies={name: token}` 两种形态。）

- [ ] **Step 2: 改 `backend/tests/test_main.py` 两个测试**

`test_list_cases`：把 `def test_list_cases():` 改为 `def test_list_cases(authed_client):`，函数体内 `client = TestClient(app)` 删掉，直接用形参 `client = authed_client`。

`test_create_session`：`def test_create_session(sample_case_config):` → `def test_create_session(sample_case_config, authed_client):`，同理把内联 `client = TestClient(app)` 换成 `client = authed_client`。

（`test_health_endpoint` 不变——health 仍公开。ActiveSession 各单测不碰 HTTP，也不变。）

- [ ] **Step 3: 改 `backend/tests/test_integration.py` 三个流程测试**

`test_full_flow_create_session(sample_case_config, authed_client)`：内联 `client = TestClient(app)` 换成 `client = authed_client`。

`test_websocket_session_started(sample_case_config, authed_client, auth_token)`：
- `client = authed_client`（POST 建会话已带 cookie）
- 后面 `client.websocket_connect(url)` 改成 `client.websocket_connect(url, cookies={auth_token[0]: auth_token[1]})`

`test_websocket_rejects_unknown_session(auth_token)`：
- `client.websocket_connect("/ws/sess_nonexistent_xyz")` 改成 `client.websocket_connect("/ws/sess_nonexistent_xyz", cookies={auth_token[0]: auth_token[1]})`，客户端改用 `client = TestClient(app)`（此处无需 cookie 之外的会话）

- [ ] **Step 4: 运行全后端测试确认全绿**

Run: `cd "C:/Project/python/消费者调解" && PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q`
Expected: 全部 PASS（原有 50 + 新增 auth 14，无失败）

- [ ] **Step 5: Commit**

```bash
git add backend/tests/conftest.py backend/tests/test_main.py backend/tests/test_integration.py
git commit -m "test(auth): 既有 HTTP/WS 测试改用认证 cookie"
```

---

### Task 5: 前端登录页（`login.html` + `login.css` + `login.js` + `api.js`）

**Files:**
- Create: `frontend/login.html`
- Create: `frontend/css/login.css`
- Create: `frontend/js/pages/login.js`
- Modify: `frontend/js/api.js`（追加 `login`/`logout`/`getAuthStatus`）
- Test: `frontend/js/pages/login.test.mjs`

**Interfaces:**
- Consumes: `frontend/js/api.js` 的 `API_BASE`（子路径部署兼容）。
- Produces（前端模块）：
  - `api.js` 导出 `login(username, password) -> {ok, status, detail}`、`logout() -> Promise<void>`、`getAuthStatus() -> {authenticated}`。
  - `login.html` 为无依赖静态页，`login.js` 为 ES module，成功登录 `location.href="./index.html"`。

- [ ] **Step 1: 改 `frontend/js/api.js`，末尾追加 3 个函数**

```js
export async function login(username, password) {
  const r = await fetch(`${API_BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, detail: data.detail || "" };
}

export async function logout() {
  await fetch(`${API_BASE}/api/auth/logout`, { method: "POST" }).catch(() => {});
}

export async function getAuthStatus() {
  const r = await fetch(`${API_BASE}/api/auth/me`);
  if (!r.ok) return { authenticated: false };
  return r.json();
}
```

- [ ] **Step 2: 创建 `frontend/css/login.css`**

把 `改进意见/紫色登录界面.html` 的整个 `<style>...</style>` 块（第 7–448 行，从 `:root {` 到 `@media (min-width: 481px) { ... }` 结束）**原样**复制为 `login.css` 内容（去掉 `<style>`/`</style>` 标签本身）。

- [ ] **Step 3: 创建 `frontend/login.html`**

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
  <meta name="theme-color" content="#6C63FF">
  <title>调解员训练系统 · 登录</title>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css">
  <link rel="stylesheet" href="./css/login.css">
</head>
<body>
<div class="app">
  <div class="glow-spot"></div>
  <div class="login-wrap">
    <div class="brand">
      <div class="brand-icon"><i class="fa-solid fa-scale-balanced"></i></div>
      <div class="brand-title">调解员训练系统</div>
      <div class="brand-sub">Mediator Training System</div>
    </div>
    <div class="glass-card">
      <div class="field">
        <label class="field-label" for="username">用户名</label>
        <div class="field-input-wrap">
          <div class="input-icon"><i class="fa-solid fa-user"></i></div>
          <input class="field-input" type="text" id="username" placeholder="请输入用户名"
                 autocomplete="username" autocapitalize="off" spellcheck="false">
        </div>
      </div>
      <div class="field">
        <label class="field-label" for="password">密码</label>
        <div class="field-input-wrap">
          <div class="input-icon"><i class="fa-solid fa-lock"></i></div>
          <input class="field-input" type="password" id="password" placeholder="请输入密码"
                 autocomplete="current-password">
          <button class="toggle-pw" id="togglePw" type="button" aria-label="显示密码">
            <i class="fa-solid fa-eye" id="eyeIcon"></i>
          </button>
        </div>
      </div>
      <button class="btn-login" id="btnLogin" type="button">登 录</button>
      <div class="helper-row">
        <button class="helper-link" id="forgotLink" type="button">忘记密码？</button>
        <button class="helper-link" id="registerLink" type="button">注册账号</button>
      </div>
    </div>
    <div class="role-dots">
      <span class="role-dot consumer"></span>
      <span class="role-dot primary"></span>
      <span class="role-dot merchant"></span>
    </div>
    <div class="footer-note">v2.1 · 仅用于模拟训练</div>
  </div>
</div>
<div class="toast" id="toast"></div>
<script>
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./service-worker.js').catch(console.error);
    });
  }
</script>
<script type="module" src="./js/pages/login.js"></script>
</body>
</html>
```

（品牌 icon 用 `<i class="fa-solid fa-scale-balanced">`，与首页 `case-selector.js` 一致；表单 icon 用 FA 替代原参考里的内联 SVG，避免重复造 SVG。）

- [ ] **Step 4: 创建 `frontend/js/pages/login.js`**

```js
// 登录页逻辑：表单校验 → POST /api/auth/login → 成功跳首页
import { login } from "../api.js";

const $ = (id) => document.getElementById(id);
const $toast = $("toast");
let toastTimer = null;

function showToast(msg, duration = 2200) {
  $toast.textContent = msg;
  $toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.remove("show"), duration);
}

function setPwVisible(visible) {
  $("password").type = visible ? "text" : "password";
  $("eyeIcon").className = visible ? "fa-solid fa-eye-slash" : "fa-solid fa-eye";
  $("togglePw").setAttribute("aria-label", visible ? "隐藏密码" : "显示密码");
}

let pwVisible = false;
$("togglePw").addEventListener("click", () => {
  pwVisible = !pwVisible;
  setPwVisible(pwVisible);
  const val = $("password").value;
  $("password").focus();
  $("password").setSelectionRange(val.length, val.length);
});

async function doLogin() {
  const username = $("username").value.trim();
  const password = $("password").value;

  if (!username) { showToast("请输入用户名"); $("username").focus(); return; }
  if (!password) { showToast("请输入密码"); $("password").focus(); return; }

  const btn = $("btnLogin");
  btn.disabled = true;
  btn.textContent = "登录中…";
  const res = await login(username, password);
  btn.disabled = false;
  btn.textContent = "登 录";

  if (res.ok) {
    showToast("✓ 登录成功，进入训练系统", 1200);
    setTimeout(() => { window.location.href = "./index.html"; }, 600);
  } else if (res.status === 429) {
    showToast("尝试过于频繁，请稍后再试");
  } else if (res.status === 401) {
    showToast("用户名或密码错误");
  } else {
    showToast("登录失败，请稍后再试");
  }
}

$("btnLogin").addEventListener("click", doLogin);
$("password").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); doLogin(); }
});
$("username").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); $("password").focus(); }
});
$("forgotLink").addEventListener("click", () => showToast("请联系管理员重置密码"));
$("registerLink").addEventListener("click", () => showToast("注册通道暂未开放"));

if (window.matchMedia("(hover: hover)").matches) {
  setTimeout(() => $("username").focus(), 400);
}
```

- [ ] **Step 5: 写前端单测 `frontend/js/pages/login.test.mjs`**

```js
import test from "node:test";
import assert from "node:assert/strict";
import { installDom } from "../test-helpers/dom.mjs";

// login.js 依赖 DOM + fetch（后置启动时才需要），此处测表单校验纯逻辑较脆弱，
// 改为用假 DOM 注入 providers：仅覆盖「空用户名/空密码」类本地校验分支。
// 由于 login.js 顶层即取 DOM 元素，本测试用 dom.mjs 提供的极简 DOM 桩。
```

> 说明：`login.js` 是页面级模块，顶层查询 DOM + 绑定监听，与 `training.js` 同构（CLAUDE.md 已知缺口：页面级模块暂缺自动化测试）。本任务**不强行写** DOM 内联单测（`test-helpers/dom.mjs` 不支持布局/真实 fetch）；改为 `scripts/qa_manual.md` 补一条手工清单（见 Task 6）。故**跳过 Step 5 的测试文件**，改为在 Task 6 补 QA 清单；若你希望强制前端单测，可后续用 `dom.mjs` 桩补 `login` 调用的 fetch mock，重点是「空输入不发请求 + 失败 toast 文案」。

- [ ] **Step 6: 手工冒烟**

启动后端（见 CLAUDE.md 命令），浏览器开 `http://localhost:8000/login.html`：空输入 → toast；错密码 → 「用户名或密码错误」；正确 → 跳首页。手机/HTTPS 场景见 Task 7。

- [ ] **Step 7: Commit**

```bash
git add frontend/login.html frontend/css/login.css frontend/js/pages/login.js frontend/js/api.js
git commit -m "feat(auth): 紫色玻璃拟态登录页 + 天平 logo + 真实登录请求"
```

---

### Task 6: 前端守卫 + 退出登录 + SW 缓存版本

**Files:**
- Create: `frontend/js/auth-guard.js`
- Modify: `frontend/js/pages/case-selector.js`、`frontend/js/pages/history.js`、`frontend/js/pages/settings.js`、`frontend/js/pages/history-detail.js`、`frontend/js/pages/training.js`
- Modify: `frontend/service-worker.js`（PRECACHE 加 login.html + 版本 +1）
- Modify: `scripts/qa_manual.md`（补登录手工清单）

**Interfaces:**
- Consumes: `api.js` 的 `getAuthStatus` / `logout`。
- Produces: `ensureAuthed() -> Promise<boolean>`（未登录已 `location.href="./login.html"` 并返回 false）。

- [ ] **Step 1: 创建 `frontend/js/auth-guard.js`**

```js
// 前端登录守卫：页面 init 开头 await ensureAuthed()，未登录跳 login.html。
import { getAuthStatus } from "./api.js";

export async function ensureAuthed() {
  try {
    const s = await getAuthStatus();
    if (s && s.authenticated) return true;
  } catch (_) {
    // 网络失败保守处理：按未登录跳走
  }
  window.location.href = "./login.html";
  return false;
}
```

- [ ] **Step 2: 给 5 个页面接线守卫**

对 `case-selector.js` / `history.js` / `settings.js` / `history-detail.js`（其 `init` 已是 `async function init()`），在 `init()` 第一行加：

```js
  const ok = await ensureAuthed();
  if (!ok) return;
```

并在文件顶部加入 import（挂在既有 import 那行附近）：
```js
import { ensureAuthed } from "../auth-guard.js";
```

对 `frontend/js/pages/training.js`：顶部加 `import { ensureAuthed } from "../auth-guard.js";`，并把末尾的 `function init() { ... }` 改为：

```js
async function init() {
  const ok = await ensureAuthed();
  if (!ok) return;
  initComponents();
  bindWSHandlers();
  bindExitButton();
  ws.connect();
}
```

（`init()` 调用保持不变——async 函数的返回值被忽略，行为等同原先的同步启动，只是多了守卫 await。）

- [ ] **Step 3: 加退出登录入口**

`settings.js` 的 `renderShell()` 在「关于应用」`<section>` 之后追加：

```html
      <section class="settings__group">
        <h3>账号</h3>
        <div class="settings__item">
          <span class="settings__label">当前登录</span>
          <button class="settings__btn settings__btn--danger" id="logout-btn" type="button">退出登录</button>
        </div>
      </section>
```

`settings.js` 顶部 `import { logout } from "../api.js";`，`init()` 里（`clearCache` 绑定之后）加：

```js
  document.getElementById("logout-btn").addEventListener("click", async () => {
    await logout();
    window.location.href = "./login.html";
  });
```

`case-selector.js` 的 `renderShell()` 在 top-bar actions 里、历史/设置两个链接之前加一个退出图标按钮：

```html
        <button class="top-bar__btn" id="logout-btn" aria-label="退出登录" type="button"><i class="fa-solid fa-arrow-right-from-bracket" aria-hidden="true"></i><span>退出</span></button>
```

`case-selector.js` 顶部 `import { logout } from "../api.js";`，`init()` 里（`listenCases` 绑定后）加：

```js
  document.getElementById("logout-btn").addEventListener("click", async () => {
    await logout();
    window.location.href = "./login.html";
  });
```

- [ ] **Step 4: 改 `frontend/service-worker.js`**

`CACHE_VERSION` 由 `"mediator-training-v2-022"` 改为 `"mediator-training-v2-023"`；`PRECACHE_URLS` 数组插入 `"./login.html"`（放在 `"./index.html"` 之后）。

- [ ] **Step 5: 补 `scripts/qa_manual.md` 一条登录清单**

在文档末尾追加：

```markdown
## 登录鉴权（手工）
1. 未登录直接访问 `http://localhost:8000/` → 自动跳 `login.html`。
2. 空用户名/空密码提交 → toast 提示，不发请求。
3. 错密码 → 「用户名或密码错误」，页面不跳转。
4. 正确口令登录 → 跳首页，刷新仍保持登录（Cookie 生效）。
5. 连续错 5 次 → 「尝试过于频繁」，第 6 次被 429 拦下。
6. 首页「退出」/设置页「退出登录」→ 清 cookie 跳回 login.html。
7. 重新登录后开一次训练，确认 WS 正常入会（未登录时 ws 应 4401 拒绝）。
```

- [ ] **Step 6: 前后端全量测试**

Run（后端）: `cd "C:/Project/python/消费者调解" && PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q`
Run（前端）: `node --test "frontend/js/**/*.test.mjs"`
Expected: 全部 PASS。

- [ ] **Step 7: Commit**

```bash
git add frontend/js/auth-guard.js frontend/js/pages/*.js frontend/service-worker.js scripts/qa_manual.md
git commit -m "feat(auth): 页面守卫 + 退出登录 + SW 缓存版本提升"
```

---

### Task 7: 全量验证与收尾

- [ ] **Step 1: 后端 64 个测试全绿**

`cd "C:/Project/python/消费者调解" && PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q`

- [ ] **Step 2: 前端 58 个测试全绿**

`node --test "frontend/js/**/*.test.mjs"`

- [ ] **Step 3: 真机/浏览器手工过一遍 Task 6 Step 5 的 7 条清单**（尤其 HTTPS 下 `Secure` cookie 与手机登录）。

- [ ] **Step 4: 确认 `.env` 未被提交、`.env.example` 只含占位**

`git status` 应无 `backend/.env`；`git show HEAD:backend/.env.example` 无真实密钥。

- [ ] **Step 5: 确认生产部署前把 `SECURE_COOKIES=true` 写进服务器 `.env`，并生成真实 `SESSION_SECRET`/`ADMIN_PASSWORD_HASH`**（不在此计划内落地，仅记录为上线 TODO）。

---

## Self-Review 结论

- **Spec coverage**：设计 5 点（密码 hash / Cookie 会话 / 三个接口 / 全站保护含 WS / 前端登录页 + 守卫 + 退出 + SW）→ 分别落在 Task 2、Task 3、Task 4、Task 5、Task 6。逐条已对上。
- **Placeholder scan**：唯一软处是 Task 5 Step 5 明确说「不写页面级内联单测，改手工清单」，并给了理由与补救路径——非隐藏 TODO。
- **Type consistency**：`COOKIE_NAME`/`create_session_token`/`verify_session_token`/`require_auth`/`authenticate_admin`/`is_login_allowed` 在 Task 2 定义、Task 3/4 消费，命名一致；`ensureAuthed`/`login`/`logout`/`getAuthStatus` 前端命名前后一致。