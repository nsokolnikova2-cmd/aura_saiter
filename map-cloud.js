/* Карта Галактики — доступ и связь с новостями.
   Пока карта открыта только владельцу сайта: вход тем же аккаунтом, что на сайте, проверку делает база (cloud/galaxy.sql).
   Использует только общий транспорт облака (vendor/cloud-sync.js) — без загрузки и изменения данных сайтов. */
(function () {
  'use strict';
  var doc = document;
  var $ = function (id) { return doc.getElementById(id); };
  var ERR = {
    GALAXY_CLOSED: 'Карта пока закрыта: доступ есть только у владельца сайта.',
    GALAXY_OWNER_REQUIRED: 'Это может делать только владелец сайта.',
    GALAXY_LOGIN: 'Войдите в аккаунт.',
    GALAXY_NOT_FOUND: 'Уже удалено или не найдено.',
    GALAXY_INVALID: 'Проверьте название: русские или латинские буквы, с заглавной.',
    GALAXY_DUPLICATE: 'Планета с таким названием уже есть на карте.',
    GALAXY_NOT_INSTALLED: 'Связь с новостями ещё не установлена (cloud/galaxy.sql).'
  };
  function message(error) {
    var text = String(error && error.message || error || '');
    for (var k in ERR) if (text.indexOf(k) >= 0) return ERR[k];
    return text || 'Нет связи. Попробуйте ещё раз.';
  }
  function missing(error) {
    var t = String(error && error.message || '');
    return error && error.status === 404 || /voc_galaxy|Could not find the function|PGRST202|GALAXY_NOT_INSTALLED/i.test(t);
  }

  var client = null, user = null, api = null;
  var config = window.VOC_SYNC_CONFIG && window.VOC_SYNC_CONFIG.supabase;
  var factory = window.__VOC_GALAXY_CLOUD__ || window.VocCloudSync;

  function gate(mode, text) {
    var g = $('gate');
    g.hidden = false;
    doc.body.classList.add('locked');
    $('gateText').textContent = text || '';
    $('gateForm').hidden = mode !== 'login';
    $('gateOut').hidden = mode !== 'denied';
    $('gateRetry').hidden = mode !== 'error';
    $('gateSpin').hidden = mode !== 'wait';
    if (mode === 'login') setTimeout(function () { try { $('gateLogin').focus(); } catch (_) { /* нет фокуса */ } }, 30);
  }
  function unlock() {
    $('gate').hidden = true;
    doc.body.classList.remove('locked');
  }

  function rpc(action, data) {
    if (!client || typeof client.galaxy !== 'function') return Promise.reject(new Error('Нет связи'));
    return Promise.resolve(client.galaxy(action, data || {}));
  }

  function open() {
    gate('wait', 'Проверяем доступ…');
    return rpc('map', {}).then(function (data) {
      unlock();
      api.ready(data, null);
    }, function (error) {
      if (missing(error)) {
        // База ещё без cloud/galaxy.sql: пускаем только владельца, карта — без новостей.
        if (user && user.accessRole === 'owner') {
          unlock();
          api.ready({isOwner: true, open: false, news: [], planets: [], offline: true}, 'Новости к карте ещё не подключены: выполните cloud/galaxy.sql в Supabase (см. cloud/GALAXY-MAP.md).');
        } else gate(user ? 'denied' : 'login', user ? ERR.GALAXY_CLOSED : 'Карта пока открыта только владельцу сайта. Войдите тем же аккаунтом, что на сайте.');
        return;
      }
      if (/GALAXY_CLOSED|GALAXY_LOGIN/.test(error.message)) gate(user ? 'denied' : 'login', user ? ERR.GALAXY_CLOSED : 'Карта пока открыта только владельцу сайта. Войдите тем же аккаунтом, что на сайте.');
      else gate('error', message(error));
    });
  }

  function start(handlers) {
    api = handlers;
    if (!config || !config.url || !config.publishableKey || !factory) { gate('error', 'Нет подключения к сети сайта.'); return; }
    try { client = factory(config, {status: function () {}, snapshot: function () {}, user: function (u) { user = u || null; }}); }
    catch (error) { gate('error', message(error)); return; }
    gate('wait', 'Проверяем доступ…');
    Promise.resolve(client.identify()).then(function (u) {
      user = u || null;
      // Без аккаунта тоже спрашиваем базу: если владелец открыл карту всем — пустит, иначе GALAXY_CLOSED → форма входа.
      return open();
    }, function () { gate('login', 'Войдите тем же аккаунтом, что на сайте.'); });
  }

  $('gateForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var login = $('gateLogin').value.trim(), password = $('gatePassword').value;
    if (!login || !password) { $('gateText').textContent = 'Введите логин и пароль.'; return; }
    $('gateBtn').disabled = true;
    $('gateText').textContent = 'Входим…';
    Promise.resolve(client.auth({login: login, password: password})).then(function (r) {
      user = r && r.user || client.user;
      $('gatePassword').value = '';
      return open();
    }, function (error) {
      $('gateText').textContent = /Invalid login|invalid_grant|400/.test(String(error && error.message)) ? 'Неверный логин или пароль.' : message(error);
    }).then(function () { $('gateBtn').disabled = false; });
  });
  $('gateOut').addEventListener('click', function () { logout(); });
  $('gateRetry').addEventListener('click', function () { if (user) open(); else start(api); });

  function logout() {
    return Promise.resolve(client && client.logout()).catch(function () {}).then(function () {
      user = null;
      gate('login', 'Вы вышли. Войдите аккаунтом владельца сайта.');
    });
  }

  window.VocGalaxyCloud = {
    start: start,
    call: rpc,
    message: message,
    logout: logout,
    reload: function () { return rpc('map', {}); },
    get user() { return user; }
  };
})();
