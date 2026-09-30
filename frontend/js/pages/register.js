// 注册页逻辑（演示版）：表单校验 → 成功 toast。
// 真实版本在此处调用 POST /api/auth/register，成功后自动登录跳转 index.html。
import { APP_VERSION } from "../version.js";

document.querySelector(".footer-note").textContent = `${APP_VERSION} · 演示版 · 注册接口待接后端`;

const $ = (id) => document.getElementById(id);
const $toast = $("toast");
let toastTimer = null;

function showToast(msg, duration = 2400) {
  $toast.textContent = msg;
  $toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.remove("show"), duration);
}

function setPwVisible(visible) {
  $("password").type = visible ? "text" : "password";
  $("eyeIcon").className = visible ? "fa-solid fa-eye-slash" : "fa-solid fa-eye";
  $("togglePw").setAttribute("aria-label", visible ? "隐藏密码" : "显示密码");
}

let pwVisible = false;
$("togglePw").addEventListener("click", () => {
  pwVisible = !pwVisible;
  setPwVisible(pwVisible);
  const val = $("password").value;
  $("password").focus();
  $("password").setSelectionRange(val.length, val.length);
});

// 手机号输入只保留数字，限 11 位
$("phone").addEventListener("input", (e) => {
  const digits = e.target.value.replace(/\D/g, "").slice(0, 11);
  if (e.target.value !== digits) e.target.value = digits;
});

async function doRegister() {
  const phone = $("phone").value.trim();
  const nickname = $("nickname").value.trim();
  const password = $("password").value;

  if (!/^1\d{10}$/.test(phone)) {
    showToast("请输入正确的 11 位手机号");
    $("phone").focus();
    return;
  }
  if (password.length < 6) {
    showToast("密码至少 6 位");
    $("password").focus();
    return;
  }

  const btn = $("btnRegister");
  btn.disabled = true;
  btn.textContent = "注册中…";
  // 演示：真实版本为 await register(phone, nickname, password) 后跳转
  await new Promise((r) => setTimeout(r, 600));
  btn.disabled = false;
  btn.textContent = "注册并登录";
  showToast(`✓ 注册成功（演示）${nickname ? "，欢迎 " + nickname : ""}`);
}

$("btnRegister").addEventListener("click", doRegister);
$("password").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); doRegister(); }
});
$("phone").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); $("nickname").focus(); }
});
$("toLogin").addEventListener("click", () => { window.location.href = "./login.html"; });

if (window.matchMedia("(hover: hover)").matches) {
  setTimeout(() => $("phone").focus(), 400);
}