// 训练主屏逻辑
import { TrainingWS } from "../ws.js";
import { AudioManager, pcmBytesToBase64 } from "../audio.js";
import { AvatarButton } from "../components/avatar-button.js";
import { PTTButton } from "../components/ptt-button.js";
import { TranscriptPanel } from "../components/transcript-panel.js";
import { EvaluatorHintBar } from "../components/evaluator-hint.js";

const $app = document.getElementById("app");
const params = new URLSearchParams(window.location.search);
const sessionId = params.get("session_id");

if (!sessionId) {
  $app.innerHTML = '<div class="loading">缺少 session_id</div>';
  throw new Error("missing session_id");
}

const ws = new TrainingWS(sessionId);
const audio = new AudioManager();
let currentCase = null;
let npcs = [];
const avatarButtons = new Map();
let activeNpc = null;

function showToast(msg) {
  const $toast = document.createElement("div");
  $toast.className = "toast";
  $toast.textContent = msg;
  document.body.appendChild($toast);
  setTimeout(() => $toast.remove(), 2000);
}

function renderShell() {
  return `
    <div class="training-app">
      <div class="top-bar">
        <div class="top-bar__title training-topbar__case">
          <i class="fa-solid fa-scale-balanced" aria-hidden="true"></i>
          <span id="case-title">加载中...</span>
        </div>
        <div class="top-bar__actions">
          <a class="top-bar__btn" href="./history.html" aria-label="训练历史"><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i><span>历史</span></a>
          <a class="top-bar__btn top-bar__btn--danger" id="end-btn" href="#" aria-label="结束训练"><i class="fa-solid fa-phone-slash" aria-hidden="true"></i><span>结束</span></a>
        </div>
      </div>
      <div class="evaluator-hint" id="evaluator-hint-host">
        <div class="evaluator-hint__content">评委正在观察本轮调解</div>
      </div>
      <main class="training-main">
        <div class="training-overline"><span class="live-dot" aria-hidden="true"></span><span>Realtime session</span></div>
        <div class="training-status" id="training-status">正在连接训练角色</div>
        <div class="avatar-row" id="avatar-row"></div>
        <div class="transcript-panel" id="transcript-host"></div>
      </main>
      <div class="mic-area">
        <div id="ptt-host"></div>
      </div>
    </div>
  `;
}

function initComponents() {
  $app.innerHTML = renderShell();

  const transcript = new TranscriptPanel();
  document.getElementById("transcript-host").replaceWith(transcript.element);
  const hintBar = new EvaluatorHintBar();
  document.getElementById("evaluator-hint-host").replaceWith(hintBar.element);

  const ptt = new PTTButton({
    onStart: () => audio.startRecording().then(() => {
      audio.onAudioChunk = (pcm) => {
        const b64 = pcmBytesToBase64(pcm);
        ws.send({ type: "audio_chunk", data: b64 });
      };
    }).catch(err => {
      showPermissionOverlay(err.message);
      ptt.stop();
    }),
    onStop: () => {
      audio.stopRecording();
      // 手动模式:通知服务端提交音频并触发响应,否则 NPC 永远不会开始生成
      ws.send({ type: "ptt_release" });
    },
  });
  document.getElementById("ptt-host").replaceWith(ptt.element);

  return { transcript, hintBar, ptt };
}

function showPermissionOverlay(msg) {
  const $overlay = document.createElement("div");
  $overlay.className = "permission-overlay";
  $overlay.innerHTML = `
    <div class="permission-overlay__content">
      <h3>需要麦克风权限</h3>
      <p style="margin: 12px 0;">${escapeHtml(msg)}</p>
      <p style="font-size: 13px;">请在浏览器设置中允许麦克风权限后刷新页面。</p>
    </div>
  `;
  document.body.appendChild($overlay);
}

function renderAvatars() {
  const $row = document.getElementById("avatar-row");
  $row.innerHTML = "";
  avatarButtons.clear();
  for (const npc of npcs) {
    const btn = new AvatarButton(npc, (npcId) => {
      ws.send({ type: "activate_npc", npc: npcId });
    });
    avatarButtons.set(npc.npc_id, btn);
    $row.appendChild(btn.element);
  }
}

function setActiveNpc(npcId) {
  activeNpc = npcId;
  avatarButtons.forEach((btn, id) => btn.setActive(id === npcId));
  const $status = document.getElementById("training-status");
  const npc = npcs.find(n => n.npc_id === npcId);
  if (npc) {
    const $name = document.createElement("span");
    $name.className = "training-status__name";
    $name.textContent = npc.name;
    $status.replaceChildren(document.createTextNode("正在与 "), $name, document.createTextNode(" 通话"));
    showToast(`正在切换至${npc.display_name || npc.name}`);
  }
}

function bindWSHandlers({ transcript, hintBar }) {
  ws.on("session_started", (msg) => {
    currentCase = msg.case;
    document.getElementById("case-title").textContent = currentCase.title;
    npcs = msg.npcs;
    renderAvatars();
    if (npcs.length > 0) {
      setActiveNpc(npcs[0].npc_id);
      ws.send({ type: "activate_npc", npc: npcs[0].npc_id });
    }
  });

  ws.on("npc_activated", (msg) => {
    // 解除静音(旧 NPC 的音频已被 npc_stop_audio + setMuted(true) 阶段静音)
    audio.setMuted(false);
    setActiveNpc(msg.npc);
  });
  // 服务端切换 NPC 时,先发这个 → 静音 + 停止所有正在播放的 source,
  // 等 npc_activated 到达再解除静音。这样能彻底杜绝旧 NPC 的尾巴音频。
  ws.on("npc_stop_audio", () => audio.setMuted(true));
  ws.on("transcript", (msg) => transcript.add(msg.role, msg.text, msg.round));
  ws.on("audio_chunk", (msg) => audio.playAudio(msg.data));
  ws.on("evaluator_hint", (msg) => hintBar.add(msg));
  ws.on("session_ended", () => {
    window.location.href = "./index.html";
  });
  ws.on("error", (msg) => showToast("连接异常：" + msg.message));
}

function bindEndButton() {
  document.getElementById("end-btn").addEventListener("click", (e) => {
    e.preventDefault();
    if (confirm("确定要结束本次训练并返回首页吗？")) {
      ws.send({ type: "end_session" });
    }
  });
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function init() {
  const components = initComponents();
  bindWSHandlers(components);
  bindEndButton();
  ws.connect();
}

init();
