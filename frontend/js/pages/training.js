// 训练主屏：状态机 + WS 分流 + 半双工门控
import { TrainingWS } from "../ws.js?v=v0.0.28-20261227";
import { AudioCapture } from "../audio-capture.js?v=v0.0.28-20261227";
import { AudioPlayer } from "../audio-player.js?v=v0.0.28-20261227";
import { RoleSwitcher } from "../components/role-switcher.js?v=v0.0.28-20261227";
import { ChatBubbles } from "../components/chat-bubbles.js?v=v0.0.28-20261227";
import { MicStatusBar } from "../components/mic-status-bar.js?v=v0.0.28-20261227";
import { ExitModal } from "../components/exit-modal.js?v=v0.0.28-20261227";
import { CallView } from "../components/call-view.js?v=v0.0.28-20261227";
import { ensureAuthed } from "../auth-guard.js?v=v0.0.28-20261227";
import { ScreenLock } from "../screen-lock.js?v=v0.0.28-20261227";
import { toast } from "../ui.js?v=v0.0.28-20261227";

const $app = document.getElementById("app");
const sessionId = new URLSearchParams(window.location.search).get("session_id");

// 主界面形态：文字气泡 / 语音通话。记住上次选择，换设备/清缓存则回到文字模式。
const MODE_KEY = "mediation.training.mode";
function readMode() {
  try {
    return localStorage.getItem(MODE_KEY) === "call" ? "call" : "text";
  } catch (_) {
    return "text";
  }
}
function saveMode(mode) {
  try { localStorage.setItem(MODE_KEY, mode); } catch (_) { /* 隐私模式禁写，忽略 */ }
}

if (!sessionId) {
  $app.innerHTML = `
    <div class="session-missing">
      <p class="session-missing__text">缺少 session_id</p>
      <a class="session-missing__home" href="./index.html">回到首页</a>
    </div>`;
  throw new Error("missing session_id");
}

// 锁死整页滚动，只有 .chat__list 内部滚动（手机 100vh 会把底部状态条挤出屏）
document.body.classList.add("training-active");

const state = {
  active: null,
  unread: { consumer: 0, operator: 0 },
  // 自动路由：调解员说完一句，后端判「该谁说」并自动切人。
  // 此时标签不再“点一下就切人”，而是视觉跟随 + 点击=让这位现在回答。
  autoRoute: false,
  // 主界面形态：text = 气泡文字流（默认）；call = 语音通话形态（只看头像+听声音）。
  // 纯渲染切换，不动 WS 与音频：中途来回切不丢任何东西。
  mode: readMode(),
};

const ws = new TrainingWS(sessionId);
const capture = new AudioCapture();
const player = new AudioPlayer();
const screenLock = new ScreenLock();
let switcher = null;
let bubbles = null;
let callView = null;
let micBar = null;
let exitModal = null;
let npcs = [];

let npcSpeaking = false;   // response.created → response.done
let resumeTimer = null;    // 播放排空后延迟 500ms 恢复，避开余音
let asrText = "";          // 调解员回显区当前累积的文本
let initialized = false;   // 首次 session_started 才建 UI/播蒙层，重连跳过
let npcErrorTimer = null;  // npc_error 后延迟 end_session 的定时器引用,teardown 时清理
let disconnectTimer = null;  // ws 'error' 断线后延迟离开的定时器引用,teardown 时清理
let leaving = false;       // 已决定离开本页,防多次跳转
let tornDown = false;      // teardown 幂等
let micStats = { count: 0, sum: 0, max: 0, lastSent: 0 };  // 麦克风 rms 统计（诊断上报）
let _lastGate = null;      // updateGate 上次的判定（只用于日志去重）
let started = false;       // 麦克风已启动（「开始谈话」点过）——通话计时只在这之后走

const RESUME_DELAY_MS = 500;

// 调试探针（自动化验收用；不改变任何行为）
window.__trainingDebug = () => ({
  active: state.active,
  autoRoute: state.autoRoute,
  mode: state.mode,
  callSpeaking: callView ? callView._speaking : null,
  npcSpeaking,
  playing: player.isPlaying,
  paused: capture.isPaused,
  micPaused: micBar.element.classList.contains("mic-bar--paused"),
  screenLock: screenLock.active,
});

