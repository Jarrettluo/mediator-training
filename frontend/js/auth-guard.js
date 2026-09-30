// 前端登录守卫：页面 init 开头 await ensureAuthed()，未登录跳 login.html。
import { getAuthStatus } from "./api.js?v=v0.0.2-20260930";

export async function ensureAuthed() {
  try {
    const s = await getAuthStatus();
    if (s && s.authenticated) return true;
  } catch (_) {
    // 网络失败保守处理：按未登录跳走
  }
  window.location.href = "./login.html";
  return false;
}