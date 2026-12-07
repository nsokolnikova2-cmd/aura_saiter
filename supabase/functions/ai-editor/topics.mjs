// Editorial inspiration, not established facts or a replacement for the world's canon.
export const TOPICS = Object.freeze([
 {id:'speeder-racing',label:'Гонки и пилотаж',seed:'Любительский заезд спидеров на закрытой трассе: новые участники, безопасный маршрут и неожиданный победитель.',imageQuery:'motor racing circuit'},
 {id:'local-sport',label:'Местный спорт',seed:'Межрайонный турнир по гравболу: соперничество небольших команд и реакция болельщиков.',imageQuery:'stadium architecture'},
 {id:'music-festivals',label:'Музыка и фестивали',seed:'Вечер живой музыки на городской площади: необычные инструменты и новые исполнители.',imageQuery:'concert stage lighting'},
 {id:'holocinema',label:'Голокино и театр',seed:'Премьера камерного голоспектакля: как артисты используют декорации и чем постановка удивила зрителей.',imageQuery:'theatre stage lighting'},
 {id:'food-markets',label:'Кухня и рынки',seed:'Ночной гастрономический рынок: сезонное блюдо, местные повара и встреча разных кулинарных традиций.',imageQuery:'night market food'},
 {id:'urban-gardens',label:'Сады и городская природа',seed:'Открытие общественной оранжереи с необычными растениями и вечерними экскурсиями.',imageQuery:'botanical garden greenhouse'},
 {id:'astronomy',label:'Астрономия и небо',seed:'Открытый вечер в обсерватории: жители наблюдают редкое, но безопасное небесное явление.',imageQuery:'astronomical observatory telescope'},
 {id:'civil-medicine',label:'Гражданская медицина',seed:'Выездная диагностика и обучение первой помощи: работа медиков без чудесных исцелений и крупных открытий канона.',imageQuery:'medical laboratory equipment'},
 {id:'everyday-droids',label:'Дроиды в повседневной жизни',seed:'Выставка полезных бытовых дроидов: ремонтные мастерские показывают практичные доработки.',imageQuery:'service robot exhibition'},
 {id:'city-transport',label:'Городской транспорт',seed:'Пробный маршрут между жилыми уровнями: удобство пересадок и впечатления первых пассажиров.',imageQuery:'urban railway station'},
 {id:'infrastructure',label:'Инфраструктура и благоустройство',seed:'Ремонт пешеходного перехода или освещения: небольшое изменение, заметно облегчившее жизнь квартала.',imageQuery:'pedestrian bridge architecture'},
 {id:'spaceport-life',label:'Жизнь космопортов',seed:'День открытых дверей в гражданском ангаре: техники рассказывают о повседневной работе и безопасности.',imageQuery:'aircraft hangar interior'},
 {id:'museums-history',label:'Музеи и локальная история',seed:'Небольшая выставка истории поселения: семейные архивы, ремесленные вещи и воспоминания жителей без переписывания канона.',imageQuery:'archaeology museum exhibition'},
 {id:'education',label:'Образование и молодые специалисты',seed:'Ученики технического кружка представляют полезный районный проект и объясняют, как он устроен.',imageQuery:'science education workshop'},
 {id:'recycling',label:'Экология и переработка',seed:'Мастерская повторного использования деталей: как из списанного оборудования делают полезные вещи.',imageQuery:'electronic waste recycling'},
 {id:'planet-weather',label:'Погода и природные явления',seed:'Сезонное свечение неба или необычный туман: наблюдения местных служб и советы жителям без глобальной катастрофы.',imageQuery:'aurora landscape'},
 {id:'hydroponics',label:'Фермы и гидропоника',seed:'Новый цикл урожая на небольшой гидропонной ферме: работа агрономов и поставки на местный рынок.',imageQuery:'hydroponic greenhouse'},
 {id:'holonet-culture',label:'Голонет и цифровая культура',seed:'Местная головыставка или общественная трансляция: творческие форматы, зрители и правила общения.',imageQuery:'digital art installation'},
 {id:'volunteers',label:'Волонтёры и помощь соседям',seed:'Жители вместе обустраивают общественное пространство или помогают соседнему кварталу после бытовой неполадки.',imageQuery:'community garden volunteers'},
 {id:'craft-technology',label:'Ремёсла и малые технологии',seed:'Ярмарка мастерских: необычный инструмент, ручная работа и полезное изобретение без изменения баланса сил Галактики.',imageQuery:'engineering workshop tools'}
]);

export function topicById(id){return TOPICS.find(t=>t.id===id);}

export function selectTopic(job){
 // Pick on the server; no extra model call and no instructions taken from archive text.
 const parsed=Date.parse(String(job.date||job.today||'2000-01-01')+'T12:00:00Z');
 const day=Number.isFinite(parsed)?Math.floor(parsed/86400000):0;
 if(String(job.notes||'').trim())return {id:'editorial-brief',label:'Задача редактора',mode:'brief',seed:'Следуй задаче редактора. Банк тем не ограничивает явно указанное событие.'};
 // Roughly one fifth of dates are deliberately open-ended, not restricted to the bank.
 if(((day%5)+5)%5===0)return {id:'original',label:'Собственная тема редакции',mode:'original',seed:'Сам придумай новое малое событие за пределами типовых примеров банка. Не повторяй архив и соседние выпуски. Банк — только ориентир разнообразия.'};
 const used=new Map();
 for(const row of [...(job.archive||[]),...(job.plan||[])]){
  const id=row.topicId||row.body?.topicId;
  if(topicById(id))used.set(id,(used.get(id)||0)+1);
 }
 const offset=((day+Number(job.item?.failures||0))%TOPICS.length+TOPICS.length)%TOPICS.length;
 const ranked=Array.from({length:TOPICS.length},(_,n)=>TOPICS[(n+offset)%TOPICS.length]);
 ranked.sort((a,b)=>(used.get(a.id)||0)-(used.get(b.id)||0));
 return {...ranked[0],mode:'bank'};
}
