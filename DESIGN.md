# DESIGN.md —— 调解员训练系统 视觉规范

版本 v0.0.6 · 2026-12-26 · 与 `frontend/css/theme.css` 的 token 一一对应。
改设计先改这份文档，再改 token，不要在页面里写死色值/字号。

---

## 1. 品牌

- **标志**：「声·光 / Voice & Spark」——三根圆头声纹柱（对话）+ 右上角一颗四芒光点（AI）。
  三根柱高度 66/116/92 形成节奏，光点缺席的那四分之一把"第四根柱"化成光。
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

**字重 4 档**：400 正文 · 500 强调 · 600 标签/按钮 · 700 标题。**不用 800**（微信下会糊）。

**字号 7 档（全部 px）**：

| token | 值 | 用途 |
|---|---|---|
| `--text-2xl` | 30px | 品牌名 / 登录页主标题（700，字距 -0.02em）|
| `--text-xl` | 24px | 页面大标题（首页 hero，clamp(24px, 6.6vw, 30px)）|
| `--text-lg` | 19px | 卡片标题 / 弹窗标题（700）|
| `--text-md` | 15px | **正文基准**：段落、输入框、对话气泡、顶栏标题 |
| `--text-sm` | 13px | 次要正文 / 说明 / 按钮小字 |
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

**不再用 Font Awesome**（图标字体没法逐图标做动效，且 CDN 在国内慢）。
改用 **Lucide（ISC）内联 SVG**：`frontend/js/icons.js` 里 30 枚图标 path，
`icon(name, { size, cls, label })` 产出：

```html
<svg class="icon icon--settings" viewBox="0 0 24 24" fill="none"
     stroke="currentColor" stroke-width="1.75" stroke-linecap="round">…</svg>
```

- 尺寸 **1em**（跟随所在文字大小），需要固定尺寸时传 `size`（px）。
- 颜色 `currentColor`，永远跟文字走。
- `stroke-width: 1.75`（比 Lucide 默认 2 更轻，中文正文里不抢）。
- 顶栏标题图标自动套「34px 柔底方块」（`css/icons.css` 里 `.top-bar__title > .icon`）。
- 动态换图标用 `setIcon(el, name)`（保持元素与动效绑定），如密码可见切换。
- 品牌标志用 `brandMark({ size, tone: "color" | "mono" })`，不是 UI 图标、无点击动效。

### 点击反馈（`css/icons.css` + `js/icons.js`）

1. **按下即缩**：`.icon:active` / `button:active .icon` / `a:active .icon` → `scale(0.86)`，120ms。
2. **松手播一次专属动作**：`pointerdown` 时给图标加 `.is-pop`，`animationend` 移除；
   每个图标有自己的动作：

| 图标 | 动作 | 语义 |
|---|---|---|
| settings | `icon-spin` 转 180° | 打开设置 |
| history / clock / key | `icon-turn` 倒带 -165° 再回 | 回溯 |
| trash-2 / ban / triangle-alert | `icon-shake` ±9° | 不可 / 删除 |
| house / users / users-round | `icon-bounce` 上跳 0.14em | 回到 / 人群 |
| eye / eye-off | `icon-blink` scaleY 0.35 | 眨眼 |
| search | `icon-nudge` 平移 0.1em 微转 | 找 |
| medal | `icon-swing` ±14° | 奖章晃 |
| arrow-* / chevron-right | `icon-slide-*` 位移 0.16–0.18em | 方向 |
| 其余 | `icon-pop` 0.86 → 1.14 → 1 | 通用回弹 |

3. 键盘触发（`click` 且 `detail === 0`）同样播。
4. `prefers-reduced-motion: reduce` 下动画/过渡/变换全部 `none`。

## 6. 组件约定

- **顶栏**：`min-height 68px`，`rgba(246,251,255,.72)` + `backdrop-filter: blur(24px) saturate(180%)`，
  下边框 `--border-subtle`（不再用白色半透明边）。
- **卡片**：白底 + 1px `--border-subtle` + `--shadow-sm`；hover 边框变 `rgba(34,95,255,.32)`，
  上移 1–2px；active 回位。
- **主按钮**：`#225FFF` 填充，白字，50px 高，`--shadow-glow`；按下 `#1953F4` + 下移 1px。
- **输入框**：`--gray-2` 填充、无边框、圆角 10px；聚焦变白底 + 蓝色 1px 边 + `0 0 0 3px rgba(34,95,255,.14)` 环。
- **徽章**：柔底 + `-ink` 字色，`--radius-full`，12px/600。
- **头像 6 组渐变**：蓝 → 青 → 绿 → 琥珀 → 中蓝 → 灰蓝，**无紫无粉**。
- **首页 hero**：`linear-gradient(135deg, #1953F4, #3D7AFF)`，白字 + `#E4EEFF` 眉标 / `#EFF5FF` 说明。

## 7. 落地清单（本次改动）

- `css/theme.css`：色阶 + 语义 + 字号/行高/字重/字距 token + `@font-face`。
- `css/icons.css`：图标基类、顶栏色块、各图标 keyframes、reduced-motion 关停。
- `js/icons.js`：30 枚路径 + `icon()` / `setIcon()` / `bindIconFeedback()` / `brandMark()`。
- 9 个页面：去掉 Font Awesome + Google Fonts 的 `<link>`，加 `css/icons.css`，统一 `v0.0.6-20261226`。
- `css/login.css`：纸墨风 → 电光蓝（白底 + 蓝主按钮 + 填充式输入框 + 品牌标志）。
- `css/*.css`：所有硬编码旧色值（`#2563eb` / `#6d28d9` / `#dc2626` / `rgba(15,23,42,…)`）换 token。
- `assets/icons/`：新 favicon（ico / svg / 16 / 32 / 48）、`icon-180/192/512`、`maskable-512`。
- `manifest.json`：`theme_color #225FFF`、`background_color #F6FBFF`、补 maskable 图标。
- `service-worker.js`：缓存 `v2-041`，预缓存新增 `icons.css` / `icons.js` / 两个 woff2。