// --- 调试日志 ---
const _t0 = Date.now();
const ts = () => `+${((Date.now() - _t0) / 1000).toFixed(2)}s`;
const debugLog = (msg) => console.log(`[FE ${ts()}] ${msg}`);

const speakName = (npc) => npc.role_label || npc.name || npc.display_name || npc.npc_id;

// ============ 结束/断线/收尾 ============

function teardown() {
  if (tornDown) return;
  tornDown = true;
  if (npcErrorTimer) { clearTimeout(npcErrorTimer); npcErrorTimer = null; }
  if (disconnectTimer) { clearTimeout(disconnectTimer); disconnectTimer = null; }
  if (resumeTimer) { clearTimeout(resumeTimer); resumeTimer = null; }
  try { if (callView) callView.dispose(); } catch (e) { console.error("[teardown] callView.dispose:", e); }
  try { screenLock.stop(); } catch (e) { console.error("[teardown] screenLock.stop:", e); }
  try { capture.stop(); } catch (e) { console.error("[teardown] capture.stop:", e); }
  try { player.close(); } catch (e) { console.error("[teardown] player.close:", e); }
  try { ws.close(); } catch (e) { console.error("[teardown] ws.close:", e); }
}

function leaveToHome() {
  if (leaving) return;
  leaving = true;
  teardown();
  window.location.href = "./index.html";
}

function endTraining() {
  // 结束不依赖 WS 往返：能发则发 end_session（后端回 session_ended 走正常跳转），
  // 发不出去或收不到回执时直接/兜底回首页。
  if (ws.isOpen()) {
    ws.send({ type: "end_session" });
    setTimeout(leaveToHome, 2500); // 兜底：WS 半死收不到 session_ended 时强制离开
  } else {
    leaveToHome();
  }
}

// ============ 半双工门控 ============

function updateGate() {
  const shouldPause = npcSpeaking || player.isPlaying;
  // 只在状态翻转时打一行：卡在“对方正在说话”这种问题靠它定位
  if (shouldPause !== _lastGate) {
    _lastGate = shouldPause;
    debugLog(`gate ${shouldPause ? "PAUSE" : "resume"} (speaking=${npcSpeaking} playing=${player.isPlaying})`);
  }
  if (shouldPause) {
    if (resumeTimer) { clearTimeout(resumeTimer); resumeTimer = null; }
    capture.setPaused(true);
    micBar.setPaused(true);
    if (callView) callView.setMicOpen(false);
    refreshCallHint();
    return;
  }
  // 播放刚排空，再等一小段避开余音，然后自动恢复上传
  if (resumeTimer) return;
  resumeTimer = setTimeout(() => {
    resumeTimer = null;
    if (npcSpeaking || player.isPlaying) return updateGate();
    capture.setPaused(false);
    micBar.setPaused(false);
    if (callView) callView.setMicOpen(true);
    refreshCallHint();
    debugLog("mic resumed (NPC idle)");
  }, RESUME_DELAY_MS);
}

// ============ 渲染骨架 ============

function renderShell() {
  $app.innerHTML = `
    <div class="training-app">
      <div class="topbar">
        <span class="topbar__title" id="case-title">加载中…</span>
        <div class="topbar__actions">
          <div class="mode-toggle" id="mode-toggle" role="tablist" aria-label="对话形态">
            <button class="mode-toggle__btn" data-mode="text" role="tab">文字</button>
            <button class="mode-toggle__btn" data-mode="call" role="tab">语音</button>
          </div>
          <button class="topbar__exit" id="exit-btn" aria-label="结束训练">结束</button>
        </div>
      </div>
      <div id="switcher-host"></div>
      <main class="chat-area" id="chat-area">
        <div class="chat-area__head" id="chat-head">正在连接…</div>
        <div id="chat-host"></div>
      </main>
      <div id="call-host" hidden></div>
      <div id="mic-host"></div>
    </div>
  `;
}

