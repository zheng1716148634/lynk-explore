/* 主题：液态玻璃（深色）
   -------------------------------------------------------------------------
   早先这里是「夜间 / 日间」双主题开关，后来改成单一纸面，现在是单一深色玻璃。
   这个文件仍然存在（8 个页面在 <head> 里同步引用），只做两件事：
   1) 把 data-theme 固定为 dark，避免旧 localStorage 里的值覆盖首屏
   2) 同步 PWA / 状态栏的主题色
   LXTheme 保留同名 API，防止页面里的旧调用报错。 */

(function () {
  var root = document.documentElement;
  var GLASS = '#0a0e16';

  function apply() {
    root.setAttribute('data-theme', 'dark');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', GLASS);
  }

  apply();

  try {
    localStorage.removeItem('lx-theme');
  } catch (e) {
    /* 隐私模式下忽略 */
  }

  window.LXTheme = {
    get: function () {
      return 'dark';
    },
    set: function () {
      apply();
    },
    toggle: function () {
      apply();
    },
  };
})();
