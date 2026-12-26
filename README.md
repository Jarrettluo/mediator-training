# 调解员训练系统

基于阿里云 Qwen-Audio Realtime 的消费纠纷调解技能训练应用：与 2 个 AI NPC（消费者 / 经营者）
实时语音角色扮演，训练结束后由 LLM 自动给出四维度评分与改进建议。

版本：**v0.0.15-20261226**

## 功能

- **多用户鉴权** —— 手机号注册 / 登录、角色（管理员·调解员），PBKDF2 密码散列 + 签名 Cookie 会话
- **移动端 PWA** —— 可「添加到主屏幕」，离线首屏缓存
- **分标签对话** —— 点标签切换「正在对谁说话」，气泡按对话对象分栏，未读角标 + 标签预览
- **实时语音** —— 2 个 AI NPC（消费者 / 经营者），阿里云 Qwen-Audio Realtime
- **自动对讲机** —— NPC 说话时自动暂停麦克风上传（半双工门控）
- **案例库** —— 内置剧本 + 粘贴剧情由 LLM 解析成结构化案例入库
- **AI 训练评分** —— 四维度打分 + 评审意见 + 调整建议，历史列表全高评分条
- **训练记录** —— 自动保存、可回看对话文字、一键清空历史
- **管理中心** —— 管理员从设置页进入：用户管理（改角色 / 禁用 / 重置密码）、查看任意用户训练记录

## 技术栈

- 后端：Python 3.10+ / FastAPI / SQLite（直接 sqlite3 + WAL，无 ORM）
- 实时语音：阿里云 Qwen-Audio Realtime
- AI 解析与评分：LLM（Anthropic 兼容 `/v1/messages`）
- 前端：纯 HTML/CSS/JS（ES module，无构建步骤）/ PWA
- 测试：后端 pytest 173 个 / 前端 node 原生 runner 76 个

## 项目结构

```
消费者调解/
├── backend/                  # FastAPI 后端
├── frontend/                 # 纯静态 PWA 前端
├── scripts/                  # 内置剧本 + 脚本(证书/图标/密码/部署/QA)
│   ├── case_art_closure/     # 内置剧本 ① 画室闭店
│   └── case_minor_phone/     # 内置剧本 ② 未成年人手机
└── docs/superpowers/         # 设计文档 + 实施计划
```

## 快速开始

### 1. 配置环境

```bash
cd "C:/Project/python/消费者调解"
python -m venv .venv
.venv\Scripts\activate          # Windows；macOS/Linux 用 source .venv/bin/activate
cd backend
pip install -r requirements.txt
cp .env.example .env            # 然后编辑 .env
```

`backend/.env` 关键变量：

| 变量 | 说明 |
|---|---|
| `DASHSCOPE_API_KEY` | 阿里云 DashScope Key（实时语音，必填） |
| `ALI_WS_URL` | Qwen-Audio Realtime 的 WebSocket 地址 |
| `SESSION_SECRET` | 会话 Cookie 的 HMAC 签名密钥（必填，随机长串） |
| `ADMIN_USERNAME` | 种子管理员用户名（默认 `admin`，启动时写库，兼作管理员登录手机号） |
| `ADMIN_PASSWORD_HASH` | 种子管理员密码的 PBKDF2 散列 |
| `SECURE_COOKIES` | HTTPS 部署时置 `true`，让 Cookie 带 `Secure` 标记（本地 HTTP 开发用 `false`） |
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | AI 评分 / 剧本解析用（可选，任一为空即禁用） |

生成管理员密码散列：

```bash
cd "C:/Project/python/消费者调解"
.venv/Scripts/python.exe scripts/gen_password_hash.py <明文密码>
# 将输出粘贴到 backend/.env 的 ADMIN_PASSWORD_HASH
```

### 2. 启动服务

```bash
cd "C:/Project/python/消费者调解/backend"
PYTHONPATH="C:/Project/python/消费者调解" ../.venv/Scripts/python.exe \
  -m uvicorn main:app --host 0.0.0.0 --port 8000
```

> 两个约束缺一不可：CWD 必须是 `backend/`（`.env` 与 SQLite 都相对 CWD 解析），
> PYTHONPATH 必须是项目根（模块用 `from backend.xxx import` 包式导入）。缺任何一个都会启动失败。

### 3. 浏览器访问

前端由同一 uvicorn 进程提供，访问 `http://localhost:8000/`（未登录自动跳转登录页）：
首页选案例 → 进入训练主屏；历史 `history.html`；设置 `settings.html`。

## 多用户与权限

系统是**多用户**的：自助注册的账号角色为**调解员**，另有种子**管理员**账号。

- **注册 / 登录**：`register.html` 用手机号 + 密码（≥6 位）注册，昵称选填（不填显示脱敏手机号）；
  手机号匹配 `^1\d{10}$`，重复注册返回 409。登录走 `login.html`。
