/* Versioned assets + a visible, non-destructive update prompt for long-lived tabs. */
(function () {
  'use strict';
  const build = document.documentElement.dataset.build;
  let outdated = false;
  function show(next) {
    outdated = true;
    const bar = document.getElementById('siteUpdateNotice');
    if (!bar) return;
    bar.hidden = false;
    document.getElementById('siteUpdateText').textContent = 'Доступна новая версия сайта. Обновите страницу, прежде чем голосовать или редактировать. Неотправленные изменения остаются на устройстве.';
    document.getElementById('siteUpdateBtn').onclick = () => {
      const url = new URL(location.href);
      url.searchParams.set('_v', next);
      location.replace(url.href);
    };
  }
  async function check() {
    if (document.visibilityState === 'hidden') return;
    try {
      const url = new URL('build.json', document.baseURI);
      url.searchParams.set('_t', Date.now());
      const response = await fetch(url, {cache:'no-store'});
      if (!response.ok) return;
      const info = await response.json();
      if (typeof info.build === 'string' && /^[a-zA-Z0-9._-]{1,80}$/.test(info.build) && info.build !== build) show(info.build);
    } catch (_) { /* offline is not proof of an old version */ }
  }
  window.VocBuildGuard = {
    build,
    get outdated() { return outdated; },
    loaded(id) { if (id !== build) show(build); },
    check
  };
  document.addEventListener('DOMContentLoaded', () => {
    const label = document.getElementById('siteBuildLabel');
    if (label) label.textContent = 'Версия ' + build;
    void check();
    setInterval(check, 60000);
  });
  document.addEventListener('visibilitychange', check);
})();
