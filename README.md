# 调解员训练应用 v2

基于阿里云 Qwen-Audio Realtime 的多人语音角色扮演调解训练系统。

## 功能

- 移动端 PWA,支持"添加到主屏幕"
- 分标签对话:点标签切换"正在对谁说话",气泡按对话对象分栏,未读有角标
- 2 个 AI NPC 实时语音对话(消费者、经营者)
- 自动对讲机:全程无需按任何按钮,NPC 说话时自动暂停麦克风上传
- 训练记录自动保存,可回看对话文字

## 技术栈

- 后端: Python 3.10+ / FastAPI / SQLite (直接 sqlite3,无 ORM)
- 实时语音: 阿里云 Qwen-Audio Realtime (qwen-audio-3.0-realtime-flash)
- 前端: 纯 HTML/CSS/JS (无构建步骤) / PWA
- 测试: 后端 pytest + pytest-asyncio (56 个) / 前端 node 原生 runner (54 个)

## 项目结构

```
消费者调解/
├── backend/                  # Python FastAPI 后端 (12 个模块 + 12 个测试文件)
├── frontend/                 # 纯静态 PWA 前端 (5 个页面 + 4 个组件 + 音频/WS)
├── scripts/case_art_closure/ # 剧本 JSON
├── docs/superpowers/         # 设计文档 + 实施计划
└── data/                     # SQLite 文件目录
```

## 快速开始

### 1. 配置环境

```bash
# 进入项目目录
cd "C:/Project/python/消费者调解"

# 创建虚拟环境
python -m venv .venv
.venv\Scripts\activate    # Windows
# source .venv/bin/activate  # macOS/Linux

# 安装依赖
cd backend
pip install -r requirements.txt

# 配置 API Key
cp .env.example .env
# 编辑 .env,填入 DASHSCOPE_API_KEY
```

### 2. 启动服务

```bash
# 从 backend 目录启动(以 .env 所在目录为 cwd)
cd backend
uvicorn main:app --host 0.0.0.0 --port 8000
```

**或者从项目根启动:**

```bash
cd "C:/Project/python/消费者调解"
PYTHONPATH=. .venv/Scripts/python.exe -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
```

前端在同一服务,访问 `http://localhost:8000/`

### 3. 浏览器访问

- 案例选择: `http://localhost:8000/`
- 训练主屏: 选择案例后自动跳转
- 历史: `http://localhost:8000/history.html`
- 设置: `http://localhost:8000/settings.html`

## 移动端 PWA 安装

1. 在手机浏览器访问后端 URL
2. iOS Safari: 分享 → 添加到主屏幕
3. Android Chrome: 菜单 → 添加到主屏幕

## 开发

### 运行测试

```bash
cd "C:/Project/python/消费者调解"
PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -v
node --test "frontend/js/**/*.test.mjs"
```

期望: 后端 56 passed,前端 54 passed

> 前端测试**不能传目录**（`node --test frontend/js/components` 在本机 Node 24 上会把
> 目录当成 CJS 入口解析，报 `Cannot find module`），必须用 glob 或显式文件路径。

### 添加新剧本

1. 在 `scripts/` 下创建 `<case_id>/` 目录
2. 编写 `case.json` + `npcs/*.json` + `rounds.json`
3. 重启后端

## 设计文档

- 设计: `docs/superpowers/specs/2026-08-01-mediator-training-redesign.md`
- 计划: `docs/superpowers/plans/2026-08-01-mediator-training.md`

## 部署到阿里云 ECS

参考 `scripts/deploy_aliyun.sh`(占位,MVP 阶段手动部署)。

## 常见问题

**Q: 麦克风权限被拒怎么办?**
A: 在浏览器地址栏左侧的锁图标 → 重置权限 → 刷新页面。

**Q: 训练页提示「麦克风不可用：当前页面不是安全上下文」?**
A: 你用的是 `http://` 且非 `localhost`(例如局域网 IP)。浏览器只在 HTTPS 或 localhost 下
提供麦克风接口,这是浏览器的硬性限制,不是权限问题。用 `scripts/gen_https_cert.py`
生成自签证书后以 `--ssl-keyfile/--ssl-certfile --port 8443` 起 uvicorn,或从 localhost 访问。
详见 `scripts/qa_manual.md` 的「服务器 / 远程访问」。

**Q: 改了 JS/CSS,刷新页面却还是旧界面?**
A: 若有旧副本残留,长按刷新按钮选「清空缓存并硬性重新加载」,或用无痕窗口。
后端已对静态资源统一发 `Cache-Control: no-cache`,正常情况下普通刷新即可拿到新版本。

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

## 范围外 (MVP)

- 多剧本支持(目前只 1 个)
- AI 训练评分报告
- 视频输入
- 多语言