- **种子管理员**：`.env` 的 `ADMIN_USERNAME`（默认 `admin`）在启动时写入 `users` 表，
  密码即 `ADMIN_PASSWORD_HASH`；管理员在登录页输入账号名 `admin` 登录（登录框同时接受
  11 位手机号与管理员账号名，不占用手机号空间）。
- **角色**：`admin` / `mediator`。三重守卫 —— 前端 `requireAdmin()`（页面跳走）、
  服务端 `_admin_page`（非 admin 直开 `admin.html` / `user-detail.html` 时 302 回首页）、
  接口 `require_admin`（非 admin 调 `/api/users*` 返回 403）。
- **管理中心**：从**设置页**进入（仅管理员可见入口）。可搜索 / 筛选用户、查看用户详情、
  **修改角色 / 禁用账号**、**重置密码**，并可点进任意用户的训练记录回看转写。
- **历史归属**：调解员只能看到自己的训练记录；管理员可见全部，并可按用户筛选。
- **身份铁律**：身份只认会话 Cookie 里的 `uid`，绝不信任 `?uid=` URL 参数（那只是页面寻址）。

## 移动端 PWA 安装

1. 手机浏览器访问后端 URL（手机端 `getUserMedia` 需要 HTTPS）
2. iOS Safari：分享 → 添加到主屏幕；Android Chrome：菜单 → 安装应用

公网/局域网部署时，用 `python scripts/gen_https_cert.py` 生成自签证书，再以
`--ssl-keyfile/--ssl-certfile --port 8443` 起 uvicorn；生产建议前置 nginx 终止 TLS。

## 开发

### 运行测试

```bash
cd "C:/Project/python/消费者调解"
PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q
node --test "frontend/js/**/*.test.mjs"
```

> 前端测试**不能传目录**（`node --test frontend/js/components` 在本机 Node 24 上会把目录当成
> CJS 入口解析而报错），必须用 glob 或显式文件路径。

### 添加新剧本

1. 在 `scripts/<case_id>/` 下建目录：`case.json` + `npcs/{consumer,operator}.json`（两个 NPC 必须齐全）
2. NPC 的 `system_prompt` 写全四段：`【立场】→【让步阶梯】→【硬底线】→【不许做的事】`，范例见 `scripts/case_art_closure/`
3. 重启后端自动 seed 入库；或直接在设置页粘贴剧情、由 LLM 解析入库

> ⚠️ `turn_detection` 必须配 `"server_vad"`。PTT 已随 v2 删除，配 `"manual"`（映射为关闭自动判停）会导致 NPC 完全不响应。

## 设计文档

- 设计：`docs/superpowers/specs/`
- 计划：`docs/superpowers/plans/`

## 部署到阿里云 ECS

参考 `scripts/deploy_aliyun.sh`。

## 常见问题

**Q: 麦克风权限被拒怎么办?**
A: 在浏览器地址栏左侧的锁图标 → 重置权限 → 刷新页面。

**Q: 训练页提示「麦克风不可用：当前页面不是安全上下文」?**
A: 你用的是 `http://` 且非 `localhost`(例如局域网 IP)。浏览器只在 HTTPS 或 localhost 下
提供麦克风接口,这是浏览器的硬性限制,不是权限问题。用 `scripts/gen_https_cert.py`
生成自签证书,以 `--ssl-keyfile/--ssl-certfile --port 8443` 起 uvicorn,或从 localhost 访问。

**Q: 改了 JS/CSS,刷新页面却还是旧界面?**
A: 后端已对静态资源统一发 `Cache-Control: no-cache`,正常情况下普通刷新即可拿到新版本。
若仍有旧副本残留,长按刷新按钮选「清空缓存并硬性重新加载」,或用无痕窗口;
安装成 PWA 的场景可在「设置 → 关于应用」里点「清除缓存」。

**Q: NPC 没回应?**
A: 依次检查:1) `.env` 中 `DASHSCOPE_API_KEY` 是否正确;2) 剧本里
`npcs/*.json` 的 `turn_detection` 是否被配成了 `"manual"`（`"manual"` 映射为
`None`，即关闭阿里云自动轮次检测，而此时 PTT 的显式提交已随 v2 改造删除 ——
两者都不存在时 NPC 完全不会响应）;3) 会话是否已闲置超过约 180 秒
（阿里云会主动断开，后端无重连）。

**Q: 切换 NPC 时有卡顿?**
A: 切换不再打断旧 NPC —— 它会把自己那句话说完，音频被静音后文本落到自己的
标签里计未读。所以切换本身应当零延迟，不会等待 `response.done`。

**Q: Python 3.10 提示 `additional_headers` 错误?**
A: 这是 `websockets` 库在 asyncio 旧版的兼容问题。建议升级到 Python 3.11+ 或使用 `websockets>=12` + 正确的事件循环策略。

## 范围外（暂未实现）

- 视频输入
- 多语言
- 会话超时自动回收 / 阿里云断线重连（会话闲置约 180s 后上游会断开，建会话后请勿搁置过久）