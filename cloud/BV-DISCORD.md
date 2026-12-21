# Боевые вылеты из Discord → черновики новостей (обновление 91)

Бот **только читает** два канала Discord:

* **«инфа о БВ»** (например `#ивент_мероприятия`) — сводка перед вылетом: операция, планета, обстановка, задачи;
* **«итоги БВ»** (например `#вылеты`) — итог по пунктам `[1]…[10]` или `1.…10.`: дата и номер, операция, кто вёл,
  командование, участники, противник, итог, потери, планета, примечание.

По каждому новому итогу ИИ пишет **черновик**:

* «Голос Корусанта» — в ИИ-редакцию (`ai.html` → черновики, раздел «Армия»);
* «Вестник КНС» — черновик на сайте КНС (`signal.html` → Редакция) — та же операция глазами Конфедерации.

Сводку к итогу бот находит сам: по названию операции, а если его нет — по планете.
**Ничего не публикуется само, никого не пингует, в Discord бот ничего не пишет.** Вебхуки не нужны.
Строки вне игры (`[NRP]`, «Проводящий», карта, пинги) в новость не попадают.
Итог берётся через 5 минут после последней правки (итоги часто дописывают). Итоги старше 3 суток пропускаются.
Если ИИ недоступен — черновик собирается по шаблону из пунктов итога.

## 1. Бот в Discord (≈3 минуты)

1. Откройте <https://discord.com/developers/applications> → **New Application** → имя, например «Сводки БВ» → Create.
2. Слева **Bot**:
   * **Reset Token** → **Copy** — это ключ бота. Никому не показывайте и не пишите в чат.
   * Включите **Message Content Intent** (без него Discord отдаёт сообщения без текста) → Save Changes.
   * **Public Bot** можно выключить — тогда добавить бота сможете только вы.
3. Слева **OAuth2** → **URL Generator**: в Scopes отметьте **bot**, в Bot Permissions — **View Channels** и
   **Read Message History** (больше ничего). Скопируйте ссылку внизу, откройте её, выберите **тестовый сервер** → Авторизовать.
4. Если каналы закрытые — в настройках каждого из двух каналов → Права → добавьте бота и разрешите
   «Просмотр канала» и «Читать историю сообщений».
5. ID каналов: Discord → Настройки → Расширенные → **Режим разработчика** (вкл). Правый клик по каналу →
   **Копировать ID канала** — для обоих каналов.

## 2. Supabase (≈3 минуты)

1. **Edge Functions → Secrets → Add new secret**: имя `DISCORD_BOT_TOKEN`, значение — ключ бота из шага 1.2.
   (Секреты ИИ `CLOUDFLARE_AI_*` уже есть у ИИ-редакции — новых не нужно.)
2. **Edge Functions → Deploy a new function** → имя `bv-reader` → вставьте **весь**
   [`cloud/bv-reader.ts`](https://raw.githubusercontent.com/nsokolnikova2-cmd/aura_saiter/main/cloud/bv-reader.ts) в `index.ts` → Deploy.
   В настройках функции выключите **Verify JWT** (как у `galaxy-ai`): функцию будит сама база своим ключом.
3. **SQL Editor** → вставьте **весь** [`cloud/bv.sql`](https://raw.githubusercontent.com/nsokolnikova2-cmd/aura_saiter/main/cloud/bv.sql).
   В самом низу впишите ID каналов между кавычками:
   ```sql
   briefing_channel=coalesce(nullif('ID канала «инфа о БВ»',''),briefing_channel),
   result_channel=coalesce(nullif('ID канала «итоги БВ»',''),result_channel)
   ```
   → **Run**. В конце — табличка «боевые вылеты».

## 3. Проверка

Напишите в тестовом канале сводку и итог (как обычно), подождите 5–8 минут и откройте ИИ-редакцию → черновики.
Состояние бота — в SQL Editor:

```sql
select voc_private.bv_status();
```

Там видно, сколько сообщений прочитано, сколько черновиков сделано и последняя ошибка понятными словами
(неверный ключ, нет доступа к каналу, выключен Message Content Intent и т.п.).

## Команды

```sql
-- поменять каналы (например, с тестового сервера на основной — бота нужно добавить и туда)
update voc_private.bv_config set briefing_channel='ID', result_channel='ID' where id=1;
-- пауза / включить
update voc_private.bv_config set enabled=false where id=1;
update voc_private.bv_config set enabled=true where id=1;
-- только «Голос» (без черновиков КНС) / только КНС
update voc_private.bv_config set site_cis=false where id=1;
update voc_private.bv_config set site_voc=false where id=1;
-- сколько минут ждать правок итога (по умолчанию 5)
update voc_private.bv_config set delay_minutes=10 where id=1;
```

## Для разработчика

* `supabase/functions/bv-reader/handler.mjs` — чтение Discord (`GET /channels/{id}/messages`, только чтение),
  разбор итогов и сводок, ИИ и шаблон. `cloud/bv-reader.ts` собирается `python3 scripts/build-news-bot.py`.
* `cloud/bv.sql` — `voc_private.bv_config`, `voc_private.bv_messages`, RPC `voc_bv` (только service_role + ключ),
  черновики: `voc_private.ai_items` (assistant, draft) и `public.voc_shadow_posts` (status draft), будильник `voc-bv` раз в 3 минуты.
* Тесты: `tests/bv.test.js`.