function initComponents() {
  renderShell();

  bubbles = new ChatBubbles();
  document.getElementById("chat-host").replaceWith(bubbles.element);

  micBar = new MicStatusBar();
  document.getElementById("mic-host").replaceWith(micBar.element);

  exitModal = new ExitModal({
    onConfirm: () => endTraining(),
  });
  document.body.appendChild(exitModal.element);

  bindModeToggle();

  player.setOnAudioCut(() => bubbles.clearLastPlaceholder());
  player.onIdle = () => updateGate();

  capture.onChunk = (pcm16) => {
    ws.send({ type: "audio_chunk", data: pcmBytesToBase64(pcm16) });
  };
  capture.onDiag = (info) => {
    if (info.type !== "diag") return;
    onMicRms(info.rms);
    if (info.frames % 1000 < 100) {
      debugLog(`worklet frames=${info.frames} rms=${(info.rms ?? 0).toFixed(5)}`);
    }
  };
}

/**
 * 通话页底部那行小字：语音模式下 .mic-bar 整条隐藏了，状态得有人交代。
 * 对方在说 → 提示；我方在说 → 实时回显；都没有 → 默认引导语。
 */
function refreshCallHint() {
  if (!callView) return;
  if (npcSpeaking || player.isPlaying) { callView.setHint("对方正在说话…"); return; }
  callView.setHint(asrText ? asrText : "");
}

/** 建语音通话视图（等 session_started 拿到 npcs 之后才建）。 */
function buildCallView() {
  const names = {};
  for (const n of npcs) names[n.npc_id] = speakName(n);
  callView = new CallView({
    npcs,
    names,
    onPick: (npcId) => {
      // 和点顶部标签等价：自动路由下发 activate_npc 让这位先答
      debugLog(`call pick ${npcId}`);
      ws.send({ type: "activate_npc", npc: npcId });
    },
  });
  document.getElementById("call-host").replaceWith(callView.element);
  callView.setActive(state.active);
  callView.setMicOpen(!capture.isPaused);
}

/** 切换主界面形态：文字 ⇄ 语音。只换渲染，不动 WS/音频，随时可来回切。 */
function applyMode(mode, { persist = true } = {}) {
  const next = mode === "call" ? "call" : "text";
  state.mode = next;
  if (persist) saveMode(next);
  const app = document.querySelector(".training-app");
  if (app) app.dataset.mode = next;
  const callHost = document.getElementById("call-host");
  if (callHost) callHost.hidden = next !== "call";
  for (const btn of document.querySelectorAll(".mode-toggle__btn")) {
    const on = btn.dataset.mode === next;
    btn.classList.toggle("mode-toggle__btn--on", on);
    btn.setAttribute("aria-selected", on ? "true" : "false");
  }
  if (callView) callView.setVisible(next === "call");
  if (next === "call") {
    if (callView) {
      callView.setActive(state.active);
      callView.setSpeaking(npcSpeaking ? state.active : null);
      callView.setMicOpen(!capture.isPaused);
      refreshCallHint();
      if (started) callView.startClock();
    }
  } else if (callView) {
    callView.stopClock();
  }
  debugLog(`mode → ${next}`);
}

function bindModeToggle() {
  const toggle = document.getElementById("mode-toggle");
  if (!toggle) return;
  for (const btn of toggle.querySelectorAll(".mode-toggle__btn")) {
    btn.addEventListener("click", () => {
      if (btn.dataset.mode !== state.mode) applyMode(btn.dataset.mode);
    });
  }
  applyMode(state.mode, { persist: false });
}

function buildSwitcher() {
  switcher = new RoleSwitcher({
    npcs,
    onSwitch: (npcId) => {
      // 自动路由：点标签 = 让这位现在回答（后端的 force_npc）
      if (state.autoRoute) {
        debugLog(`force ${npcId}`);
        ws.send({ type: "activate_npc", npc: npcId });
      } else {
        activateNpc(npcId);
      }
    },
  });
  document.getElementById("switcher-host").replaceWith(switcher.element);
}

// ============ 切换 ============

