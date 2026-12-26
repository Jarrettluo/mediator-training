// 前端登录守卫：页面 init 开头 await ensureAuthed() / requireAdmin()，未登录或无权限跳走。
// 返回当前登录用户对象 {uid, phone, nickname, role}，供页面取 role/uid/昵称。
import { getMe } from "./api.js?v=v0.0.19-20261226";

// 已登录返回用户对象（truthy），否则跳 login.html 并返回 null。
export async function ensureAuthed() {
  try {
    const s = await getMe();
    if (s && s.authenticated) return s;
  } catch (_) {
    // 网络失败保守处理：按未登录跳走
  }
  window.location.href = "./login.html";
  return null;
}

// 管理员专用：已登录且 role=admin 才放行；非 admin 跳回首页。
export async function requireAdmin() {
  const user = await ensureAuthed();
  if (!user) return null;
  if (user.role !== "admin") {
    window.location.href = "./index.html";
    return null;
  }
  return user;
}