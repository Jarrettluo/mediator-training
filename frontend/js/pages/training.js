// 训练主屏逻辑 - 方案 A
import { TrainingWS } from "../ws.js";
import { AudioManager, pcmBytesToBase64 } from "../audio.js";
import { AvatarButton } from "../components/avatar-button.js";
import { PTTButton } from "../components/ptt-button.js";
import { TranscriptPanel } from "../components/transcript-panel.js";
import { EvaluatorHintBar } from "../components/evaluator-hint.js";

const $app = document.getElementById("app");

// 从 URL 拿 session_id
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
  const $t = document.createElement("div");
  $t.className = "toast";
  $t.textContent = msg;
  document.body.appendChild($t);
  setTimeout(() => $t.remove(), 2000);
}

function renderShell() {
  return `
    <div class="top-bar">
      <div class="top-bar__title">📋 <span id="case-title">加载中...</span></div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" id="end-btn" href="#">结束</a>
        <a class="top-bar__btn" href="./history.html">历史</a>
      </div>
    </div>
    <div class="evaluator-hint" id="evaluator-hint-host">
      <div class="evaluator-hint__content">等待评委提示...</div>
    </div>
    <div class="training-main">
      <div class="training-status" id="training-status">点击下方头像开始</div>
      <div class="avatar-row" id="avatar-row"></div>
      <div class="transcript-panel" id="transcript-host"></div>
    </div>
    <div class="mic-area">
      <div id="ptt-host"></div>
    </div>
  `;
}

function initComponents() {
  $app.innerHTML = renderShell();

  // 创建组件实例
  const transcript = new TranscriptPanel();
  document.getElementById("transcript-host").replaceWith(transcript.element);
  const hintBar = new EvaluatorHintBar();
  document.getElementById("evaluator-hint-host").replaceWith(hintBar.element);

  // PTT 按钮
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
    onStop: () => audio.stopRecording(),
  });
  document.getElementById("ptt-host").replaceWith(ptt.element);

  return { transcript, hintBar, ptt };
}

function showPermissionOverlay(msg) {
  const $o = document.createElement("div");
  $o.className = "permission-overlay";
  $o.innerHTML = `
    <div class="permission-overlay__content">
      <h3>需要麦克风权限</h3>
      <p style="margin: 12px 0; color: var(--text-secondary);">${msg}</p>
      <p style="font-size: 13px; color: var(--text-secondary);">请在浏览器设置中允许麦克风权限后刷新页面。</p>
    </div>
  `;
  document.body.appendChild($o);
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
    $status.innerHTML = `正在与 <span class="training-status__name">${npc.name}</span> 通话`;
    showToast(`正在切换至 ${npc.display_name || npc.name}...`);
  }
}

function bindWSHandlers({ transcript, hintBar, ptt }) {
  ws.on("session_started", (msg) => {
    currentCase = msg.case;
    document.getElementById("case-title").textContent = currentCase.title;
    npcs = msg.npcs;
    renderAvatars();
    // 默认激活第一个(consumer)
    if (npcs.length > 0) {
      setActiveNpc(npcs[0].npc_id);
      ws.send({ type: "activate_npc", npc: npcs[0].npc_id });
    }
  });

  ws.on("npc_activated", (msg) => {
    setActiveNpc(msg.npc);
  });

  ws.on("transcript", (msg) => {
    transcript.add(msg.role, msg.text, msg.round);
  });

  ws.on("audio_chunk", (msg) => {
    audio.playAudio(msg.data);
  });

  ws.on("evaluator_hint", (msg) => {
    hintBar.add(msg);
  });

  ws.on("session_ended", () => {
    window.location.href = "./history.html";
  });

  ws.on("error", (msg) => {
    showToast("错误: " + msg.message);
  });
}

function bindEndButton() {
  document.getElementById("end-btn").addEventListener("click", (e) => {
    e.preventDefault();
    if (confirm("确定要结束本次训练吗?")) {
      ws.send({ type: "end_session" });
    }
  });
}

async function init() {
  const components = initComponents();
  bindWSHandlers(components);
  bindEndButton();
  ws.connect();
}

init();