/** 头部提示文案：自动模式交代「谁在说 / 该干什么」，手动模式保持原样。 */
function refreshHead() {
  const head = document.getElementById("chat-head");
  if (!head) return;
  if (!state.active) {
    head.textContent = "正在连接…";
    return;
  }
  const npc = npcs.find((n) => n.npc_id === state.active);
  const name = npc ? speakName(npc) : state.active;
  if (state.autoRoute) {
    head.textContent = npcSpeaking ? `正在听 ${name} 说` : "直接说话，系统自动分配";
    return;
  }
  head.textContent = `正在与 ${name} 对话`;
}

/** 把界面切到某个「对话对象」（纯视图切换，不发 WS）。 */
function selectNpc(npcId) {
  state.active = npcId;
  state.unread[npcId] = 0;
  // 角色色靠 .training-app[data-role] 切换（不用 :has()，省得挑浏览器版本）
  document.querySelector(".training-app").dataset.role = npcId;
  switcher.setActive(npcId);
  switcher.clearUnread(npcId);
  bubbles.setRole(npcId);

  const npc = npcs.find((n) => n.npc_id === npcId);
  micBar.setActive(npcId, npc ? speakName(npc) : "");
  if (callView) callView.setActive(npcId);
  refreshHead();
}

/** 手动模式：切到某个 NPC 并让它接话（发 activate_npc，后端会注入摘要并触发）。 */
function activateNpc(npcId) {
  if (state.active === npcId) return;
  debugLog(`activate ${npcId}`);

  selectNpc(npcId);

  // 立刻静音：旧 NPC 的尾巴不该被听到（它的整段文本稍后会作为未读出现）
  player.setMuted(true);
  npcSpeaking = false;
  updateGate();

  ws.send({ type: "activate_npc", npc: npcId });
}

/** 自动模式：跟随下一个说话人（不发 WS，后端已经决定了）。 */
function followNpc(npcId, { cutAudio = true } = {}) {
  if (!npcId || state.active === npcId) return;
  debugLog(`follow ${npcId}`);
  selectNpc(npcId);
  if (cutAudio) player.setMuted(true);
}

// ============ WS ============

