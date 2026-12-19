/* Карта Галактики (map.html) — данные. Отдельно от «Голоса Корусанта» и «Вестника КНС»: никаких общих данных.
   Чтобы поменять обстановку — правьте этот файл: control {rep, cis} в процентах (пусто — нейтральная система).
   Положение: grid — квадрат канонической сетки Галактики (буква A–W, число 1–21), r — удалённость от центра (0…1);
   a — угол вручную (0° — восток, по часовой стрелке), da — сдвиг угла, чтобы соседние системы не слипались; label: 'left' — подпись слева от точки;
   aliases — другие написания названия (по ним карта находит планету в новостях). */
window.VocGalaxyData = {
  version: 1,
  title: 'Карта Галактики',
  subtitle: 'Война клонов · оперативная обстановка',
  types: {
    urban:   {name: 'Урбанизированная', color: '#f4c95d'},
    desert:  {name: 'Пустынная',        color: '#e0a15a'},
    ocean:   {name: 'Океаническая',     color: '#3ba7ff'},
    volcano: {name: 'Вулканическая',    color: '#ff5a2c'},
    ice:     {name: 'Ледяная',          color: '#bfeaff'},
    forest:  {name: 'Лесная',           color: '#4fd17a'},
    gas:     {name: 'Газовый гигант',   color: '#d98cff'},
    crystal: {name: 'Кристаллическая',  color: '#5ff0e0'},
    dark:    {name: 'Тёмный мир',       color: '#8a63c9'},
    swamp:   {name: 'Болотная',         color: '#9bb04a'},
    rocky:   {name: 'Каменистая',       color: '#a8a29a'}
  },
  factions: {
    rep: {name: 'Республика', short: 'РЕП', color: '#ff5b5b'},
    cis: {name: 'КНС', short: 'КНС', color: '#5b86ff'}
  },
  // Кольца от центра. r — внешняя граница кольца (доля радиуса Галактики).
  regions: [
    {id: 'deep',      name: 'Глубокое Ядро',        r: 0.085},
    {id: 'core',      name: 'Центральные Миры',     r: 0.185},
    {id: 'colonies',  name: 'Колонии',              r: 0.27},
    {id: 'inner',     name: 'Внутреннее Кольцо',    r: 0.35},
    {id: 'expansion', name: 'Регион Экспансии',     r: 0.44},
    {id: 'mid',       name: 'Среднее Кольцо',       r: 0.635},
    {id: 'outer',     name: 'Внешнее Кольцо',       r: 0.95},
    {id: 'unknown',   name: 'Неизведанные Регионы', from: 150, to: 215, r0: 0.3}
  ],
  planets: [
    // Глубокое Ядро
    {id: 'byss', name: 'Бисс', type: 'dark', region: 'deep', a: 200, r: 0.05},
    {id: 'tython', name: 'Тайтон', type: 'rocky', region: 'deep', a: 25, r: 0.06, control: {rep: 80}, about: 'Древний мир Силы, колыбель Ордена джедаев.'},
    {id: 'prakith', name: 'Пракит', type: 'dark', region: 'deep', a: 300, r: 0.068},
    {id: 'empress-teta', name: 'Импресс Тета', type: 'urban', region: 'deep', a: 115, r: 0.055, control: {rep: 80}},
    // Центральные Миры
    {id: 'coruscant', name: 'Корусант', type: 'urban', region: 'core', a: 232, r: 0.135, major: true, capital: true, control: {rep: 80},
      about: 'Столица Галактической Республики: Сенат, Храм джедаев и штаб Великой армии Республики.'},
    {id: 'chandrila', name: 'Чандрила', type: 'forest', region: 'core', a: 262, r: 0.17, control: {rep: 80}},
    {id: 'anaxes', name: 'Анаксис', type: 'urban', region: 'core', a: 203, r: 0.165, major: true, control: {rep: 80},
      about: 'Верфи и военная академия Республики. Щит Центральных Миров.'},
    {id: 'brentaal', name: 'Брентаал', type: 'urban', region: 'core', a: 172, r: 0.12, control: {rep: 80}},
    {id: 'alderaan', name: 'Альдераан', type: 'forest', region: 'core', a: 318, r: 0.15, major: true, control: {rep: 80},
      about: 'Мирный мир культуры и дипломатии, голос умеренных в Сенате.'},
    {id: 'kuat', name: 'Куат', type: 'urban', region: 'core', a: 8, r: 0.14, major: true, control: {rep: 80},
      about: 'Куатские верфи строят «Венаторы» и шагоходы для армии Республики.'},
    {id: 'corellia', name: 'Кореллия', type: 'urban', region: 'core', a: 62, r: 0.15, major: true, control: {rep: 80},
      about: 'Родина лучших пилотов и кораблей Галактики, начало Кореллианского Пути.'},
    {id: 'duro', name: 'Дуро', type: 'urban', region: 'core', a: 36, r: 0.172, control: {rep: 80}},
    {id: 'caamas', name: 'Каамас', type: 'forest', region: 'core', a: 340, r: 0.178, control: {rep: 80}},
    // Колонии
    {id: 'cato-neimoidia', name: 'Като Неймодия', aliases: ['Като-Неймодия', 'Кейто Неймодия', 'Кейто-Неймодия'], type: 'rocky', region: 'colonies', a: 274, r: 0.235, control: {cis: 80},
      about: 'Мир-крепость Торговой Федерации у самого порога Центральных Миров.'},
    {id: 'fondor', name: 'Фондор', type: 'urban', region: 'colonies', a: 88, r: 0.225, control: {rep: 80}},
    {id: 'carida', name: 'Карида', type: 'rocky', region: 'colonies', a: 18, r: 0.24, control: {rep: 80}},
    {id: 'balmorra', name: 'Балмора', type: 'urban', region: 'colonies', a: 305, r: 0.25, control: {rep: 50, cis: 50},
      about: 'Заводы шагоходов — за них бьются обе стороны.'},
    {id: 'skako', name: 'Скако', type: 'urban', region: 'core', a: 290, r: 0.165, control: {cis: 80},
      about: 'Родина Техносоюза: заводы и лаборатории на службе КНС.'},
    {id: 'devaron', name: 'Деварон', type: 'rocky', region: 'colonies', a: 128, r: 0.235},
    // Внутреннее Кольцо и Регион Экспансии
    {id: 'onderon', name: 'Ондерон', type: 'forest', region: 'inner', a: 106, r: 0.31, control: {rep: 50, cis: 50},
      about: 'Королевство расколото: законный король в изгнании, повстанцы против дроидов.'},
    {id: 'umbara', name: 'Умбара', type: 'dark', region: 'expansion', a: 238, r: 0.4, control: {rep: 50, cis: 50},
      about: 'Мир вечной тьмы. Клоны штурмуют столицу умбаранцев.'},
    // Среднее Кольцо
    {id: 'ord-mantell', name: 'Орд Мантелл', aliases: ['Орд-Мантелл'], grid: 'L-7', region: 'mid', type: 'rocky', r: 0.52, control: {rep: 50, cis: 50}},
    {id: 'kashyyyk', name: 'Кашиик', aliases: ['Кашийк'], grid: 'P-9', region: 'mid', type: 'forest', r: 0.56, major: true, control: {rep: 50, cis: 50},
      about: 'Родина вуки. Дроиды КНС высадились у древесных городов.'},
    {id: 'naboo', name: 'Набу', grid: 'O-17', region: 'mid', type: 'ocean', r: 0.6, major: true, control: {rep: 80},
      about: 'Родной мир Верховного канцлера Палпатина.'},
    {id: 'malastare', name: 'Маластар', grid: 'N-16', region: 'mid', type: 'rocky', r: 0.5, control: {rep: 80}},
    {id: 'bothawui', name: 'Ботавуй', aliases: ['Ботавуи'], grid: 'R-14', region: 'mid', type: 'forest', r: 0.58, control: {rep: 80}},
    {id: 'sluis-van', name: 'Слуис Ван', aliases: ['Слуис-Ван'], grid: 'M-17', region: 'mid', type: 'ocean', r: 0.56, da: -4, control: {rep: 80}},
    {id: 'rodia', name: 'Родия', grid: 'R-16', region: 'mid', type: 'swamp', r: 0.6, da: -6, major: true, control: {rep: 50, cis: 50},
      about: 'Родианцы колеблются между Сенатом и щедрыми обещаниями КНС.'},
    {id: 'toydaria', name: 'Тойдария', grid: 'S-12', region: 'mid', type: 'swamp', r: 0.57, da: 4},
    // Внешнее Кольцо
    {id: 'nal-hutta', name: 'Нал Хатта', aliases: ['Нал-Хатта'], grid: 'S-12', region: 'outer', type: 'swamp', r: 0.69, da: -3, major: true, label: 'left',
      about: 'Столица хаттов. Нейтральна — пока за нейтралитет хорошо платят.'},
    {id: 'mandalore', name: 'Мандалор', grid: 'O-7', region: 'outer', type: 'rocky', r: 0.7, major: true,
      about: 'Нейтральная система во главе с герцогиней Сатин. Под угрозой «Дозор Смерти».'},
    {id: 'concord-dawn', name: 'Конкорд Доун', grid: 'O-7', region: 'outer', type: 'rocky', r: 0.8, da: -6},
    {id: 'taris', name: 'Тарис', grid: 'K-6', region: 'outer', type: 'urban', r: 0.72},
    {id: 'dantooine', name: 'Дантуин', grid: 'L-4', region: 'outer', type: 'forest', r: 0.84},
    {id: 'mygeeto', name: 'Майгито', aliases: ['Мигито'], grid: 'I-4', region: 'outer', type: 'ice', r: 0.88, control: {cis: 80}},
    {id: 'carlac', name: 'Карлак', grid: 'P-4', region: 'outer', type: 'ice', r: 0.9},
    {id: 'yavin-4', name: 'Явин 4', aliases: ['Явин-4', 'Явин IV'], grid: 'P-6', region: 'outer', type: 'forest', r: 0.8},
    {id: 'dathomir', name: 'Датомир', grid: 'O-5', region: 'outer', type: 'dark', r: 0.74},
    {id: 'felucia', name: 'Фелуция', aliases: ['Фелусия'], grid: 'R-6', region: 'outer', type: 'swamp', r: 0.78, control: {cis: 80}},
    {id: 'florrum', name: 'Флоррум', grid: 'Q-5', region: 'outer', type: 'desert', r: 0.92},
    {id: 'lothal', name: 'Лотал', grid: 'S-7', region: 'outer', type: 'rocky', r: 0.86, control: {rep: 80}},
    {id: 'mon-cala', name: 'Мон-Кала', aliases: ['Мон-Каламари', 'Дак'], grid: 'U-6', region: 'outer', type: 'ocean', r: 0.9, control: {rep: 50, cis: 50}},
    {id: 'milliniar', name: 'Милиниар', grid: 'T-8', region: 'outer', type: 'forest', r: 0.72},
    {id: 'kessel', name: 'Кессель', grid: 'T-10', region: 'outer', type: 'dark', r: 0.82},
    {id: 'zygerria', name: 'Зайгеррия', grid: 'S-11', region: 'outer', type: 'desert', r: 0.9},
    {id: 'teth', name: 'Тет', grid: 'T-12', region: 'outer', type: 'forest', r: 0.78, control: {rep: 50, cis: 50}},
    {id: 'saleucami', name: 'Салукемай', aliases: ['Салукамай'], grid: 'R-15', region: 'outer', type: 'rocky', r: 0.7, control: {rep: 50, cis: 50}},
    {id: 'kamino', name: 'Камино', grid: 'S-15', region: 'outer', type: 'ocean', r: 0.86, major: true, control: {rep: 80},
      about: 'Клонировочные комплексы каминоанцев — сердце армии Республики.'},
    {id: 'scarif', name: 'Скариф', grid: 'T-16', region: 'outer', type: 'ocean', r: 0.93, control: {rep: 80}},
    {id: 'geonosis', name: 'Джеонозис', aliases: ['Геонозис'], grid: 'R-16', region: 'outer', type: 'desert', r: 0.75, da: 7, major: true, label: 'left', control: {cis: 80},
      about: 'Литейные цеха дроидов. Здесь началась Война клонов.'},
    {id: 'tatooine', name: 'Татуин', grid: 'R-16', region: 'outer', type: 'desert', r: 0.86, major: true,
      about: 'Пустынный мир под властью хаттов, вдали от фронта.'},
    {id: 'ryloth', name: 'Рилот', grid: 'R-17', region: 'outer', type: 'desert', r: 0.8, da: -5, control: {rep: 50, cis: 50},
      about: 'Твилеки сопротивляются оккупации КНС, Республика высаживает десант.'},
    {id: 'christophsis', name: 'Кристофсис', grid: 'S-17', region: 'outer', type: 'crystal', r: 0.71, control: {rep: 50, cis: 50},
      about: 'Кристальные города в осаде — блокада КНС против 501-го легиона.'},
    {id: 'abafar', name: 'Абафар', grid: 'R-19', region: 'outer', type: 'desert', r: 0.92},
    {id: 'pantora', name: 'Пантора', grid: 'P-17', region: 'outer', type: 'ice', r: 0.83, control: {rep: 80}},
    {id: 'utapau', name: 'Утапау', grid: 'N-19', region: 'outer', type: 'rocky', r: 0.88},
    {id: 'sullust', name: 'Салласт', grid: 'M-17', region: 'outer', type: 'volcano', r: 0.69, da: 3, control: {cis: 80}},
    {id: 'eriadu', name: 'Эриаду', grid: 'M-18', region: 'outer', type: 'urban', r: 0.8, major: true, control: {rep: 80},
      about: 'Промышленная столица Сесвенны, опора Республики во Внешнем Кольце.'},
    {id: 'mustafar', name: 'Мустафар', grid: 'L-19', region: 'outer', type: 'volcano', r: 0.9, major: true,
      about: 'Огненный мир добычи. Ходят слухи о тайном убежище руководства КНС.'},
    {id: 'polis-massa', name: 'Полис Масса', aliases: ['Полис-Масса'], grid: 'L-19', region: 'outer', type: 'rocky', r: 0.78, da: 6},
    {id: 'bespin', name: 'Беспин', grid: 'K-18', region: 'outer', type: 'gas', r: 0.76, major: true,
      about: 'Облачные города и добыча тибанна-газа для бластеров.'},
    {id: 'hoth', name: 'Хот', grid: 'K-18', region: 'outer', type: 'ice', r: 0.9, da: -3},
    {id: 'endor', name: 'Эндор', grid: 'H-16', region: 'outer', type: 'forest', r: 0.88},
    {id: 'lola-sayu', name: 'Лола Сайю', grid: 'I-14', region: 'outer', type: 'rocky', r: 0.78, control: {cis: 80},
      about: 'Тюрьма «Цитадель» — неприступная крепость сепаратистов.'},
    // Миры конца войны
    {id: 'raxus', name: 'Раксус', aliases: ['Раксус Прайм', 'Раксус Секундус'], region: 'outer', type: 'urban', a: 283, r: 0.88, major: true, control: {cis: 80},
      about: 'Столица Конфедерации Независимых Систем, здесь заседает Сепаратистский парламент.'},
    {id: 'serenno', name: 'Серенно', region: 'outer', type: 'forest', a: 276, r: 0.76, control: {cis: 80},
      about: 'Родной мир графа Дуку.'},
    {id: 'hypori', name: 'Хайпори', aliases: ['Гипори'], region: 'outer', type: 'rocky', a: 226, r: 0.88, control: {cis: 80}},
    {id: 'muunilinst', name: 'Муунилинст', aliases: ['Мунилинст'], region: 'outer', type: 'urban', a: 221, r: 0.74, control: {rep: 80},
      about: 'Финансовое сердце Банковского клана, отбито Республикой.'},
    {id: 'murkhana', name: 'Мурхана', aliases: ['Муркхана'], region: 'outer', type: 'ocean', a: 116, r: 0.9, control: {cis: 80},
      about: 'Крепость Корпоративного альянса.'},
    {id: 'boz-pity', name: 'Боз Пити', aliases: ['Боз-Пити'], region: 'outer', type: 'rocky', a: 111, r: 0.71, control: {rep: 50, cis: 50}},
    {id: 'jabiim', name: 'Джабиим', aliases: ['Джабим'], region: 'outer', type: 'swamp', a: 66, r: 0.76, control: {rep: 50, cis: 50}},
    {id: 'dagobah', name: 'Дагоба', grid: 'M-19', region: 'outer', type: 'swamp', a: 80, r: 0.93},
    // Неизведанные Регионы
    {id: 'ilum', name: 'Илум', type: 'ice', region: 'unknown', a: 168, r: 0.6, control: {rep: 80}, about: 'Пещеры кайбер-кристаллов для световых мечей джедаев.'},
    {id: 'lehon', name: 'Лехон', type: 'ocean', region: 'unknown', a: 178, r: 0.76},
    {id: 'xilla', name: 'Ксилла', type: 'ice', region: 'unknown', a: 206, r: 0.52},
    {id: 'ahch-to', name: 'Ак-То', aliases: ['Ак То'], type: 'ocean', region: 'unknown', a: 198, r: 0.7},
    {id: 'mortis', name: 'Мортис', type: 'dark', region: 'unknown', a: 157, r: 0.82},
    {id: 'exegol', name: 'Экзегол', type: 'dark', region: 'unknown', a: 186, r: 0.88}
  ],
  // Гиперпространственные маршруты: системы по порядку.
  routes: [
    {id: 'corellian-run', name: 'Кореллианский Путь', color: '#ffd166', path: ['coruscant', 'corellia', 'fondor', 'malastare', 'saleucami', 'rodia', 'christophsis', 'ryloth', 'tatooine']},
    {id: 'perlemian', name: 'Перлемианский Торговый Путь', color: '#06d6a0', path: ['coruscant', 'chandrila', 'alderaan', 'balmorra', 'mandalore', 'felucia', 'lothal']},
    {id: 'hydian', name: 'Гидианский Путь', color: '#ef8fff', path: ['dantooine', 'taris', 'ord-mantell', 'brentaal', 'anaxes', 'devaron', 'sluis-van', 'eriadu', 'bespin', 'hoth']},
    {id: 'trade-spine', name: 'Кореллианский Торговый Хребет', color: '#7bdff2', path: ['corellia', 'onderon', 'naboo', 'pantora', 'abafar']},
    {id: 'rimma', name: 'Маршрут Римма', color: '#ff9f1c', path: ['kuat', 'carida', 'bothawui', 'kamino', 'scarif']},
    {id: 'triellus', name: 'Торговый путь Триэллус', color: '#c3f73a', path: ['kashyyyk', 'kessel', 'toydaria', 'nal-hutta', 'teth', 'geonosis']}
  ],
  // Версия КНС (map-cis.html): те же планеты и проценты, свой заголовок, цвета сторон («свои» — красные) и бегущая строка.
  sides: {
    cis: {
      title: 'Звёздная карта Конфедерации',
      subtitle: 'Война за независимость · сводка Свободного ГолоНета',
      factions: {
        cis: {name: 'Конфедерация', short: 'КНС', color: '#ff3b4a'},
        rep: {name: 'Республика', short: 'РЕП', color: '#5b86ff'}
      },
      status: {cis: 'Свободная система Конфедерации', rep: 'Под пятой Республики', contested: 'Идут бои за свободу', none: 'Нейтралитет'},
      ticker: [
        ['ФРОНТ', 'Флот Конфедерации удерживает подступы к Утапау — крейсеры Республики отходят.'],
        ['ФРОНТ', 'Защитники Фелуции отбили третью высадку клонов.'],
        ['ФРОНТ', 'Майгито стоит: Межгалактический банковский клан обещает новые батальоны дроидов.'],
        ['ПАРЛАМЕНТ', 'Сепаратистский парламент на Раксусе принял закон о защите свободной торговли.'],
        ['ПАРЛАМЕНТ', 'Сенаторы Конфедерации: «Канцлер Палпатин ведёт Республику к диктатуре».'],
        ['ЭКОНОМИКА', 'Литейные цеха Джеонозиса и Скако перевыполнили план по выпуску дроидов.'],
        ['ЭКОНОМИКА', 'Торговая Федерация открыла новые маршруты снабжения для свободных систем.'],
        ['ПЕРЕХВАТ', 'Перехвачено: Сенат Республики снова продлил чрезвычайные полномочия Канцлера.'],
        ['ПЕРЕХВАТ', 'Перехвачено: клоны на Кашиике жалуются на нехватку подкреплений.'],
        ['СВОБОДА', 'Ещё три системы Внешнего Кольца отказались платить военный налог Корусанту.'],
        ['СВОБОДА', 'Граждане Конфедерации собирают помощь беженцам с осаждённых миров.'],
        ['ГОЛОНЕТ', 'Свободный ГолоНет на связи. Не верьте сводкам Корусанта.']
      ]
    }
  },
  // Бегущая строка «ХолоНет».
  ticker: [
    ['ВОЙНА', 'Клоны 501-го легиона удерживают кристальные кварталы Кристофсиса третьи сутки.'],
    ['ВОЙНА', 'Дроиды КНС отброшены от древесных городов Кашиика, бои идут на побережье.'],
    ['ВОЙНА', 'Блокада Рилота прорвана: транспорты с продовольствием идут к Лессу.'],
    ['ПОЛИТИКА', 'Сенат обсуждает новый военный бюджет — делегаты Внешнего Кольца требуют защиты.'],
    ['ПОЛИТИКА', 'Мандалор подтвердил нейтралитет и закрыл свои верфи для обеих сторон.'],
    ['ЭКОНОМИКА', 'Тибанна-газ с Беспина подорожал — бластеры в дефиците на всех фронтах.'],
    ['ЭКОНОМИКА', 'Хатты подняли пошлины за проход через свои сектора.'],
    ['ВЕРФИ', 'Куат спустил на воду новую серию «Венаторов».'],
    ['ВЕРФИ', 'Литейные цеха Джеонозиса снова выпускают дроидов-суперсолдат.'],
    ['СЕКТОР', 'Шторм в гиперпространстве закрыл часть Кореллианского Пути.'],
    ['СЕКТОР', 'Беженцы с осаждённых миров прибывают на Корусант.'],
    ['ХОЛОНЕТ', 'Камино усилил оборону клонировочных комплексов.']
  ]
};
