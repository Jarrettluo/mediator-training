// 登录页逻辑：表单校验 → POST /api/auth/login → 成功跳首页
import { login } from "../api.js?v=v0.0.6-20261226";
import { APP_VERSION } from "../version.js?v=v0.0.6-20261226";
import { brandMark, setIcon, bindIconFeedback } from "../icons.js?v=v0.0.6-20261226";

// 版本页脚(单一来源 version.js,避免与设置页漂移)
document.querySelector(".footer-note").textContent = `${APP_VERSION} · 仅用于模拟训练`;

// 品牌标志「声·光」+ 图标点击动效
document.getElementById("brandIcon").innerHTML = brandMark({ size: 32 });
bindIconFeedback();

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

// 不做数字过滤：普通用户输 11 位手机号，管理员输账号名（如 admin）。
// 粘贴的带分隔符手机号（如 138-0013-8000）先归一再去校验。

async function doLogin() {
  let account = $("phone").value.trim();
  if (/^[\d\s-]+$/.test(account)) account = account.replace(/[\s-]/g, ""); // 纯数字输入：剔掉空格/连字符
  const password = $("password").value;

  if (!account) { showToast("请输入手机号或管理员账号"); $("phone").focus(); return; }
  // 纯数字须为 11 位手机号；含字母的视为管理员账号名，直接提交（由后端校验）
  if (/^\d+$/.test(account) && !/^1\d{10}$/.test(account)) { showToast("请输入正确的 11 位手机号"); $("phone").focus(); return; }
  if (!password) { showToast("请输入密码"); $("password").focus(); return; }

  const btn = $("btnLogin");
  btn.disabled = true;
  btn.textContent = "登录中…";
  const res = await login(account, password);
  btn.disabled = false;
  btn.textContent = "登录";

  if (res.ok) {
    showToast("✓ 登录成功，进入训练系统", 1200);
    setTimeout(() => { window.location.href = "./index.html"; }, 600);
  } else if (res.status === 429) {
    showToast("尝试过于频繁，请稍后再试");
  } else if (res.status === 401) {
    showToast("账号或密码错误");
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