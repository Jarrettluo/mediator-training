// 注册页逻辑：表单校验 → POST /api/auth/register → 成功自动登录跳转 index.html
import { register } from "../api.js?v=v0.0.6-20261226";
import { APP_VERSION } from "../version.js?v=v0.0.6-20261226";
import { brandMark, setIcon, bindIconFeedback } from "../icons.js?v=v0.0.6-20261226";

document.querySelector(".footer-note").textContent = `${APP_VERSION} · 仅用于模拟训练`;

// 品牌标志「声·光」+ 图标点击动效
document.getElementById("brandIcon").innerHTML = brandMark({ size: 32 });
bindIconFeedback();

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
  setIcon($("eyeIcon"), visible ? "eye-off" : "eye");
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
  const res = await register(phone, password, nickname);
  btn.disabled = false;
  btn.textContent = "注册并登录";

  if (res.ok) {
    showToast("✓ 注册成功，进入训练系统", 1200);
    setTimeout(() => { window.location.href = "./index.html"; }, 600);
  } else if (res.status === 409) {
    showToast("该手机号已注册，请直接登录");
  } else {
    showToast(res.detail || "注册失败，请稍后再试");
  }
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