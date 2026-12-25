/* 字号锁定 —— 防止微信 / 系统「字体大小」把页面版式撑破。
 *
 * 现象（历史踩过）：微信 Android 内置浏览器按用户的字体大小设置放大网页文字，
 * 整个版式会崩：标题换行、按钮文字溢出、底部面板顶穿。
 *
 * 两层防护：
 *   1. CSS（theme.css / login.css）里 html 写 `text-size-adjust: 100% !important`
 *      —— 挡住普通优先级的调整。
 *   2. 这里用 **行内 !important** 再压一次，并用 MutationObserver + 定时兜底守住
 *      —— 行内 !important 优先级高于样式表 !important，即使系统/微信注入也能改回来。
 *   3. 微信原生字体缩放不走 CSS，需通过 WeixinJSBridge 把字号重置为默认档
 *      （`setFontSizeCallback`），并监听「菜单 → 字体大小」变化立刻重置。
 *
 * 注意：全站字号必须是 px（不要 rem/em/%），这一点和本文件配套。
 * 以普通脚本（非 module）同步加载在 <head> 里，尽早生效、不阻塞页面逻辑。
 */
(function () {
  if (window.__fontLockInstalled) return;
  window.__fontLockInstalled = true;

  var root = document.documentElement;
  var PROPS = [
    "-webkit-text-size-adjust",
    "-moz-text-size-adjust",
    "-ms-text-size-adjust",
    "text-size-adjust",
  ];
  var applying = false;

  function apply() {
    if (applying || !root) return;
    applying = true;
    try {
      for (var i = 0; i < PROPS.length; i++) {
        // 已经是目标值就不重复写，避免自己触发 observer 死循环
        if (root.style.getPropertyValue(PROPS[i]) !== "100%") {
          root.style.setProperty(PROPS[i], "100%", "important");
        }
      }
    } catch (e) {
      /* 极老 WebView：忽略 */
    } finally {
      // 让本次修改引发的 mutation 先被吞掉
      setTimeout(function () {
        applying = false;
      }, 0);
    }
  }

  function resetWeixinFontSize() {
    try {
      if (window.WeixinJSBridge) {
        window.WeixinJSBridge.invoke("setFontSizeCallback", { fontSize: 0 });
        // 部分版本在用户改字号后只抛事件，不自动回落 —— 监听并立刻重置
        window.WeixinJSBridge.on("menu:setfont", function () {
          window.WeixinJSBridge.invoke("setFontSizeCallback", { fontSize: 0 });
          apply();
        });
      }
    } catch (e) {
      /* 非微信环境，忽略 */
    }
  }

  apply();

  if (document.addEventListener) {
    document.addEventListener("WeixinJSBridgeReady", function () {
      resetWeixinFontSize();
      apply();
    }, false);
  }
  window.addEventListener("load", function () {
    resetWeixinFontSize();
    apply();
  }, false);

  // 有人改了 html 的 style（系统注入 / 用户脚本），立刻改回来
  if (window.MutationObserver) {
    new MutationObserver(function () {
      if (!applying) apply();
    }).observe(root, { attributes: true, attributeFilter: ["style", "class"] });
  }

  // 有些 WebView 不走 style，而是直接改渲染层的 textZoom：定期兜底。
  window.setInterval(apply, 1000);
})();