function bindWSHandlers() {
  ws.on("session_started", (msg) => {
    document.getElementById("case-title").textContent = msg.case.title;
    npcs = msg.npcs;
    if (!initialized) {
      initialized = true;
      state.autoRoute = !!msg.auto_route;
      buildSwitcher();
      if (state.autoRoute) {
        // 自动路由：开场不指定对象，等调解员第一句由后端决定谁接。
        // 绝不能像手动模式那样 activateNpc(npcs[0]) —— 那会直接触发 NPC 自说自话。
        const names = {};
        for (const n of npcs) names[n.npc_id] = speakName(n);
        bubbles.setNames(names);
        bubbles.setMerged(true);
        micBar.setAutoRoute(true);
        selectNpc(npcs[0].npc_id);
        buildCallView();
        applyMode(state.mode, { persist: false });
        player.setMuted(false);
      } else {
        activateNpc(npcs[0].npc_id);
        buildCallView();
        applyMode(state.mode, { persist: false });
      }
      showStartOverlay();
    } else {
      // 重连:不重建 UI、不重放蒙层,只把后端路由恢复到当前激活 NPC
      if (state.active && !state.autoRoute) {
        ws.send({ type: "activate_npc", npc: state.active });
      }
      player.setMuted(false);
      updateGate();
    }
  });

  ws.on("npc_activated", (msg) => {
    debugLog(`npc_activated ${msg.npc}`);
    // 自动路由：后端选定人选后会先发 npc_activated，界面跟着切
    if (state.autoRoute) followNpc(msg.npc, { cutAudio: false });
    else if (msg.npc !== state.active) selectNpc(msg.npc);
    player.setMuted(false);
    updateGate();
  });

  // 路由决策（只做可见反馈：谁接、为何、耗时），不影响音频
  ws.on("route_decision", (msg) => {
    debugLog(`route ${msg.next || msg.npc || "none"} src=${msg.source || "-"} ${msg.latency_ms || 0}ms`);
  });

  ws.on("npc_stop_audio", () => {
    debugLog("npc_stop_audio → mute");
    player.setMuted(true);
  });

  ws.on("npc_response_started", (msg) => {
    if (msg.npc !== state.active) return;
    npcSpeaking = true;
    if (callView) callView.setSpeaking(msg.npc);
    refreshCallHint();
    refreshHead();
    updateGate();
  });

  ws.on("npc_response_done", (msg) => {
    if (msg.npc !== state.active) return;
    npcSpeaking = false;
    if (callView) callView.setSpeaking(null);
    refreshCallHint();
    refreshHead();
    updateGate();
  });

  ws.on("audio_chunk", (msg) => {
    if (msg.npc !== state.active) return; // 后端已过滤，这里兜底
    bubbles.addPlaceholder(msg.npc);
    player.playAudio(msg.data);
    // 语音模式：用真实音频电平驱动那个圈的声波条
    if (callView && state.mode === "call") callView.setLevel(msg.npc, pcmRmsLevel(msg.data));
    updateGate();
  });

  ws.on("transcript", (msg) => {
    // pocket = 这段对话的对象；speaker = 谁说的。
    // 必须用消息自带的 npc，不能用 state.active —— 说完立刻切标签时，
    // 这句话的转写可能在切换后才到达，用 active 会放错对象。
    const pocket = msg.npc || (msg.role === "mediator" ? state.active : msg.role);
    if (msg.role === "mediator") {
      onMessage(pocket, "mediator", msg.text, msg.round);
      asrText = "";   // 整段已落成气泡，回显区退场
      return;
    }
    onMessage(pocket, msg.role, msg.text, msg.round);
  });

  ws.on("transcript_delta", (msg) => {
    if (msg.role === "mediator") {
      // 只驱动底部回显；回显区不分标签。
      // 服务端若不下发该事件，回显退化为整段一次性出现
      // （见 docs/reference/asr-delta-verification.md）
      // 自动路由（fun-asr）下服务端给的是整段累计文本 text，会回改前文；
      // 手动模式（qwen-audio）给的是增量 delta，两者都要兼容。
      asrText = typeof msg.text === "string" ? msg.text : asrText + (msg.delta || "");
      micBar.setEcho(asrText);
      // 语音模式下麦克风回显条整条隐藏，把这句话挪到通话页那行小字上
      refreshCallHint();
      return;
    }
    // NPC 的流式字幕：只有当前标签才渲染（未读的那句听不到，也不该逐字出现）。
    // 预览不在这里更新 —— 逐字追加会把预览刷成半句话，等整段 transcript 到达时再更新。
    bubbles.appendDelta(msg.npc || msg.role, msg.delta);
  });

  ws.on("session_ended", () => {
    leaveToHome(); // 正常结束路径
  });

  ws.on("error", () => {
    // 连接中断（含 session not found / 网络断开）：终端态，引导回首页。
    toast("连接已中断，正在返回首页", { kind: "error" });
    capture.setPaused(true);
    player.setMuted(true);
    if (disconnectTimer) clearTimeout(disconnectTimer);
    disconnectTimer = setTimeout(() => {
      disconnectTimer = null;
      leaveToHome();
    }, 1200);
  });

  ws.on("npc_error", (msg) => {
    toast(`连接中断：${msg.message || "语音服务"}，训练即将结束`, { kind: "error" });
    // 立即冻结上传/播放，避免断线后继续往上游喂音频（1.2s 后收尾,定时器可被 teardown 清理）
    capture.setPaused(true);
    player.setMuted(true);
    if (npcErrorTimer) clearTimeout(npcErrorTimer);
    npcErrorTimer = setTimeout(() => {
      npcErrorTimer = null;
      endTraining();
    }, 1200);
  });
}

/** 消息落库 + 分流：正在看 → 渲染气泡；没在看 → 计未读 + 更新预览。 */
function onMessage(pocket, speaker, text, round) {
  bubbles.addMessage(pocket, speaker, text, round);

  if (speaker === "mediator") {
    // 调解员的气泡不进任何标签的预览 —— 预览展示的是"这个角色最后说了什么"。
    micBar.setEchoIdle();
    refreshCallHint();
    return;
  }

  if (pocket !== state.active) {
    state.unread[pocket] = (state.unread[pocket] || 0) + 1;
    switcher.setUnread(pocket, state.unread[pocket]);
    debugLog(`unread ${pocket} = ${state.unread[pocket]}`);
  }
  switcher.setPreview(pocket, previewText(pocket));
}

