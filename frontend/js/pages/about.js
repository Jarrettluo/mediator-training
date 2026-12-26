// 关于软件页 —— 公开页（未登录也能从登录页进来查看）。
// 内容：功能 / 原理 / 使用 / 开源地址 / 关于作者。
import { icon, brandMark } from "../icons.js?v=v0.0.16-20261226";
import { APP_VERSION } from "../version.js?v=v0.0.16-20261226";

const $app = document.getElementById("app");

const GITHUB_URL = "https://github.com/Jarrettluo/trainning";
const AUTHOR_URL = "https://vibecoding.nav4agents.com/about/";

function bulletList(items) {
  return `<ul class="about-list">${items.map((t) => `<li>${t}</li>`).join("")}</ul>`;
}

function linkRow({ href, iconName, title, sub, external = true }) {
  const ext = external
    ? `<span class="about-link__arrow" aria-hidden="true">${icon("arrow-up-right", { size: 18 })}</span>`
    : `<span class="about-link__arrow" aria-hidden="true">${icon("chevron-right", { size: 18 })}</span>`;
  return `
    <a class="about-link" href="${href}"${external ? ' target="_blank" rel="noopener noreferrer"' : ""}>
      <span class="about-link__icon" aria-hidden="true">${icon(iconName, { size: 20 })}</span>
      <span class="about-link__text">
        <span class="about-link__title">${title}</span>
        <span class="about-link__sub">${sub}</span>
      </span>
      ${ext}
    </a>`;
}

function render() {
  return `
    <div class="top-bar">
      <div class="top-bar__title">
        <a class="about-back" id="about-back" href="./login.html" aria-label="返回">${icon("arrow-left", { size: 20 })}</a>
        <span>关于软件</span>
      </div>
    </div>
    <main class="about">
      <section class="about-hero">
        <div class="about-hero__mark" aria-hidden="true">${brandMark({ size: 30 })}</div>
        <h1 class="about-hero__name">调解员训练系统</h1>
        <p class="about-hero__tagline">与 AI 扮演的消费者、经营者实时语音对话，练习消费纠纷调解。</p>
        <div class="about-hero__ver">${APP_VERSION}</div>
      </section>

      <section class="about-card">
        <h2 class="about-card__title">${icon("sparkles", { size: 18 })}<span>功能</span></h2>
        ${bulletList([
          "实时语音角色扮演：与 AI 扮演的「消费者」「经营者」轮流对话，模拟真实调解现场",
          "分角色对话：顶部标签切换「正在和谁说话」，各自独立上下文，未读角标提示新回复",
          "AI 训练评分：训练结束自动打分，四维度（立场把握 / 让步推进 / 沟通与中立 / 结案推进）＋ 评审意见与调整建议",
          "案例库：内置消费纠纷剧本；管理员可粘贴案情原文，由 AI 解析成结构化案例入库",
          "训练记录：自动保存每场训练的对话与评分，可回看、可清空",
          "管理中心：管理员可改角色、禁用、重置密码，查看任意用户的训练记录",
        ])}
      </section>

      <section class="about-card">
        <h2 class="about-card__title">${icon("lightbulb", { size: 18 })}<span>原理</span></h2>
        ${bulletList([
          "语音链路：浏览器采集 16kHz 单声道 PCM，经 WebSocket 实时上传；阿里云 Qwen-Audio Realtime 流式返回 24kHz 语音并立即播放。AI 说话时自动暂停上传（半双工），避免回声与抢话",
          "双 AI 角色：每个角色有独立的 system_prompt（立场 → 让步阶梯 → 硬底线 → 约束），切换标签即切换上下文，两个 NPC 互不串台",
          "AI 评分：训练结束后，把完整对话记录 + 剧本背景交给大模型，按 100 分制逐维度打分并给出文字意见",
          "案例解析：自由格式的案情文本 → 大模型抽取标题、摘要、难度、标签与双方角色 → 预览编辑确认后入库",
          "架构：前端纯静态 PWA（无构建步骤）+ FastAPI 后端 + SQLite，身份只认签名 Cookie 里的 uid",
        ])}
      </section>

      <section class="about-card">
        <h2 class="about-card__title">${icon("book-open", { size: 18 })}<span>使用协议</span></h2>
        <p class="about-term__lead">使用流程：登录 → 选案例 → 授权麦克风 → 直接说话 → 结束评分 → 历史回看。</p>
        ${bulletList([
          "用途：本系统仅用于消费纠纷调解技能的模拟训练。AI 扮演的「消费者」「经营者」及其发言、AI 评分与建议均由大模型生成，不代表真实当事人、任何机构或主管部门的立场，不构成法律意见或调解结论。",
          "责任归属：训练中的提问、回答与决策由使用者自行负责；因使用本系统产生或与之相关的任何争议、损失，由使用者自行承担，开发者与运维方不承担由此产生的责任。",
          "禁止事项：不得利用本系统从事违法活动或传播违法信息；请勿录入真实姓名、身份证号、手机号、住址等个人隐私或涉密信息（对话内容会发往第三方模型服务处理）。",
          "记录与评分：训练记录、对话与 AI 评分保存在部署方数据库中，仅用于回看与复盘；评分只作训练参考，不代表任何正式评价。",
          "管理员责任：导入剧本前应确认来源合法、内容不侵权；剧本仅作训练素材，其观点不代表平台立场。",
          "服务按「现状」提供：可能因网络、设备或第三方模型服务而中断、延迟或出现偏差，不保证随时可用。",
          "使用本系统即视为已阅读并同意以上条款。",
        ])}
      </section>

      <section class="about-card">
        <h2 class="about-card__title">${icon("code", { size: 18 })}<span>开源</span></h2>
        ${linkRow({
          href: GITHUB_URL,
          iconName: "workflow",
          title: "GitHub · Jarrettluo/trainning",
          sub: "项目源码（私有仓库，需授权访问）",
        })}
      </section>

      <section class="about-card">
        <h2 class="about-card__title">${icon("user", { size: 18 })}<span>关于作者</span></h2>
        ${linkRow({
          href: AUTHOR_URL,
          iconName: "user",
          title: "罗佳瑞",
          sub: "工程做深，产品做轻 · 点击访问作者主页",
        })}
      </section>
    </main>`;
}

$app.innerHTML = render();

document.getElementById("about-back").addEventListener("click", (e) => {
  e.preventDefault();
  if (window.history.length > 1) window.history.back();
  else window.location.href = "./login.html";
});
