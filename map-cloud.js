/* Карта Галактики — доступ и связь с новостями.
   Карта открыта всем, у кого есть ссылка (map.html — Республика, map-cis.html — КНС); вход не нужен.
   Владелец входит тем же аккаунтом, что на сайте («Вход владельца»), и видит свою панель. Если владелец закрыл карту,
   остальные видят «карта закрыта». Проверку делает база (cloud/galaxy.sql).
   Использует только общий транспорт облака (vendor/cloud-sync.js) — без загрузки и изменения данных сайтов. */
(function () {
  'use strict';
  var doc = document;
  var $ = function (id) { return doc.getElementById(id); };
  var ERR = {
    GALAXY_CLOSED: 'Карта сейчас закрыта: владелец сайта временно скрыл её.',
    GALAXY_OWNER_REQUIRED: 'Это может делать только владелец сайта.',
    GALAXY_LOGIN: 'Войдите в аккаунт.',
    GALAXY_NOT_FOUND: 'Уже удалено или не найдено.',
    GALAXY_INVALID: 'Проверьте название: русские или латинские буквы, с заглавной.',
    GALAXY_DUPLICATE: 'Планета с таким названием уже есть на карте.',
    GALAXY_AI_OFF: 'Сначала включите галочку «ИИ» в панели.',
    GALAXY_BAD_IMAGE: 'Нужна ссылка на картинку, начинающаяся с https://',
    GALAXY_MAPS_LIMIT: 'У планеты уже 12 карт — удалите лишнюю.',
    GALAXY_EDITOR_REQUIRED: 'Это могут делать только владелец и редакция.',
    GALAXY_SIDE_FORBIDDEN: 'Объекты другой стороны меняет только её редакция.',
    GALAXY_FLEET_EMPTY: 'Добавьте во флот хотя бы один корабль.',
    GALAXY_FLEETS_LIMIT: 'У планеты уже 8 флотов — удалите лишний.',
    GALAXY_STRUCTURES_LIMIT: 'У планеты уже 8 добавленных построек — уберите лишнюю.',
    GALAXY_LIMIT: 'Слишком много незакрытых заявок — отметьте готовые.',
    GALAXY_BAD_DATA: 'Напишите хотя бы коротко, что сделать.',
    GALAXY_ACTION: 'Сначала обновите в Supabase файл cloud/galaxy.sql (версия 9).',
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

  var client = null, user = null, api = null, voluntary = false, shown = false;
  // Версия карты: база показывает карты и схемы, отмеченные для этой версии (rep — Республика, cis — КНС).
  var SIDE = doc.documentElement.getAttribute('data-side') === 'cis' ? 'cis' : 'rep';
  var CLOSED_LOGIN = 'Карта сейчас закрыта. Владелец сайта может войти тем же аккаунтом, что на сайте.';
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
    if ($('gateCancel')) $('gateCancel').hidden = !(mode === 'login' && voluntary);
    if (mode === 'login') setTimeout(function () { try { $('gateLogin').focus(); } catch (_) { /* нет фокуса */ } }, 30);
  }
  function unlock() {
    voluntary = false;
    $('gate').hidden = true;
    doc.body.classList.remove('locked');
  }

  function rpc(action, data) {
    if (!client || typeof client.galaxy !== 'function') return Promise.reject(new Error('Нет связи'));
    return Promise.resolve(client.galaxy(action, data || {}));
  }

  function open() {
    gate('wait', 'Проверяем доступ…');
    return rpc('map', {side: SIDE}).then(function (data) {
      unlock();
      shown = true;
      api.ready(data, null);
    }, function (error) {
      if (missing(error)) {
        // База ещё без cloud/galaxy.sql: пускаем только владельца, карта — без новостей.
        if (user && user.accessRole === 'owner') {
          unlock();
          api.ready({isOwner: true, open: false, news: [], planets: [], offline: true}, 'Новости к карте ещё не подключены: выполните cloud/galaxy.sql в Supabase (см. cloud/GALAXY-MAP.md).');
        } else gate(user ? 'denied' : 'login', user ? ERR.GALAXY_CLOSED : 'Карта ещё не подключена к новостям. Владелец сайта может войти тем же аккаунтом, что на сайте.');
        return;
      }
      if (/GALAXY_CLOSED|GALAXY_LOGIN/.test(error.message)) { shown = false; gate(user ? 'denied' : 'login', user ? ERR.GALAXY_CLOSED : CLOSED_LOGIN); }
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
  if ($('gateCancel')) $('gateCancel').addEventListener('click', function () { if (shown) unlock(); });
  $('gateRetry').addEventListener('click', function () { if (user) open(); else start(api); });

  function logout() {
    return Promise.resolve(client && client.logout()).catch(function () {}).then(function () {
      user = null;
      // Карта открыта всем — после выхода просто показываем её как гостю.
      return open();
    });
  }
  // «Вход владельца» на открытой карте: та же форма, но её можно закрыть и смотреть карту дальше.
  function login() {
    if (!client) return;
    voluntary = true;
    gate('login', 'Вход для владельца и редакции — тот же логин и пароль, что на сайте. Редакция может ставить контроль и флоты.');
  }

  // Фото карты/схемы → общее хранилище фото сайта (voc-images, папка аккаунта владельца). Возвращает https-ссылку.
  // Сжатие делает vendor/image-tools.js (длинная сторона до 2400 px — мелкие подписи на схемах остаются читаемыми).
  function upload(file) {
    var tools = window.VocImageTools, storage = window.VocMediaStorage;
    if (!client || !tools || !storage || !config) return Promise.reject(new Error('Загрузка фото недоступна — вставьте ссылку на картинку.'));
    var media;
    try { media = storage(config, {user: function () { return user; }, token: function () { return client.accessToken(); }}); }
    catch (error) { return Promise.reject(error); }
    return tools.read(file, {upload: function (blob) { return media.uploadPhoto(blob); }, side: 2400, bytes: 2400 * 1024});
  }

  window.VocGalaxyCloud = {
    upload: upload,
    start: start,
    call: rpc,
    message: message,
    logout: logout,
    login: login,
    reload: function () { return rpc('map', {side: SIDE}); },
    get user() { return user; }
  };
})();
