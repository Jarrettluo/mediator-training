# DESIGN.md —— 调解员训练系统 视觉规范

版本 v0.0.7 · 2026-12-26 · 与 `frontend/css/theme.css` 的 token 一一对应。
改设计先改这份文档，再改 token，不要在页面里写死色值/字号。

---

## 1. 品牌

- **标志**：Kubai `speech`——一张侧脸 + 两道声波（开口说话 / 语音训练），
  放在 `#225FFF` 圆角方块里出白线（favicon / PWA 图标 / 登录页白盒 / 顶栏白盒都是它）。
  和 UI 图标同一套线条语言，不再是另画一个图形。
- **主题色**：电光蓝 `#225FFF`（B9）。
- **字号锁定**：全站 px，`text-size-adjust:100% !important` + `js/font-lock.js`
  （行内 `!important` / MutationObserver / 1s interval / `WeixinJSBridge.setFontSizeCallback(0)`）。
  微信里任何"字体变大"的注入都会被压回去。**禁止使用 rem/em 做字号**。

## 2. 色阶（OKLCH 计算，12 级）

蓝色阶（hue 264）与中性灰阶（hue 255，微蓝）。用法约定（类 Radix）：

| 级别 | 用途 | 蓝 | 灰 |
|---|---|---|---|
| 1–2 | 页面底色 | `#F6FBFF` `#EDF5FF` | `#F8FAFD` `#F1F4F8` |
| 3–5 | 组件柔底 / 悬停底 | `#DBECFF` `#C6E0FF` `#ADD1FF` | `#E5EAF0` `#D7DDE5` `#C5CDD7` |
| 6–8 | 边框 / 占位符 | `#8FBCFF` `#679EFF` `#3D7AFF` | `#AEB7C2` `#8B95A1` `#6C7582` |
| 9 | **主色** | `#225FFF` | `#535C67` |
| 10 | 按压 / 悬停 | `#1953F4` | `#3B434D` |
| 11 | 深色小字 | `#1646C9` | `#262C34` |
| 12 | 标题 / 主文字 | `#0D2768` | `#0F1319` |

**规则**：柔底（B3/B4、青/琥珀柔底）上的小字一律用 `-ink` 深色版本
（`--color-primary-ink #1646C9`、`--color-consumer-ink #07606C`、`--color-operator-ink #8A3E06`），
因为 `#225FFF` 压 `#DBECFF` 只有 4.21:1，不到 4.5 的小字标准。

### 语义色

| token | 值 | 用在哪 |
|---|---|---|
| `--color-primary` | `#225FFF` | 主按钮、链接、聚焦环、选中态 |
| `--color-consumer` | `#0B7A8A` | 消费者（AI 角色）|
| `--color-operator` | `#A85200` | 经营者（AI 角色）、警示 |
| `--color-evaluator` | `#1646C9` | AI 评审、重置密码等"系统动作" |
| `--color-mic` | `#B42318` | 删除、禁用、退出 |
| `--color-success` | `#0B7A46` | 服务正常 |
| `--color-spark` | `#5CD8FF` | 冰青光点，**只在深底/标志上用** |

### 评分四档

`excellent #A85200` 金 · `good #535C67` 银 · `fair #8B5A2B` 铜 · `poor #B42318` 红 · `none #5F6876`。

## 3. 字体

**字族**：`--font-sans` = Inter（自托管 `assets/fonts/*.woff2`，只覆盖拉丁）+ 系统中文
（PingFang SC / Hiragino Sans GB / Microsoft YaHei / Noto Sans CJK SC）。
不再请求 Google Fonts（国内会卡）；数字用 Inter 自带 tabular 支持：
`font-variant-numeric: tabular-nums`（评分、统计数字）。

**字重 3 档（宁轻勿重）**：**400 正文**（绝大多数文字）· **500 标签/按钮/眉标/元信息** ·
**600 标题**（仅 h1/h2/h3、卡片标题、数字）。
**不用 700，不用 800** —— 中文在微信里 700 会糊成一片，标题靠字号+字距区分而不是靠加粗。
加粗只留给「一眼要跳出来」的那几处，其余一律 400。