/** 预览取该对话对象最后一条已落定的消息。 */
function previewText(pocket) {
  const last = bubbles.lastMessage(pocket);
  return (last && last.text) || "";
}

/**
 * 麦克风在当前环境不可用的原因；可用时返回 null。
 *
 * 为什么要提前判断：非安全上下文（`http://` + 非 localhost，例如局域网 IP
 * 或公网 IP）下浏览器会把 `navigator.mediaDevices` **整个隐藏**，`start()`
 * 只会抛一句英文 `TypeError: Cannot read properties of undefined`，看起来
 * 像代码 bug。这是部署到服务器时最常见的一次性坑，值得直说。
 */
function micBlockedReason() {
  if (!window.isSecureContext) {
    return "当前页面不是安全上下文。浏览器只在 HTTPS 或 localhost 下提供麦克风，"
      + `而本页是 ${window.location.origin}。`;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return "当前浏览器没有提供 getUserMedia 接口。";
  }
  return null;
}

/**
 * 一次性"开始谈话"蒙层。
 *
 * 为什么必须有：AudioContext 必须在**用户手势的同步段**里创建 + resume，
 * 否则它会停在 suspended，AudioWorklet 的 process() 根本不会被调用。
 * 从首页点进来的那次点击属于上一个页面，手势上下文不会带到新页面。
 *
 * 这不是"按住说话"回来了 —— 整个对话过程仍然零操作，只是开场点一次。
 */
function showStartOverlay() {
  // 环境根本给不了麦克风时，别让用户白点一次再收到一句英文报错
  const blocked = micBlockedReason();
  if (blocked) {
    debugLog(`mic blocked: ${blocked}`);
    showPermissionOverlay(blocked, "请改用 HTTPS 访问，或通过 localhost 打开。");
    return;
  }

  const overlay = document.createElement("div");
  overlay.className = "permission-overlay";

  const content = document.createElement("div");
  content.className = "permission-overlay__content";
  const title = document.createElement("h3");
  title.textContent = "准备开始";
  const body = document.createElement("p");
  body.textContent = "点击下方按钮授权麦克风。之后直接说话即可，无需再按任何按钮。";
  const btn = document.createElement("button");
  btn.className = "start-btn";
  btn.textContent = "开始谈话";
  content.append(title, body, btn);
  overlay.appendChild(content);
  document.body.appendChild(overlay);

  btn.addEventListener("click", async () => {
    btn.disabled = true;
    btn.textContent = "正在启动…";
    // 同一段用户手势里同步唤醒「播放」AudioContext —— iOS 上后建会停在
    // suspended 导致 NPC 无声。capture.start() 也吃这段手势（见下）。
    player.ensureRunning().catch((e) => console.error("[start] ensureRunning:", e));
    try {
      // capture.start() 的第一段是同步的（建 context + resume），
      // 所以这里必须在 await 之前就进入它 —— 不能先 await 别的东西。
      await capture.start();
      started = true;
      debugLog(`capture started @${capture.sampleRate}Hz`);
      // 训练全程语音对话、用户不碰屏幕；不锁的话手机熄屏会把音频与麦克风一起停掉
      // （iOS 尤其明显）。不支持 Wake Lock 的浏览器静默降级。
      screenLock.start().then((ok) => debugLog(`screen lock ${ok ? "on" : "unsupported"}`));
      sendClientInfo();
      overlay.remove();
      if (callView && state.mode === "call") callView.startClock();
      updateGate();
    } catch (err) {
      overlay.remove();
      showPermissionOverlay(err.message);
    }
  });
}

function showPermissionOverlay(msg, hint = "请在浏览器设置中允许麦克风权限后刷新页面。") {
  const $overlay = document.createElement("div");
  $overlay.className = "permission-overlay";
  const $content = document.createElement("div");
  $content.className = "permission-overlay__content";
  const h3 = document.createElement("h3");
  h3.textContent = "麦克风不可用";
  const p1 = document.createElement("p");
  p1.textContent = msg;
  const p2 = document.createElement("p");
  p2.textContent = hint;
  $content.append(h3, p1, p2);
  $overlay.appendChild($content);
  document.body.appendChild($overlay);
}

