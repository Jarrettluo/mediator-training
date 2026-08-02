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

// 训练页需要在视口内锁死整个页面,只有 .training-main 内部滚动,
// 否则手机浏览器(尤其 iOS Safari)会因为 100vh 含 URL 栏而把
// "按住说话" 按钮挤到屏外,用户得滑动整页才能看到。
document.body.classList.add("training-active");
window.addEventListener("beforeunload", () => {
  document.body.classList.remove("training-active");
});

const ws = new TrainingWS(sessionId);
const audio = new AudioManager();
let currentCase = null;
let npcs = [];
const avatarButtons = new Map();
let activeNpc = null;
let transcript = null;  // 头像/PTT onClick 需要访问,在 initComponents() 中实例化

// --- 调试日志 ---
// 时间戳便于比对前后端事件顺序
const _t0 = Date.now();
const ts = () => `+${((Date.now() - _t0) / 1000).toFixed(2)}s`;
const debugLog = (msg) => console.log(`[FE ${ts()}] ${msg}`);
let _sendChunks = 0;     // 发送到服务端的 mic 块数
let _recvChunks = 0;     // 从服务端收到的 NPC 音频块数
let _recvNpc = null;     // 当前累计 chunks 的 NPC id(用于检测到 NPC 切换时重置计数)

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

  transcript = new TranscriptPanel();
  document.getElementById("transcript-host").replaceWith(transcript.element);
  const hintBar = new EvaluatorHintBar();
  document.getElementById("evaluator-hint-host").replaceWith(hintBar.element);

  // 主动打断 NPC 音频时,顺便清掉面板里的"正在说话…"占位行
  audio.setOnAudioCut(() => transcript.clearLastPlaceholder());

  const ptt = new PTTButton({
    onStart: () => {
      debugLog("PTT start");
      // 字幕立即冻结:主动打断时不能让"未说完"的字盖到已切掉的 NPC 行上
      if (activeNpc) transcript.interrupt(activeNpc);
      // !!!关键!!! onAudioChunk 必须在 startRecording() 之前就挂上。
      // 否则 PCM 解码完成后回调还没装上,整段录音直接被丢掉。
      audio.onAudioChunk = (pcm) => {
        _sendChunks++;
        debugLog(`audio SEND #${_sendChunks} bytes=${pcm.length}`);
        const b64 = pcmBytesToBase64(pcm);
        ws.send({ type: "audio_chunk", data: b64 });
      };
      return audio.startRecording().catch(err => {
        showPermissionOverlay(err.message);
        ptt.stop();
      });
    },
    onStop: async () => {
      debugLog(`PTT stop (awaiting decode before ptt_release)`);
      // 等 audio.stopRecording() 把 PCM 解码完并通过 onAudioChunk 发完,
      // 再发 ptt_release,否则后端会先收到 ptt_release 再收到 audio_chunk,
      // NPC 不响应(空音频提交 → 立即结束 turn)
      try {
        await audio.stopRecording();
      } catch (err) {
        console.error("[FE] stopRecording failed:", err);
      }
      debugLog(`PTT stop done (sent ${_sendChunks} chunks, sending ptt_release)`);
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
      // !!! 本地立刻切断旧 NPC 音频,不等服务端往返。
      // 否则切换瞬间旧 NPC 的尾巴还能听到 ~100ms(从 frontend → backend → frontend 一圈)。
      // 字幕也要立即冻结,不要让旧 NPC 的尾字继续往前端飞。
      if (activeNpc && activeNpc !== npcId) transcript.interrupt(activeNpc);
      audio.setMuted(true);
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
    debugLog(`npc_activated: ${msg.npc} (unmute)`);
    // 解除静音(旧 NPC 的音频已被 npc_stop_audio + setMuted(true) 阶段静音)
    audio.setMuted(false);
    setActiveNpc(msg.npc);
  });
  // 服务端切换 NPC 时,先发这个 → 静音 + 停止所有正在播放的 source,
  // 等 npc_activated 到达再解除静音。这样能彻底杜绝旧 NPC 的尾巴音频。
  ws.on("npc_stop_audio", () => {
    debugLog(`npc_stop_audio (mute+stop)`);
    audio.setMuted(true);
  });
  ws.on("transcript", (msg) => {
    debugLog(`transcript [${msg.role}]: ${msg.text.slice(0, 40)}${msg.text.length > 40 ? "..." : ""}`);
    transcript.add(msg.role, msg.text, msg.round);
  });
  ws.on("transcript_delta", (msg) => {
    // 流式转写(NPC 说话时 Aliyun 推的逐字事件)。
    // appendDelta 会把文字追加到该角色的最新一行,占位行("正在说话…")会被自动替换。
    if (msg.delta) transcript.appendDelta(msg.role, msg.delta);
  });
  ws.on("npc_response_started", (msg) => {
    // 新一轮 NPC 响应开始,字幕恢复接收
    if (msg.npc) transcript.beginStream(msg.npc);
  });
  ws.on("audio_chunk", (msg) => {
    _recvChunks++;
    // NPC 切换时重置计数,并给新 NPC 插一行"正在说话…"占位
    if (_recvNpc !== msg.npc) {
      debugLog(`audio RECV switch: ${_recvNpc || "(none)"} -> ${msg.npc}`);
      _recvNpc = msg.npc;
      _recvChunks = 1;
      // 新一轮 NPC 开口:塞占位行,等 transcript 事件到达时由 add() 替换
      transcript.addPlaceholder(msg.npc);
    }
    if (_recvChunks === 1 || _recvChunks % 10 === 1) {
      debugLog(`audio RECV #${_recvChunks} from ${msg.npc} b64len=${msg.data.length}`);
    }
    audio.playAudio(msg.data);
  });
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
