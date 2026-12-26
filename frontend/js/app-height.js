/* 视口高度同步 —— 把「当前真正可见的高度」写进 CSS 变量 --app-height。
 *
 * 为什么需要：iOS Safari 的 100vh 是「地址栏收起」时的大视口，比当前可见区高
 * 60~100px。首页 / 设置 / 对话页都是「整页锁死 + 内部滚动」的壳（body.app-shell
 * / body.training-active, overflow:hidden），一旦壳比可见区高，内部滚动区
 * 底部就落到 Safari 底部工具栏后面，怎么拖也拖不到最后一行。
 *
 * 100dvh 在 iOS 15.4+ 已能解决，但老系统（iOS 13~15.3）不支持 dvh；
 * visualViewport.height 是当前真实可见高度，最准，这里监听它写变量兜底。
 * CSS 侧用 height: var(--app-height, 100dvh) —— 本脚本没跑或失败时自动回落。
 *
 * 以普通脚本（非 module）同步加载在 <head>，别等 DOMContentLoaded。
 */
(function () {
  var root = document.documentElement;
  if (!root) return;

  var raf = 0;

  function apply() {
    raf = 0;
    var h = 0;
    try {
      h = (window.visualViewport && window.visualViewport.height) || window.innerHeight || 0;
    } catch (e) {
      h = window.innerHeight || 0;
    }
    if (h > 0) root.style.setProperty("--app-height", Math.round(h) + "px");
  }

  function schedule() {
    if (raf) return;
    raf = (window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); })(apply);
  }

  apply();
  window.addEventListener("resize", schedule, false);
  window.addEventListener("orientationchange", schedule, false);
  window.addEventListener("pageshow", schedule, false);
  if (window.visualViewport) {
    // iOS 地址栏收起/弹出、键盘弹起都会触发
    window.visualViewport.addEventListener("resize", schedule, false);
    window.visualViewport.addEventListener("scroll", schedule, false);
  }
})();