/**
 * base64 PCM16（16bit 单声道）→ 0..1 的响度，给通话视图的声波条用。
 * 说话时 RMS 大约 0.02~0.15（归一化后），乘个增益映射到 0..1 看着才有起伏。
 */
function pcmRmsLevel(b64) {
  try {
    const bin = atob(b64);
    const n = bin.length >> 1;
    if (!n) return 0;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const lo = bin.charCodeAt(i * 2);
      const hi = bin.charCodeAt(i * 2 + 1);
      const s = (hi << 8) | lo;
      const v = (s >= 0x8000 ? s - 0x10000 : s) / 32768;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / n);
    return Math.min(1, rms * 4);
  } catch (_) {
    return 0;
  }
}

function pcmBytesToBase64(uint8Array) {
  let binary = "";
  for (let i = 0; i < uint8Array.length; i++) {
    binary += String.fromCharCode(uint8Array[i]);
  }
  return btoa(binary);
}

// ============ 诊断上报（安卓弱麦排查, 2026-10-23） ============

/**
 * 启动采集后上报一次设备与麦克风实况，供后台排查「哪款手机/什么浏览器出问题」。
 * 后端以 CLIENT_INFO 前缀落日志（grep 即可定位）。
 */
function sendClientInfo() {
  let mic = null;
  try {
    mic = capture.micInfo ? capture.micInfo() : null;
  } catch (e) {
    debugLog(`micInfo failed: ${e.message}`);
  }
  ws.send({
    type: "client_info",
    platform: detectPlatform(navigator.userAgent || ""),
    wechat: /MicroMessenger/i.test(navigator.userAgent || ""),
    ua: (navigator.userAgent || "").slice(0, 300),
    screen: `${window.screen.width}x${window.screen.height}`,
    dpr: window.devicePixelRatio || 1,
    sampleRate: capture.sampleRate,
    mic,
  });
}

function detectPlatform(ua) {
  if (/Android/i.test(ua)) return "Android";
  if (/iPhone|iPad|iPod/i.test(ua)) return "iOS";
  if (/Macintosh/i.test(ua)) return "macOS";
  if (/Windows/i.test(ua)) return "Windows";
  return "unknown";
}

/** 调解员麦克风电平统计：攒够 60s 上报一次（弱麦/异常静音排查）。 */
function onMicRms(rms) {
  const v = Number.isFinite(rms) ? rms : 0;
  if (callView && state.mode === "call") callView.setLevel("mediator", Math.min(1, v * 6));
  if (!micStats.lastSent) micStats.lastSent = Date.now();
  micStats.count += 1;
  micStats.sum += v;
  if (v > micStats.max) micStats.max = v;
  if (Date.now() - micStats.lastSent >= 60000 && micStats.count > 0) {
    ws.send({
      type: "mic_stats",
      avg: Number((micStats.sum / micStats.count).toFixed(5)),
      max: Number(micStats.max.toFixed(5)),
      samples: micStats.count,
    });
    micStats = { count: 0, sum: 0, max: 0, lastSent: Date.now() };
  }
}

function bindExitButton() {
  document.getElementById("exit-btn").addEventListener("click", () => exitModal.open());
}

async function init() {
  const ok = await ensureAuthed();
  if (!ok) return;
  initComponents();
  bindWSHandlers();
  bindExitButton();
  ws.connect();
  // 页面卸载/切后台时收尾：停麦克风、关播放与 WS，
  // 避免断网或误关标签页时 mic 持续发热 + 上游 WS 连接滞留。
  window.addEventListener("pagehide", teardown);
}

init();

// 诊断钩子（dev 排查自动路由/半双工门控用，不进任何逻辑）
window.__dbg = () => ({
  active: state.active,
  autoRoute: state.autoRoute,
  npcSpeaking,
  playing: player.isPlaying,
  paused: capture.isPaused,
  muted: player._isMuted,
  resumeTimer: !!resumeTimer,
});
