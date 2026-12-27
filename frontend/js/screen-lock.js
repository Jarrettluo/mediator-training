// 训练期间保持屏幕常亮（Screen Wake Lock API）
//
// 为什么需要：训练全程是语音对话，用户不会碰屏幕；手机自动熄屏会同时
// 停掉音频播放与麦克风上传（iOS 尤其明显），对话就断了。
//
// 用法与约束（按规范 + 实测）：
// - navigator.wakeLock.request("screen") 只能在页面可见时申请；切后台会被
//   浏览器自动释放，回到前台必须重新申请 —— 所以监听 visibilitychange。
// - 需要安全上下文（HTTPS / localhost）。本站在 HTTPS 下，满足。
// - iOS Safari 16.4+ / Chrome 84+ 支持；更老的系统或微信内置浏览器没有
//   这个 API，静默降级（不能为了这个卡住训练流程，也不能弹窗打扰）。
export class ScreenLock {
  constructor() {
    this._sentinel = null;
    this._want = false;
    this._onVisibility = () => {
      if (!this._want) return;
      if (document.visibilityState === "visible" && !this._sentinel) {
        this._acquire();
      }
    };
  }

  /** 当前环境是否支持 Wake Lock。 */
  get supported() {
    return typeof navigator !== "undefined" && !!navigator.wakeLock;
  }

  /** 是否已经真的拿到锁（失败/降级时为 false）。 */
  get active() {
    return !!this._sentinel && !this._sentinel.released;
  }

  /** 开始保持常亮。失败不抛异常，返回是否成功拿到锁。 */
  async start() {
    this._want = true;
    if (!this.supported) return false;
    document.addEventListener("visibilitychange", this._onVisibility);
    await this._acquire();
    return this.active;
  }

  async _acquire() {
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      this._sentinel = sentinel;
      // 切后台 / 系统回收时浏览器会自己释放，这里同步状态，回前台好重新申请
      sentinel.addEventListener("release", () => {
        if (this._sentinel === sentinel) this._sentinel = null;
      });
    } catch (e) {
      console.warn("[screen-lock] request failed:", (e && e.message) || e);
    }
  }

  /** 结束训练 / 离开页面时释放。 */
  async stop() {
    this._want = false;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this._onVisibility);
    }
    const sentinel = this._sentinel;
    this._sentinel = null;
    if (sentinel) {
      try { await sentinel.release(); } catch (e) { /* 已被浏览器释放 */ }
    }
  }
}
