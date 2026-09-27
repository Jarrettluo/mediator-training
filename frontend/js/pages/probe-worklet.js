// Task 2/3 用完即删的可行性探针。不参与生产路径。
import { AudioCapture } from "../audio-capture.js";
import { pcmBytesToBase64 } from "./probe-base64.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
$("sid").value = params.get("session_id") || "";

let ws = null;
let capture = null;
let sent = 0;

const lines = [];

function log(msg) {
  const stamp = new Date().toISOString().slice(11, 23);
  lines.push(`[${stamp}] ${msg}`);
  console.log(msg);
  $("last").textContent = lines.slice(-3).join(" | ");
}

function connectWs(sessionId) {
  return new Promise((resolve, reject) => {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    // [server-dev 补丁] 子路径部署兼容
    const base = (window.location.pathname || "/").replace(/[^/]*$/, "").replace(/\/$/, "");
    ws = new WebSocket(`${proto}//${window.location.host}${base}/ws/${sessionId}`);
    ws.onopen = () => {
      $("wsstate").textContent = "已连接";
      $("wsstate").className = "ok";
      // AudioRouter 在 active_npc 为空时直接 return，必须先激活一个
      ws.send(JSON.stringify({ type: "activate_npc", npc: "consumer" }));
      resolve();
    };
    ws.onerror = () => reject(new Error("WebSocket 连接失败"));
    ws.onclose = () => {
      $("wsstate").textContent = "已关闭";
      $("wsstate").className = "bad";
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === "session_started") {
        log(`session_started npcs=${msg.npcs.map((n) => n.npc_id).join(",")}`);
      } else if (msg.type === "npc_activated") {
        log(`npc_activated ${msg.npc}`);
      } else if (msg.type === "transcript" || msg.type === "transcript_delta") {
        log(`WS ${msg.type} role=${msg.role} npc=${msg.npc || "-"} text=${(msg.text || msg.delta || "").slice(0, 30)}`);
      } else {
        log(`WS ${msg.type}`);
      }
    };
  });
}

$("start").addEventListener("click", async () => {
  const sessionId = $("sid").value.trim();
  if (!sessionId) {
    alert("先填 session_id");
    return;
  }
  $("start").disabled = true;

  try {
    await connectWs(sessionId);
  } catch (err) {
    alert(err.message);
    $("start").disabled = false;
    return;
  }

  capture = new AudioCapture();
  capture.onDiag = (info) => {
    if (info.type === "init") {
      $("init").textContent = `已收到 (sampleRate=${info.sampleRate})`;
      $("init").className = "ok";
      log(`worklet init sampleRate=${info.sampleRate}`);
    } else {
      $("frames").textContent = String(info.frames);
      $("rms").textContent = info.rms.toFixed(5);
    }
  };
  capture.onStateChange = (s) => log(`capture state=${s}`);
  capture.onChunk = (pcm16) => {
    sent++;
    $("sent").textContent = String(sent);
    if (sent === 1 || sent % 25 === 0) {
      log(`SEND #${sent} bytes=${pcm16.length}`);
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "audio_chunk", data: pcmBytesToBase64(pcm16) }));
    }
  };

  try {
    await capture.start();
    log("capture started");
  } catch (err) {
    alert("采集启动失败：" + err.message);
    $("start").disabled = false;
  }
});
