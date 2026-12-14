/* Versioned assets + automatic update to a new site version (Ctrl+F5 is mentioned only as a fallback).
   - On page open, or later while nothing is being edited/typed, a newer build reloads the page by itself
     (once per version and tab; unsent changes are kept in the outbox on the device anyway).
   - While someone edits, a visible bar offers the update instead of interrupting them. */
(function () {
  'use strict';
  const build = document.documentElement.dataset.build;
  const openedAt = Date.now();
  let outdated = false;
  function typing() {
    const active = document.activeElement;
    if (!active || active === document.body) return false;
    return active.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) && !/^(button|submit|checkbox|radio)$/i.test(active.type || ''));
  }
  function safeNow() {
    if (typing()) return false;
    const pageCheck = window.VocBuildGuard && window.VocBuildGuard.safeToReload;
    if (typeof pageCheck === 'function') { try { return Boolean(pageCheck()); } catch (_) { return false; } }
    // Pages without their own check (drafts, forms) update automatically only right after opening.
    return Date.now() - openedAt < 20000;
  }
  function alreadyTried(next) {
    try { return sessionStorage.getItem('voc_auto_update') === next; } catch (_) { return false; }
  }
  async function reload(next) {
    try { sessionStorage.setItem('voc_auto_update', next); } catch (_) {}
    // Refresh the browser's cached copy of this page first, then open it with a fresh address.
    try { await fetch(location.href, { cache: 'reload', credentials: 'same-origin' }); } catch (_) {}
    const url = new URL(location.href);
    url.searchParams.set('_v', next);
    location.replace(url.href);
  }
  function show(next) {
    outdated = true;
    if (!alreadyTried(next) && (Date.now() - openedAt < 20000 ? !typing() : safeNow())) { void reload(next); return; }
    const bar = document.getElementById('siteUpdateNotice');
    if (!bar) return;
    bar.hidden = false;
    noteMode = false;
    document.getElementById('siteUpdateText').textContent = 'Доступна новая версия сайта. Нажмите Ctrl+F5 (на телефоне — обновите страницу) или кнопку «Обновить сайт», прежде чем голосовать или редактировать. Неотправленные изменения остаются на устройстве.';
    const button = document.getElementById('siteUpdateBtn');
    button.textContent = 'Обновить сайт';
    button.onclick = () => void reload(next);
  }
  let pending = null;
  async function check() {
    if (document.visibilityState === 'hidden') return;
    try {
      const url = new URL('build.json', document.baseURI);
      url.searchParams.set('_t', Date.now());
      const response = await fetch(url, {cache:'no-store'});
      if (!response.ok) return;
      const info = await response.json();
      if (typeof info.build === 'string' && /^[a-zA-Z0-9._-]{1,80}$/.test(info.build) && info.build !== build) { pending = info.build; show(info.build); }
    } catch (_) { /* offline is not proof of an old version */ }
  }
  // A clean address after an automatic update (other parameters such as ?post= are kept).
  let justUpdated = false, noteMode = false;
  try {
    const url = new URL(location.href);
    if (url.searchParams.get('_v') === build) { justUpdated = true; url.searchParams.delete('_v'); history.replaceState(history.state, '', url.href); }
  } catch (_) {}
  // Small note right after the site updated itself: if anything still looks old, Ctrl+F5 helps.
  function updatedNote() {
    const bar = document.getElementById('siteUpdateNotice');
    if (!bar || outdated) return;
    noteMode = true;
    bar.hidden = false;
    document.getElementById('siteUpdateText').textContent = 'Сайт обновлён. Если что-то выглядит по-старому, нажмите Ctrl+F5 (на телефоне — обновите страницу).';
    const button = document.getElementById('siteUpdateBtn');
    button.textContent = 'Понятно';
    button.onclick = () => { bar.hidden = true; noteMode = false; };
    setTimeout(() => { if (noteMode) { bar.hidden = true; noteMode = false; } }, 15000);
  }
  window.VocBuildGuard = {
    build,
    get outdated() { return outdated; },
    loaded(id) { if (id !== build) show(build); },
    check,
    // Pages may set safeToReload = () => boolean (e.g. "not editing, nothing unsent").
    safeToReload: null,
    retry() { if (pending && outdated && safeNow() && !alreadyTried(pending)) void reload(pending); }
  };
  document.addEventListener('DOMContentLoaded', () => {
    const label = document.getElementById('siteBuildLabel');
    if (label) label.textContent = 'Версия ' + build + ' · если сайт выглядит по-старому, нажмите Ctrl+F5';
    if (justUpdated) updatedNote();
    void check();
    setInterval(check, 60000);
  });
  document.addEventListener('visibilitychange', check);
})();
