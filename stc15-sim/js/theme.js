// Apply the saved preference before the first paint, including offline file:// use.
(() => {
  'use strict';
  const root = document.documentElement;
  const key = 'stc15.theme';
  let theme;
  try { theme = localStorage.getItem(key); } catch { /* Storage may be disabled. */ }
  if (theme !== 'dark' && theme !== 'light') {
    theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  root.dataset.theme = theme;

  document.addEventListener('DOMContentLoaded', () => {
    const buttons = document.querySelectorAll('.theme-toggle');
    function render() {
      const dark = root.dataset.theme === 'dark';
      for (const button of buttons) {
        const label = dark ? '浅色模式' : '深色模式';
        button.title = '切换到' + label;
        button.querySelector('span').textContent = label;
        button.querySelector('path').setAttribute('d', dark
          ? 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5'
          : 'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z');
      }
    }
    for (const button of buttons) {
      button.addEventListener('click', () => {
        root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
        render();
        try { localStorage.setItem(key, root.dataset.theme); } catch { /* In-memory only. */ }
      });
    }
    render();
  });
})();
