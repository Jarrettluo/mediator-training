# 多用户与权限改造 —— 设计方案

日期：2026-09-30
状态：头脑风暴已定稿，前端 demo 已完成；后端待实现（下周继续）

## 一、目标

在调解员训练应用上增加多用户能力：

- 管理员（超级账号）可指定用户角色、禁用/启用用户，**不可删除**
- 每个用户：`uid`、昵称（选填）、头像（首字自动）、手机号、密码
- 管理员可查看所有用户的最后登录时间、操作历史案例

## 二、已定决策（2026-09-30 确认）

| 议题 | 决定 |
| --- | --- |
| 角色体系 | 两级：管理员 `admin` + 调解员 `mediator` |
| 登录账号 | 手机号（唯一，直接登录）；`uid` 系统内部生成，用户无感知 |
| 注册方式 | 开放自助注册，注册即生效（默认 `mediator`） |
| 头像 | 首字自动头像：昵称首字 / 手机号尾号 + 手机号哈希派生颜色；不落库、不上传 |
| 删除 | 无删除功能，仅改角色 / 禁用启用 |
| 密码 | 至少 6 位；无短信验证码（本项目无短信通道，手机号仅做唯一性校验） |
| 管理员历史 | 管理入口统一含「案例历史管理」页，按用户筛选 + 排序，复用训练历史同一套样式 |

## 三、数据模型

新增 `users` 表：

- `uid` TEXT UNIQUE —— 短公开 ID，系统生成（如 `u_<hex>`）
- `phone` TEXT UNIQUE NOT NULL —— 登录账号
- `password_hash` TEXT NOT NULL —— 复用现有 PBKDF2（`auth.hash_password`）
- `nickname` TEXT —— 选填
- `role` TEXT NOT NULL DEFAULT 'mediator' —— `admin` | `mediator`
- `status` TEXT NOT NULL DEFAULT 'active' —— `active` | `disabled`
- `created_at` / `last_login_at` TIMESTAMP

`sessions` 表已有 `username` 列（训练人），建会话时记录登录用户的 uid（或昵称），无需新表。

## 四、鉴权改造

- Cookie 载荷从 `{username}` 改为 `{uid}`；`verify_session_token` 返回 uid
- `require_auth`：查库校验 `status='active'`，返回 `{uid, nickname, role}`
- `require_admin`：角色非 `admin` 返回 403
- **铁律：身份只认 session cookie，绝不认 URL 的 `?uid=` 参数**
- 两层防护：
  1. 前端守卫（体验层）：进 admin/user-detail 页先调 `/api/auth/me` 拿角色，非管理员跳走
  2. 后端强制（安全层）：`/api/users*` 挂 `require_admin`，普通用户 403 —— 页面数据全来自受保护接口，未授权打开也只是空壳
- 登录时写 `last_login_at`；禁用用户的登录被拒

## 五、API 端点

- `POST /api/auth/register` `{phone, password, nickname?}` → 建号（mediator）+ 自动登录
- `POST /api/auth/login` `{phone, password}` → 校验 + 写 `last_login_at` + 设 cookie（禁用拦截）
- `GET /api/auth/me` → `{authenticated, uid, nickname, role}`
- （admin）`GET /api/users?search=&role=&status=` → 列表 + 每人案例数 + 最后登录
- （admin）`GET /api/users/{uid}` → 详情 + 该用户案例历史
- （admin）`PATCH /api/users/{uid}` `{role|status}` → 改角色/禁用；禁止改自己

## 六、迁移

- 启动时把 `.env` 的 `admin_username` / `admin_password_hash` 播种为 `users` 表一行 `role='admin'`，老登录无缝衔接
- 老库补列：`sessions.username` 已存在（`db._migrate`）

## 七、页面清单

| 页面 | 状态 |
| --- | --- |
| `login.html` | 改：用户名 → 手机号 + 密码 |
| `register.html` | 新增（demo 已做） |
| `admin.html` | 新增：管理中心，用户管理 + 案例历史两标签（demo 已做） |
| `user-detail.html` | 新增：用户详情（改角色/禁用 + 该用户案例历史）；由「底部弹层」改为独立页（demo 已做） |
| `index/session/history/settings` | 不变 |

- 管理入口：首页/设置顶栏加「管理」按钮，仅 `admin` 显示
- 注册入口：登录页「注册账号」链接（现为「暂未开放」占位）

## 八、已完成 demo（本次）

- `frontend/register.html` + `css/register.css` + `js/pages/register.js` —— 注册页（手机号+昵称选填+密码，复用 login 玻璃样式）
- `frontend/admin.html` + `css/admin.css` + `js/pages/admin.js` —— 管理中心（统计/搜索/筛选/用户卡片；案例历史按用户筛选 + **排序**）
- `frontend/user-detail.html` + `css/user-detail.css` + `js/pages/user-detail.js` —— 用户详情（资料卡 + 改角色/禁用 + 案例历史）
- `frontend/js/demo-data.js` —— 共享 `DEMO_USERS`/`DEMO_HISTORY` + 头像/打码/历史卡片渲染，管理页与详情页复用
- `backend/main.py` —— 新增 `/register.html` `/admin.html` `/user-detail.html` 三条静态路由

案例历史排序（`admin.js`）：`时间降序`（默认）/ `时间升序` / `分数降序`；未评分（`score=null`）按最末处理。

demo 全部为**静态假数据**，代码中标注 `// 演示 · 待接后端`。

## 九、待办（下周继续）

1. 后端 `users` 表 + 迁移 + 管理员 seed
2. 鉴权改造：`require_auth({uid, nickname, role})` + `require_admin`
3. 注册/登录/me 端点 + admin 三类用户端点
4. 前端把 `demo-data.js` 假数据换成 `/api/users`、`/api/history` 调用
5. `requireAdmin()` 守卫 + 管理入口按角色显隐
6. 案例历史排序落到后端 `ORDER BY`（分数降序 → `ORDER BY r.score DESC`）
7. `sessions` 训练人改记 uid

## 十、遗留注意

- demo 阶段页面无鉴权，任何人可打开（含 `user-detail.html`）—— 由第九条第 2/4/5 项解决
- 前端改角色/禁用为内存态，刷新丢失；后端落库后自然持久
- `?uid=` 仅作页面寻址，鉴权以 cookie 为准