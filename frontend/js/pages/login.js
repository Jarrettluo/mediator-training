// 登录页逻辑：表单校验 → POST /api/auth/login → 成功跳首页
import { login } from "../api.js?v=v0.0.10-20261226";
import { APP_VERSION } from "../version.js?v=v0.0.10-20261226";
import { brandMark, setIcon } from "../icons.js?v=v0.0.10-20261226";
import { toast, setBusy } from "../ui.js?v=v0.0.10-20261226";

// 版本页脚(单一来源 version.js,避免与设置页漂移)
document.querySelector(".footer-note").textContent = `${APP_VERSION} · 仅用于模拟训练`;

// 品牌标志（Kubai speech）
document.getElementById("brandIcon").innerHTML = brandMark({ size: 32 });

const $ = (id) => document.getElementById(id);

/* ---------- 行内校验反馈：字段标红 + 抖动 + 一句说明（比只弹 toast 更容易定位） ---------- */

function fieldError(inputId, message) {
  const input = $(inputId);
  const field = input.closest(".field");
  field.classList.add("field--error");
  let hint = field.querySelector(".field-error");
  if (!hint) {
    hint = document.createElement("div");
    hint.className = "field-error";
    field.appendChild(hint);
  }
  hint.textContent = message;
  input.focus();
}

function clearFieldError(inputId) {
  const field = $(inputId).closest(".field");
  if (!field.classList.contains("field--error")) return;
  field.classList.remove("field--error");
  const hint = field.querySelector(".field-error");
  if (hint) hint.remove();
}

// 一改就清掉错误态，不让红框一直挂着
["phone", "password"].forEach((id) => {
  $(id).addEventListener("input", () => clearFieldError(id));
});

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

let submitting = false;

async function doLogin() {
  if (submitting) return;
  let account = $("phone").value.trim();
  if (/^[\d\s-]+$/.test(account)) account = account.replace(/[\s-]/g, ""); // 纯数字输入：剔掉空格/连字符
  const password = $("password").value;

  if (!account) { fieldError("phone", "请输入手机号或管理员账号"); return; }
  // 纯数字须为 11 位手机号；含字母的视为管理员账号名，直接提交（由后端校验）
  if (/^\d+$/.test(account) && !/^1\d{10}$/.test(account)) { fieldError("phone", "手机号应为 11 位"); return; }
  if (!password) { fieldError("password", "请输入密码"); return; }

  submitting = true;
  const btn = $("btnLogin");
  setBusy(btn, true, "登录中…");
  const res = await login(account, password);
  setBusy(btn, false);
  submitting = false;

  if (res.ok) {
    toast("登录成功", { kind: "ok", duration: 1200 });
    setTimeout(() => { window.location.href = "./index.html"; }, 500);
  } else if (res.status === 429) {
    toast("尝试过于频繁，请稍后再试", { kind: "error" });
  } else if (res.status === 401) {
    fieldError("password", "账号或密码错误");
  } else if (res.status === 403) {
    toast("账号已被禁用，请联系管理员", { kind: "error" });
  } else {
    toast(res.detail || "登录失败，请稍后再试", { kind: "error" });
  }
}

$("btnLogin").addEventListener("click", doLogin);
$("password").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); doLogin(); }
});
$("phone").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); $("password").focus(); }
});
$("forgotLink").addEventListener("click", () => toast("请联系管理员重置密码"));
$("registerLink").addEventListener("click", () => { window.location.href = "./register.html"; });

if (window.matchMedia("(hover: hover)").matches) {
  setTimeout(() => $("phone").focus(), 400);
}
