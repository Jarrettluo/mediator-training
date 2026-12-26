<div align="center">

<img src="frontend/assets/icons/icon-192.png" width="88" height="88" alt="调解员训练系统">

# 调解员训练系统

### 和 AI 扮演的当事人，把一场调解练到熟

**消费纠纷调解技能训练 · AI 实时语音角色扮演 · 四维智能评分**

[![Version](https://img.shields.io/badge/version-v0.0.22-225FFF?style=flat-square)](https://github.com/Jarrettluo/mediator-training)
[![FastAPI](https://img.shields.io/badge/FastAPI-Python%203.10%2B-009688?style=flat-square&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![PWA](https://img.shields.io/badge/PWA-可安装到手机-225FFF?style=flat-square)](#-手机安装)
[![Tests](https://img.shields.io/badge/tests-175%20backend%20%2B%2077%20frontend-0B7A46?style=flat-square)](#-开发)

<br>

<img src="docs/screenshots/home.jpg" width="250" alt="首页">
<img src="docs/screenshots/session.jpg" width="250" alt="实时语音调解训练">
<img src="docs/screenshots/review.jpg" width="250" alt="AI 评审">

</div>

---

## 这是什么

**调解员训练系统**是一个面向消费纠纷调解的 AI 陪练。

打开手机，选一个真实感十足的纠纷剧本 —— 预付卡退费、未成年人买手机、培训机构闭店…… AI 会同时扮演**消费者**和**经营者**两个人，用语音跟你（调解员）**实时对话**，双方各有立场、各有让步阶梯、各有硬底线。你调成什么样，练完系统会按四个维度打分，并给出针对这一场对话的评审意见与改进建议。

不用约人，不用背台词，不用怕说错。想要多少个回合就练多少个回合 —— 而且每次对手都不一样。

> 一场 15 分钟的真实对话，比读十本调解手册都管用。

---

## ✨ 核心能力（AI 全流程）

| 能力 | 说明 |
|---|---|
| 🎙 **AI 实时语音角色扮演** | 两个 AI 当事人同时在线，各说各话。基于 **阿里云 Qwen-Audio Realtime**，语音边生成边播放，延迟低到可以直接对话 |
| 🗣 **真·对话，不是录音** | 麦克风流式上传（16kHz PCM / WebSocket），AI 秒级响应；AI 说话时自动静音上传（半双工门控），不抢话、不回声 |
| 🧠 **双 AI 独立人格** | 每个 NPC 一套独立 system_prompt：**立场 → 让步阶梯 → 硬底线 → 约束**。切换标签就切换对话对象，两边上下文互不串台，不会「串词」 |
| 📝 **AI 智能解析剧本** | 把一段自由格式的案情原文粘贴进来，大模型自动抽取：标题、摘要、难度、标签、双方角色、初始诉求、硬底线 → 审核确认后入库，无需手写 JSON |
| 📊 **AI 四维评分** | 训练结束自动生成评审：**立场把握 / 让步推进 / 沟通与中立 / 结案推进** 四个维度各 0-100 分 + 逐项点评 + 整体评审意见 + 具体改进建议，引用你对话里的原话 |
| 💬 **对话回放** | 历史详情按「跟谁说的」分线回放聊天气泡：NPC 靠左（带头像和身份）、调解员靠右（蓝气泡），支持按角色筛选、一键复制全文 |
| 🗂 **案例库** | 内置消费纠纷剧本 + 管理员上传（AI 解析）；整卡可点进详情，删改有二次确认 |
| 👥 **多用户 + 管理中心** | 手机号注册 / 登录，管理员 / 调解员两种角色；管理中心可改角色、禁用账号、重置密码、查看任意用户的训练记录 |
| 📱 **移动端 PWA** | 可「添加到主屏幕」，像 App 一样打开；离线首屏缓存；微信内置浏览器下锁定字号不崩版式 |
| 📜 **训练历史** | 每场训练自动落库（对话文字 + 评分），历史列表右侧直接给评分条，点进去看评审与对话回放 |

---

## 🎬 使用流程

```
登录  →  选案例  →  授权麦克风  →  直接说话  →  结束  →  AI 评审
  ↑                                                      ↓
  └────────────────────  历史记录 · 对话回放  ←────────────┘
```

1. **登录** —— 手机号 + 密码；没有账号就点「注册账号」（默认角色：调解员）
2. **选案例** —— 首页点一张案例卡片（当前内置 2 个消费纠纷剧本，管理员可随时导入新的）
3. **授权麦克风** —— 点「开始谈话」，允许浏览器使用麦克风
4. **直接说话** —— 不用按键。顶部标签点一下就切换「正在跟谁说」；AI 回复会自己落到对应的标签里，有未读角标提示
5. **结束** —— 点右上角「结束」，系统自动保存记录并生成 AI 评分（需等待几十秒）
6. **复盘** —— 「历史」里点开任意一条：四维度评分 + 评审意见 + 改进建议 + 完整对话回放

> 一个案例约 15-20 分钟；练完一条，换一个案例再来。

---

## 🏗 它是怎么工作的（AI 部分）

**① 对象：两个会「入戏」的 AI 当事人**

每个 NPC 是一个独立的 AI 角色，system_prompt 里写死了四段人设：

```
【立场】        他一开始就咬住的条件（如「全额退款，不接受分期」）
【让步阶梯】    分为 0-3 级 —— 你说到什么，他会让到哪一步
【硬底线】      再怎么施压也不会退的一条
【不许做的事】  不会自曝底牌、不会主动给方案
```

调解的关键，就是搞清楚每一级的触发条件，逐步把双方推向中间。**同一个剧本，换个切入点，对手的回答会完全不同** —— 是 AI 在真实推理，不是背答案。

**② 语音：实时、双向、互不抢话**

```
浏览器：16kHz PCM 采集 ──WebSocket──▶ 阿里云 Qwen-Audio Realtime
                                              │
浏览器：24kHz ──流式播放◀── WebSocket ──◀ 流式生成
```

- 语音边生成边播放（不是等整段说完），延迟足够直接对话
- 半双工门控：AI 说话时暂停你的麦克风上传，避免回声和抢话
- 切换 NPC 不打断旧角色的最后一句话：它说完，文本落到自己标签计未读

**③ 打分：让大模型当评委**

训练结束，把整场对话（谁说了什么、说了多少轮）+ 剧本背景（双方的立场/底线）交给大模型，让它按四维打分并写评语：

| 维度 | 看什么 |
|---|---|
| 立场把握 | 有没有准确理解消费者诉求与经营者底线 |
| 让步推进 | 有没有有效引导双方逐级让步、逼近协议 |
| 沟通与中立 | 表达清晰、有同理心、不偏袒任何一方 |
| 结案推进 | 有没有澄清事实、提出方案、促成一致 |

输出：总分 + 每维分数 + 逐项点评 + 整体评审意见 + 可操作的建议清单（会引用你对话里的原话，比如「第一句对象指向经营者，未先与消费者建立信任」）。

**④ 新剧本：一句话就能加**

管理员在设置页粘贴一段案情文字：

```
顾客在 4S 店订车付了 5000 意向金，车没提到，4S 店说意向金不退……
```

点「解析」→ 大模型自动拆成结构化案例（标题、摘要、难度、标签、双方角色、初始诉求、硬底线）→ 预览可编辑 → 确认入库 → 首页马上就能练。

---

## 🚀 快速开始

### 环境要求

- Python 3.10+（推荐 3.11+）
- 一个阿里云 **DashScope** Key（用于 Qwen-Audio Realtime 实时语音）
- 可选：一个 LLM Key（Anthropic 兼容的 `/v1/messages` 接口，用于 AI 评分与剧本解析）

### 1. 安装

```bash
git clone https://github.com/Jarrettluo/mediator-training.git
cd mediator-training

python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
cd backend
pip install -r requirements.txt
cp .env.example .env               # 然后编辑 .env（见下）
```

### 2. 配置 `backend/.env`

| 变量 | 必填 | 说明 |
|---|---|---|
| `DASHSCOPE_API_KEY` | ✅ | 阿里云 DashScope Key（实时语音） |
| `ALI_WS_URL` | ✅ | Qwen-Audio Realtime WebSocket 地址 |
| `SESSION_SECRET` | ✅ | 会话 Cookie 的 HMAC 签名密钥（随机长串） |
| `ADMIN_USERNAME` | ✅ | 种子管理员账号名（默认 `admin`） |
| `ADMIN_PASSWORD_HASH` | ✅ | 种子管理员密码的 PBKDF2 散列（生成见下） |
| `SECURE_COOKIES` | — | HTTPS 部署置 `true`（本地 HTTP 开发 `false`） |
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | — | AI 评分 / 剧本解析用；不配则该功能禁用，其余正常 |
| `VAD_SILENCE_DURATION_MS` | — | 断句静音时长，默认 1200ms（弱麦/慢语速可放宽） |
| `VAD_THRESHOLD` | — | VAD 灵敏度，默认 0.5（越低越灵敏） |

生成管理员密码散列：

```bash
cd ..                              # 回到项目根
python scripts/gen_password_hash.py 你的密码
# 把输出粘贴到 backend/.env 的 ADMIN_PASSWORD_HASH
```

### 3. 启动

```bash
# 注意两个约束（缺一不可）：
#   ① CWD 必须是 backend/     —— .env 与 SQLite 都相对 CWD 解析
#   ② PYTHONPATH 必须是项目根 —— 模块是 `from backend.xxx import` 包式导入
cd backend
PYTHONPATH=.. python -m uvicorn main:app --host 0.0.0.0 --port 8000
```

打开 <http://localhost:8000/> —— 未登录会自动跳到登录页。

### 4. 登录

用 `.env` 里 `ADMIN_USERNAME` / 你设置的密码登录；也可以点「注册账号」用手机号自助注册（角色为**调解员**）。

---

## 📱 手机安装

1. 手机浏览器访问你的部署地址（**必须 HTTPS** —— 手机端麦克风接口有硬性要求）
2. **iOS Safari**：分享 → 添加到主屏幕；**Android Chrome**：菜单 → 安装应用
3. 从桌面图标打开，就是全屏 App 的样子

> 局域网/公网自测可用 `python scripts/gen_https_cert.py` 生成自签证书，再以 `--ssl-keyfile/--ssl-certfile --port 8443` 起 uvicorn；生产建议前置 nginx 终止 TLS。

---

## 🧱 技术栈

| 层 | 选型 |
|---|---|
| 后端 | **FastAPI** + SQLite（直接 `sqlite3` + WAL，无 ORM） |
| 实时语音 | **阿里云 Qwen-Audio Realtime**（WebSocket 全双工，16k 上行 / 24k 下行） |
| AI 评分 / 解析 | **LLM**（Anthropic 兼容 `/v1/messages`），四维评分 + 逐项点评 |
| 前端 | 纯 **HTML / CSS / JS**（ES module，无构建步骤）+ **PWA** |
| 图标 | Kubai Icons（MIT，自托管，按需加载） |
| 测试 | 后端 pytest **175** 个 / 前端 node 原生 runner **77** 个 |

**为什么不用框架**：整站是一个移动端页面组，纯静态 + 原生 ES module 就够了，没有打包步骤、部署就是拷文件、首屏不到 100KB。

---

## 🗂 项目结构

```
mediator-training/
├── backend/                    # FastAPI 后端
│   ├── main.py                 #   路由：鉴权 / 会话 / WS / 案例 / 历史 / 用户
│   ├── npc_session.py          #   每个会话的 NPC 编排（双 WS、切换、门控）
│   ├── aliyun_client.py        #   Qwen-Audio Realtime 客户端
│   ├── review.py               #   AI 四维评分
│   ├── llm.py                  #   LLM 剧本解析
│   ├── case_loader.py          #   剧本读写 + 四段让步阶梯校验
│   ├── history_store.py        #   训练记录 / 对话回放
│   └── tests/                  #   175 个测试
├── frontend/                   # 纯静态 PWA 前端
│   ├── index.html              #   首页（案例列表）
│   ├── session.html            #   训练主屏（实时语音）
│   ├── history*.html           #   训练历史 + 详情（AI 评审 / 对话回放）
│   ├── settings.html           #   设置（案例库 / 状态 / 关于 / 账号）
│   ├── about.html              #   关于软件（功能 / 原理 / 使用协议）
│   ├── admin*.html             #   管理中心
│   ├── css/  js/               #   样式与逻辑（无构建）
│   └── assets/                 #   图标 / 头像 / 字体 / Kubai 图标运行库
├── scripts/                    # 内置剧本 + 工具脚本（证书 / 图标 / 密码 / 部署）
│   ├── case_art_closure/       #   内置剧本 ① 培训机构闭店退费
│   └── case_minor_phone/       #   内置剧本 ② 未成年人买手机
└── docs/                       # 设计文档 + 实施计划 + 截图
```

---

## 🧪 开发

### 跑测试

```bash
# 后端（175 个）
cd backend && PYTHONPATH=.. python -m pytest tests -q

# 前端（77 个）
node --test "frontend/js/**/*.test.mjs"
```

> 前端测试**不能传目录**（`node --test frontend/js/components` 在 Node 24 上会把目录当 CJS 入口解析而报错），必须用 glob 或显式文件路径。

### 加一个新剧本

**方式 A（推荐）**：管理员登录 → 设置页 → 粘贴案情 → 解析 → 确认入库。

**方式 B（写文件）**：

1. 在 `scripts/<case_id>/` 下建目录：`case.json` + `npcs/{consumer,operator}.json`（两个 NPC 必须齐全）
2. NPC 的 `system_prompt` 必须写全四段：`【立场】→【让步阶梯】→【硬底线】→【不许做的事】`，范例见 `scripts/case_art_closure/`
3. 重启后端自动 seed 入库

> ⚠️ `turn_detection` 必须配 `"server_vad"`。配 `"manual"` 会关闭自动判停，NPC 将完全不响应。

### 设计文档

- 设计：`docs/superpowers/specs/`
- 计划：`docs/superpowers/plans/`
- 视觉规范：`DESIGN.md`

---

## ❓ 常见问题

**Q: 麦克风权限被拒怎么办？**
浏览器地址栏左侧的锁图标 → 重置权限 → 刷新页面。

**Q: 提示「麦克风不可用：当前页面不是安全上下文」？**
你用的是 `http://` 且非 `localhost`（比如局域网 IP）。浏览器只在 HTTPS 或 localhost 下提供麦克风接口 —— 这是浏览器硬性限制，不是权限问题。

**Q: 改了 JS/CSS，刷新还是旧界面？**
后端对静态资源统一发 `Cache-Control: no-cache`，普通刷新一般就能拿到新版本。若仍有旧副本：长按刷新 →「清空缓存并硬性重新加载」；PWA 场景可在「设置 → 关于应用」点「清除缓存」。

**Q: NPC 没回应？**
按顺序查：① `.env` 里 `DASHSCOPE_API_KEY` 是否正确；② 剧本 `npcs/*.json` 的 `turn_detection` 是否被写成了 `"manual"`；③ 会话是否已闲置超过约 180 秒（阿里云会主动断开）。

**Q: 切换 NPC 有卡顿吗？**
没有。切换不打断旧 NPC —— 它会把自己的话说完，文本落到自己的标签里计未读。

**Q: Python 3.10 报 `additional_headers` 错误？**
`websockets` 库在旧事件循环下的兼容问题，升级到 Python 3.11+ 或 `websockets>=12`。

---

## 🧭 范围外（暂未实现）

- 视频输入 / 多语言
- 会话超时自动回收、阿里云断线重连
- 站内对话式复盘（目前是评分卡 + 对话回放）

---

<div align="center">

**调解这门手艺，靠的是练。现在，随时可以开练。**

[关于软件](./frontend/js/pages/about.js) · [作者主页](https://vibecoding.nav4agents.com/about/)

仅用于模拟训练，不构成法律建议。

</div>