**字号 7 档（全部 px）**：

| token | 值 | 用途 |
|---|---|---|
| `--text-2xl` | 30px | 品牌名 / 登录页主标题（600，字距 -0.02em）|
| `--text-xl` | 24px | 页面大标题（首页 hero，clamp(24px, 6.6vw, 30px)）|
| `--text-lg` | 19px | 卡片标题 / 弹窗标题（600）|
| `--text-md` | 15px | **正文基准**：段落、输入框、对话气泡、顶栏标题 |
| `--text-sm` | 13px | 次要正文 / 说明 / 按钮小字（400 / 500）|
| `--text-xs` | 12px | 元信息、标签、徽章、时间 |
| `--text-2xs` | 11px | 全大写眉标（配 `letter-spacing: 0.14em`）|

**行高**：`--leading-tight 1.25`（标题）· `--leading-snug 1.45`（卡片）·
`--leading-normal 1.65`（正文段落）· `--leading-loose 1.8`（长文）。

**最小可读字号 11px**：任何说明文字不得小于 11px；9/10/10.5px 已全部清掉。

## 4. 间距与形状

- 间距：4pt 网格 `4 / 8 / 16 / 24 / 32`（`--space-xs … --space-xl`）。
- 圆角：`--radius-sm 10px`（输入框/按钮）· `--radius-md 14px`（卡片）·
  `--radius-lg 20px`（大卡片/弹窗）· `--radius-full`（胶囊/头像）。
- 阴影 3 档：`--shadow-sm`（卡片静置）· `--shadow-md`（卡片浮起/弹窗）·
  `--shadow-glow`（主按钮，淡蓝外发光）。
- 内容最大宽度 560px，登录页 480px。

## 5. 图标系统

**Kubai Icons（MIT）line 线稿，自托管在 `frontend/assets/kubai/`，运行时是 web component。**

- 为什么换：Font Awesome 是图标字体做不到逐图标动效；Lucide 是自己写 keyframes，动作是「通用回弹」。
  Kubai 每个图标自带两帧动作（天平摆动、信封拆开、文件夹翻开、眼睛眨、齿轮转…），
  运行时 30KB、图标按需 `import()`、**零 CDN 请求**，MIT 图标协议可商用。
- 用法（`frontend/js/icons.js`）：

```js
import { icon, setIcon, brandMark } from "../icons.js";
html = `<button>${icon("settings")}设置</button>`;
setIcon($("eyeIcon"), visible ? "eye-off" : "eye");   // 换图形
brandMark({ size: 32 });                              // 品牌标志（= speech）
```

产出 `<kubai-icon class="icon icon--settings" name="settings" icon-style="line" size="16" trigger="auto">`。

- **尺寸用 `size` 属性（px）**，不用 CSS 宽高（运行时会把 size 写成行内 width/height）。
  默认 16；顶栏标题 20（外面套 34px 柔底方块）；评分条 16；小图标 13–15。
- **颜色 `currentColor`**，跟文字走；`icon-style="line"` 线稿、笔画 2（Kubai 标准）。
- **动效**：`trigger="auto"`（默认）= 悬停/点按它所在的按钮或链接就播；`trigger="hover"` = 只在自己身上；
  `trigger="none"` = 纯装饰（品牌标志、静态图标）。移动端点按也会播 460ms。
- `prefers-reduced-motion: reduce` 由 Kubai 运行时自己关掉。
- 已收录 36 枚 line 模块（`assets/kubai/line/icons/`）：`speech scale headset mic audio-waveform
  messages-square messages history settings home users users-round user shield-user search clock list-checks
  key folder-open file-text trash chevron-right arrow-left arrow-up arrow-down ban lock-open lock eye eye-off
  medal hourglass triangle-alert minus id-badge smartphone`。
  加新图标：把 `/var/www/kubai-icons/cdn/line/icons/<name>.js` 拷进来即可（文件名即 name）。
