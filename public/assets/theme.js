/* 主题：夜间（默认）/ 日间
   在 <head> 中同步执行，避免首屏闪白 */

(function () {
  var KEY = 'lx-theme';
  var root = document.documentElement;

  function read() {
    try {
      return localStorage.getItem(KEY);
    } catch (e) {
      return null;
    }
  }

  function current() {
    return root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }

  function apply(theme) {
    var t = theme === 'light' ? 'light' : 'dark';
    root.setAttribute('data-theme', t);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'light' ? '#f7f8fa' : '#0b0b0d');
  }

  function syncButtons(theme) {
    var next = theme === 'dark' ? '日间' : '夜间';
    var list = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < list.length; i++) {
      list[i].setAttribute('title', '切换到' + next + '模式');
      list[i].setAttribute('aria-label', '切换到' + next + '模式');
      list[i].setAttribute('aria-pressed', theme === 'light' ? 'true' : 'false');
    }
  }

  var animTimer = null;

  function set(theme, save) {
    var t = theme === 'light' ? 'light' : 'dark';
    root.classList.add('theme-anim');
    apply(t);
    if (save) {
      try {
        localStorage.setItem(KEY, t);
      } catch (e) {}
    }
    clearTimeout(animTimer);
    animTimer = setTimeout(function () {
      root.classList.remove('theme-anim');
    }, 340);
    syncButtons(t);
  }

  function toggle() {
    set(current() === 'dark' ? 'light' : 'dark', true);
  }

  /* 首屏立即生效：默认夜间，只有用户明确选过日间才用日间 */
  apply(read() === 'light' ? 'light' : 'dark');

  function bind() {
    var list = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < list.length; i++) {
      list[i].addEventListener('click', toggle);
    }
    syncButtons(current());
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }

  /* 多标签页同步 */
  window.addEventListener('storage', function (e) {
    if (e.key === KEY) set(e.newValue === 'light' ? 'light' : 'dark', false);
  });

  window.LXTheme = { get: current, set: set, toggle: toggle };
})();
