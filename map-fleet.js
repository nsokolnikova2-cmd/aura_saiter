/* Карта Галактики — корабли для флотов у планет (их выбирает редактор).
   Названия классов, картинки настоящих кораблей (assets/ships/<id>.webp — отрисованы с 3D-моделей, вид сверху-сбоку, нос
   вправо; откуда модели — assets/ships/CREDITS.md) и запасные силуэты (рамка 100×40). Без цифр и характеристик.
   Эпоха — конец Войны клонов. Республика — rep, Конфедерация независимых систем — cis. */
(function (root) {
  'use strict';
  var S = {
    sides: {rep: {name: 'Республика', short: 'Респ.', fleet: 'Флот Республики'}, cis: {name: 'КНС', short: 'КНС', fleet: 'Флот КНС'}},
    // role: big — крупный корабль, ship — средний, small — истребители и транспорты.
    classes: [
      // ---------- Республика ----------
      {id: 'venator', side: 'rep', role: 'big', name: 'Ударный крейсер «Венатор»',
        d: 'M98 20 L24 5 L9 8 L5 14 L5 26 L9 32 L24 35 Z', x: 'M30 20 L88 20 M14 16 h10 v8 h-10 Z M12 13 L22 13 M12 27 L22 27'},
      {id: 'victory', side: 'rep', role: 'big', name: 'Звёздный разрушитель «Виктория»',
        d: 'M96 20 L28 7 L10 10 L6 15 L6 25 L10 30 L28 33 Z', x: 'M14 15 h12 v10 h-12 Z M34 20 L84 20 M18 12 v-3 M18 28 v3'},
      {id: 'acclamator', side: 'rep', role: 'big', name: 'Штурмовой корабль «Аккламатор»',
        d: 'M92 20 L32 8 L12 11 L8 16 L8 24 L12 29 L32 32 Z', x: 'M16 16 h9 v8 h-9 Z M30 14 L70 18 M30 26 L70 22'},
      {id: 'arquitens', side: 'rep', role: 'ship', name: 'Лёгкий крейсер «Арквитенс»',
        d: 'M94 20 L66 15 L46 10 L30 10 L22 14 L10 15 L10 25 L22 26 L30 30 L46 30 L66 25 Z', x: 'M24 17 h10 v6 h-10 Z M50 20 L86 20'},
      {id: 'pelta', side: 'rep', role: 'ship', name: 'Фрегат «Пелта»',
        d: 'M92 12 L92 28 L74 28 L66 23 L18 25 L10 22 L10 18 L18 15 L66 17 L74 12 Z', x: 'M20 18 h8 v4 h-8 Z M76 16 v8'},
      {id: 'consular', side: 'rep', role: 'ship', name: 'Крейсер «Консульский»',
        d: 'M94 13 L94 27 L80 27 L74 22 L26 23 L12 31 L8 31 L12 20 L8 9 L12 9 L26 17 L74 18 L80 13 Z', x: 'M82 17 v6 M30 20 L70 20'},
      {id: 'laat', side: 'rep', role: 'small', name: 'Канонерки LAAT',
        d: 'M88 20 L72 13 L56 13 L50 4 L44 4 L44 13 L22 15 L14 18 L14 22 L22 25 L44 27 L44 36 L50 36 L56 27 L72 27 Z', x: 'M60 17 h10 v6 h-10 Z'},
      {id: 'arc170', side: 'rep', role: 'small', name: 'Истребители ARC-170',
        d: 'M94 20 L70 17 L56 16 L50 3 L42 3 L44 16 L20 17 L10 14 L10 26 L20 23 L44 24 L42 37 L50 37 L56 24 L70 23 Z', x: 'M62 18 h8 v4 h-8 Z'},
      {id: 'v19', side: 'rep', role: 'small', name: 'Истребители V-19 «Торрент»',
        d: 'M90 20 L62 16 L40 16 L26 6 L20 6 L28 17 L14 18 L14 22 L28 23 L20 34 L26 34 L40 24 L62 24 Z', x: 'M64 18 h10 v4 h-10 Z'},
      {id: 'ywing', side: 'rep', role: 'small', name: 'Бомбардировщики Y-wing',
        d: 'M92 20 L78 14 L64 14 L62 18 L44 18 L44 8 L12 8 L12 14 L44 14 L44 18 L44 22 L44 26 L12 26 L12 32 L44 32 L44 22 L62 22 L64 26 L78 26 Z', x: 'M68 17 h8 v6 h-8 Z'},
      {id: 'eta2', side: 'rep', role: 'small', name: 'Перехватчики «Актис» (джедаи)',
        d: 'M86 20 L60 16 L44 6 L30 6 L38 17 L24 18 L24 22 L38 23 L30 34 L44 34 L60 24 Z', x: 'M58 18 h8 v4 h-8 Z'},
      // ---------- КНС ----------
      {id: 'providence', side: 'cis', role: 'big', name: 'Линкор-носитель «Провиденс»',
        d: 'M98 17 L98 23 L44 27 L22 31 L10 29 L4 23 L4 17 L10 11 L22 9 L44 13 Z', x: 'M14 16 h12 v8 h-12 Z M48 20 L92 20 M30 13 L30 27'},
      {id: 'lucrehulk', side: 'cis', role: 'big', name: 'Линкор «Лукрехалк»',
        d: 'M88 13 A18 18 0 1 0 88 27 L80 27 A11 11 0 1 1 80 13 Z M60 14 A6 6 0 1 1 60 26 A6 6 0 1 1 60 14 Z', x: 'M66 20 L82 20'},
      {id: 'subjugator', side: 'cis', role: 'big', name: 'Тяжёлый крейсер «Субъюгатор»',
        d: 'M99 20 L64 11 L14 9 L4 15 L4 25 L14 31 L64 29 Z', x: 'M18 15 h14 v10 h-14 Z M40 12 v16 M54 12 v16 M70 20 L94 20'},
      {id: 'recusant', side: 'cis', role: 'big', name: 'Лёгкий разрушитель «Рекьюзант»',
        d: 'M99 20 L56 16 L26 14 L18 11 L8 12 L8 28 L18 29 L26 26 L56 24 Z', x: 'M12 16 h10 v8 h-10 Z M30 20 L92 20'},
      {id: 'munificent', side: 'cis', role: 'ship', name: 'Фрегат «Мунификант»',
        d: 'M96 18 L96 22 L34 22 L22 31 L12 31 L18 22 L6 22 L6 18 L18 18 L12 9 L22 9 L34 18 Z', x: 'M8 19 h8 v2 h-8 Z M40 20 L90 20'},
      {id: 'hardcell', side: 'cis', role: 'ship', name: 'Транспорты «Хардселл»',
        d: 'M90 20 L78 15 L30 15 L30 7 L16 7 L16 15 L10 16 L10 24 L16 25 L16 33 L30 33 L30 25 L78 25 Z', x: 'M36 18 h36 v4 h-36 Z'},
      {id: 'c9979', side: 'cis', role: 'small', name: 'Десантные корабли C-9979',
        d: 'M86 20 L64 17 L52 4 L44 4 L44 16 L18 17 L10 20 L18 23 L44 24 L44 36 L52 36 L64 23 Z', x: 'M56 18 h12 v4 h-12 Z'},
      {id: 'vulture', side: 'cis', role: 'small', name: 'Дроиды-истребители «Стервятник»',
        d: 'M86 20 L66 16 L58 5 L52 5 L54 15 L32 16 L24 9 L18 9 L22 18 L22 22 L18 31 L24 31 L32 24 L54 25 L52 35 L58 35 L66 24 Z', x: 'M60 18 h10 v4 h-10 Z'},
      {id: 'tri', side: 'cis', role: 'small', name: 'Дроиды-истребители «Три»',
        d: 'M70 20 m-8 0 a8 8 0 1 0 16 0 a8 8 0 1 0 -16 0 Z M64 15 L36 4 L32 7 L58 18 Z M64 25 L36 36 L32 33 L58 22 Z M62 19 L18 19 L18 21 L62 21 Z', x: 'M68 18 h4 v4 h-4 Z'},
      {id: 'hyena', side: 'cis', role: 'small', name: 'Дроиды-бомбардировщики «Гиена»',
        d: 'M88 20 L68 15 L58 4 L50 4 L52 15 L28 16 L18 12 L14 14 L18 20 L14 26 L18 28 L28 24 L52 25 L50 36 L58 36 L68 25 Z', x: 'M60 17 h10 v6 h-10 Z'}
    ]
  };
  S.byId = {};
  // «Вертушки» (обновление 100): assets/ships/3d/<id>.webp — 24 ракурса той же 3D-модели по кругу (6 в ряд), снятых под углом 20°
  // сверху при свете слева сверху. [ширина кадра, высота кадра, длина корабля в кадре при виде бортом] — в пикселях.
  var SPIN = {
    venator: [240, 150, 214.6],
    victory: [240, 150, 203.1],
    acclamator: [240, 150, 201.8],
    arquitens: [200, 125, 182.7],
    pelta: [200, 125, 188.1],
    consular: [200, 125, 169.2],
    laat: [136, 85, 90],
    arc170: [136, 85, 70.5],
    v19: [136, 85, 41.8],
    ywing: [136, 85, 123.2],
    eta2: [136, 85, 100.3],
    providence: [240, 150, 224.6],
    lucrehulk: [240, 150, 176.3],
    subjugator: [240, 150, 226.8],
    recusant: [240, 150, 234.8],
    munificent: [200, 125, 175.9],
    hardcell: [200, 125, 161.2],
    c9979: [136, 85, 125.9],
    vulture: [136, 85, 119.6],
    tri: [136, 85, 92.6],
    hyena: [136, 85, 112]
  };
  S.classes.forEach(function (c) {
    c.img = 'assets/ships/' + c.id + '.webp';
    var m = SPIN[c.id];
    if (m) c.spin = {src: 'assets/ships/3d/' + c.id + '.webp', w: m[0], h: m[1], len: m[2], n: 24, cols: 6};
    S.byId[c.id] = c;
  });
  // Откуда модели (лицензия требует указать автора).
  S.credit = {text: 'Модели кораблей: ArmadaNexus-TTS (spacenavy90), CC BY-NC-SA 4.0', url: 'https://github.com/spacenavy90/ArmadaNexus-TTS'};
  root.VocGalaxyShips = S;
})(typeof window !== 'undefined' ? window : this);
