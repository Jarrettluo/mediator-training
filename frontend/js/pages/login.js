// 登录页逻辑：表单校验 → POST /api/auth/login → 成功跳首页
import { login } from "../api.js?v=v0.0.2-20260930";
import { APP_VERSION } from "../version.js?v=v0.0.2-20260930";

// 版本页脚(单一来源 version.js,避免与设置页漂移)
document.querySelector(".footer-note").textContent = `${APP_VERSION} · 仅用于模拟训练`;

const $ = (id) => document.getElementById(id);
const $toast = $("toast");
let toastTimer = null;

function showToast(msg, duration = 2200) {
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

async function doLogin() {
  const phone = $("phone").value.trim();
  const password = $("password").value;

  if (!/^1\d{10}$/.test(phone)) { showToast("请输入正确的 11 位手机号"); $("phone").focus(); return; }
  if (!password) { showToast("请输入密码"); $("password").focus(); return; }

  const btn = $("btnLogin");
  btn.disabled = true;
  btn.textContent = "登录中…";
  const res = await login(phone, password);
  btn.disabled = false;
  btn.textContent = "登 录";

  if (res.ok) {
    showToast("✓ 登录成功，进入训练系统", 1200);
    setTimeout(() => { window.location.href = "./index.html"; }, 600);
  } else if (res.status === 429) {
    showToast("尝试过于频繁，请稍后再试");
  } else if (res.status === 401) {
    showToast("手机号或密码错误");
  } else if (res.status === 403) {
    showToast("账号已被禁用，请联系管理员");
  } else {
    showToast(res.detail || "登录失败，请稍后再试");
  }
}

$("btnLogin").addEventListener("click", doLogin);
$("password").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); doLogin(); }
});
$("phone").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); $("password").focus(); }
});
$("forgotLink").addEventListener("click", () => showToast("请联系管理员重置密码"));
$("registerLink").addEventListener("click", () => { window.location.href = "./register.html"; });

if (window.matchMedia("(hover: hover)").matches) {
  setTimeout(() => $("phone").focus(), 400);
}