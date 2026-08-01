# 调解员训练应用 v2

基于阿里云 Qwen-Audio Realtime 的多人语音角色扮演调解训练系统。

## 功能

- 移动端 PWA,支持"添加到主屏幕"
- 通话形式交互:点击头像切换"与谁通话"
- 3 个 AI NPC 实时语音对话(消费者、经营者、评委)
- 评委静默文字提示,辅助训练
- 训练记录自动保存,可回看对话文字

## 技术栈

- 后端: Python 3.10+ / FastAPI / SQLite (直接 sqlite3,无 ORM)
- 实时语音: 阿里云 Qwen-Audio Realtime (qwen-audio-3.0-realtime-flash)
- 前端: 纯 HTML/CSS/JS (无构建步骤) / PWA
- 测试: pytest + pytest-asyncio (54 个测试)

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
```

期望: 54 passed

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

**Q: NPC 没回应?**
A: 检查后端 `.env` 中 `DASHSCOPE_API_KEY` 是否正确。

**Q: 切换 NPC 时有卡顿?**
A: 后端等待旧 NPC `response.done` 后切换,最多 3 秒。

**Q: Python 3.10 提示 `additional_headers` 错误?**
A: 这是 `websockets` 库在 asyncio 旧版的兼容问题。建议升级到 Python 3.11+ 或使用 `websockets>=12` + 正确的事件循环策略。

## 范围外 (MVP)

- 多剧本支持(目前只 1 个)
- AI 训练评分报告
- 视频输入
- 多语言
