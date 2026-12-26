// 注册页逻辑：表单校验 → POST /api/auth/register → 成功自动登录跳转 index.html
import { register } from "../api.js?v=v0.0.10-20261226";
import { APP_VERSION } from "../version.js?v=v0.0.10-20261226";
import { brandMark, setIcon } from "../icons.js?v=v0.0.10-20261226";
import { toast, setBusy } from "../ui.js?v=v0.0.10-20261226";

document.querySelector(".footer-note").textContent = `${APP_VERSION} · 仅用于模拟训练`;

// 品牌标志（Kubai speech）
document.getElementById("brandIcon").innerHTML = brandMark({ size: 32 });

const $ = (id) => document.getElementById(id);

/* ---------- 行内校验反馈 ---------- */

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

// 手机号输入只保留数字，限 11 位
$("phone").addEventListener("input", (e) => {
  const digits = e.target.value.replace(/\D/g, "").slice(0, 11);
  if (e.target.value !== digits) e.target.value = digits;
});

let submitting = false;

async function doRegister() {
  if (submitting) return;
  const phone = $("phone").value.trim();
  const nickname = $("nickname").value.trim();
  const password = $("password").value;

  if (!/^1\d{10}$/.test(phone)) {
    fieldError("phone", "手机号应为 11 位");
    return;
  }
  if (password.length < 6) {
    fieldError("password", "密码至少 6 位");
    return;
  }

  submitting = true;
  const btn = $("btnRegister");
  setBusy(btn, true, "注册中…");
  const res = await register(phone, password, nickname);
  setBusy(btn, false);
  submitting = false;

  if (res.ok) {
    toast("注册成功", { kind: "ok", duration: 1200 });
    setTimeout(() => { window.location.href = "./index.html"; }, 500);
  } else if (res.status === 409) {
    fieldError("phone", "该手机号已注册");
    toast("该手机号已注册，请直接登录", { kind: "error" });
  } else {
    toast(res.detail || "注册失败，请稍后再试", { kind: "error" });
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