- **品牌标志**：`brandMark()` = Kubai `speech`，配色由容器给（白底蓝线 / 蓝底白线）。
  favicon / PWA 图标由 `brand-v4/gen_appicon.py` 生成（`#225FFF` 圆角方块 + 白色 speech）。

## 6. 组件约定

- **顶栏**：`min-height 68px`，`rgba(246,251,255,.72)` + `backdrop-filter: blur(24px) saturate(180%)`，
  下边框 `--border-subtle`；标题字重 500（不是 700）。
- **首页右上角**：`.top-bar__pill` 白底全圆角胶囊（4px 内边距）里放两个 40×40 的
  `.top-bar__icon-btn`（Kubai 22px，无文字，aria-label 给无障碍）——两个图标共享一条
  胶囊外壳，不再各占一个带字按钮。其他页的 `.top-bar__btn`（图标+文字）保持不变。
- **案例列表项**：设置页「剧本列表」整张 `.case-list__item` 是可点的 `<a>`（`.case-list__chevron`
  只在右侧做提示），点进 `case-detail.html?case_id=`；列表不再放删除按钮。
- **剧本详情页**：顶栏「← + 剧本详情 + 首页」，正文白卡（标题/摘要/六项 meta/双方角色卡），
  删除是 `.cd-danger` 整宽 48px 红柔底按钮，钉在页面最底部（`margin-top:auto`），点它走
  `confirmDialog` **两次**（第一次说明删什么，第二次「不可恢复」+ 永久删除）。
- **卡片**：白底 + 1px `--border-subtle` + `--shadow-sm`；hover 边框变 `rgba(34,95,255,.32)`，
  上移 1–2px；active 回位。
- **主按钮**：`#225FFF` 填充，白字，50px 高，`--shadow-glow`；按下 `#1953F4` + 下移 1px。
- **输入框**：`--gray-2` 填充、无边框、圆角 10px；聚焦变白底 + 蓝色 1px 边 + `0 0 0 3px rgba(34,95,255,.14)` 环。
- **徽章**：柔底 + `-ink` 字色，`--radius-full`，12px/500。
- **头像 6 组渐变**：蓝 → 青 → 绿 → 琥珀 → 中蓝 → 灰蓝，**无紫无粉**。
- **首页 hero**：`linear-gradient(135deg, #1953F4, #3D7AFF)`，白字 + `#E4EEFF` 眉标 / `#EFF5FF` 说明。

## 7. 落地清单（v0.0.7）

- `css/theme.css`：色阶 + 语义 + 字号/行高/字重/字距 token + 自托管 `@font-face`。
- `css/icons.css`：`kubai-icon.icon` 对齐、顶栏 34px 柔底方块（`!important` 压行内 size）。
- `js/icons.js`：`icon()` / `setIcon()` / `brandMark()` + `BRAND_ICON`；`import "../assets/kubai/element.js"`。
- `assets/kubai/`：`element.js`（30KB 运行时）+ `line/icons/*.js` 36 枚 + 两份 LICENSE。
- 9 个页面：删 Font Awesome 与 Google Fonts 的 `<link>`，加 `css/icons.css`，统一 `v0.0.7-20261226`。
- `css/login.css`：电光蓝登录页（白底卡片 + 填充式输入框 + 蓝主按钮 + speech 标志）。
- `css/*.css`：全部字重下调（无 700/800；标题 600、标签 500、正文 400）。
- `assets/icons/`：speech 应用图标 → favicon（ico/svg/16/32/48）、`icon-180/192/512`、`maskable-512`。
- `manifest.json`：`theme_color #225FFF`、`background_color #F6FBFF`、maskable 图标。
- `service-worker.js`：缓存 `v2-042`，预缓存加 `element.js` + `speech.js`。
- 生成脚本：`brand-v4/gen_appicon.py`（改图标 / 换尺寸重跑一次即可）。
