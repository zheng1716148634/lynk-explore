/* 主题：单一纸面
   -------------------------------------------------------------------------
   早先这里是「夜间 / 日间」双主题开关。改成书卷风之后只保留浅色纸面，
   这个文件仍然存在（8 个页面在 <head> 里同步引用），只做两件事：
   1) 把 data-theme 固定为 light，避免旧 localStorage 里的 dark 覆盖首屏
   2) 同步 PWA / 状态栏的主题色
   LXTheme 保留同名 API，防止页面里的旧调用报错。 */

(function () {
  var root = document.documentElement;
  var PAPER = '#f7f2e6';

  function apply() {
    root.setAttribute('data-theme', 'light');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', PAPER);
  }

  apply();

  try {
    localStorage.removeItem('lx-theme');
  } catch (e) {
    /* 隐私模式下忽略 */
  }

  window.LXTheme = {
    get: function () {
      return 'light';
    },
    set: function () {
      apply();
    },
    toggle: function () {
      apply();
    },
  };
})();
