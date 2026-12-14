# Бот новостей в Discord

Опубликовали пост на сайте — через ~20–40 секунд в выбранном текстовом канале Discord
(например, «Лор сервера») появляется карточка: заголовок-ссылка, лид, обложка, раздел и метка,
автор и время. Исправили заголовок, лид или обложку — **это же сообщение** обновляется
(без повторного пинга). Удалили пост — сообщение удаляется.

- **Сайт не меняется.** Всё работает в Supabase: база замечает изменения постов и ставит их в очередь,
  раз в 20 секунд функция `news-bot` отправляет их в Discord через вебхук канала.
- **Бесплатно** (тот же Supabase), блокировка Discord в России не мешает: Discord вызывают серверы Supabase.
- **Старые посты не рассылаются** — только опубликованные после установки.
- **Отложенные публикации** уходят в Discord, когда реально появятся на сайте.
- **@here** — только для постов с меткой «Горячая новость» (и только при первой отправке, не при правке).
- Правки текста статьи (абзацев) Discord не трогают — карточка показывает только заголовок, лид и обложку.
- Короткая задержка (~15 с) позволяет исправить опечатку сразу после публикации до отправки.
- Если сообщение удалили в Discord вручную — бот не публикует его повторно.
- Если Discord недоступен или просит подождать — бот повторит попытку позже, ничего не теряется.

## Установка (один раз, ~5 минут)

### 1. Вебхук канала в Discord
1. Discord → нужный канал (например, «Лор сервера») → ⚙️ **Настроить канал** → **Интеграции** → **Вебхуки** → **Новый вебхук**.
2. Имя и аватар можно не менять (бот подписывается как «Голос Корусанта» с логотипом сайта).
3. Нажмите **Копировать URL вебхука**. Адрес вида `https://discord.com/api/webhooks/…/…` — это пароль канала, никому его не показывайте.

### 2. SQL в Supabase
Supabase → **SQL Editor** → **New query** → вставьте весь файл
[`cloud/news-bot.sql`](https://raw.githubusercontent.com/nsokolnikova2-cmd/aura_saiter/main/cloud/news-bot.sql) → **Run**.
Внизу появится «бот новостей» с `"включён": true` и `"расписание": true`.
Повторный запуск безопасен.

### 3. Функция `news-bot`
1. Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Имя функции: **`news-bot`** (ровно так).
3. Удалите пример в `index.ts` и вставьте весь файл
   [`cloud/news-bot.ts`](https://raw.githubusercontent.com/nsokolnikova2-cmd/aura_saiter/main/cloud/news-bot.ts) → **Deploy function**.
4. В настройках функции (**Details** / **Settings**) выключите **Verify JWT** (Enforce JWT verification) → **Save**.
   Функция защищена собственным секретным ключом из базы, посторонние её вызвать не могут.

### 4. Секрет с адресом вебхука
Supabase → **Edge Functions** → **Secrets** (или Project Settings → Edge Functions → Secrets) → **Add new secret**:
- Name: `DISCORD_NEWS_WEBHOOK`
- Value: URL вебхука из шага 1 → **Save**.

### 5. Проверка
В SQL Editor выполните:
```sql
select voc_private.news_bot_ping();
```
Через ~20–40 секунд в канале появится «✅ Бот новостей «Голос Корусанта» подключён…» (его можно удалить). Состояние:
```sql
select voc_private.news_bot_status();
```
Там видно: сколько постов в очереди, сколько сообщений отправлено, последнюю ошибку и 10 последних событий.

## Управление
```sql
-- Пауза / включить снова
update voc_private.news_bot_config set enabled=false where id=1;
update voc_private.news_bot_config set enabled=true  where id=1;
-- @here для «Горячей новости» и «В центре внимания» / совсем без @here
update voc_private.news_bot_config set mention_priorities=array['urgent','important'] where id=1;
update voc_private.news_bot_config set mention_priorities='{}' where id=1;
-- Отправить в Discord старый пост (id из адреса ?post=…)
delete from voc_private.news_bot_messages where article_id='post-1';
insert into voc_private.news_bot_queue(article_id,action) values('post-1','upsert') on conflict (article_id) do nothing;
```
Сменить канал: создайте вебхук в новом канале и замените секрет `DISCORD_NEWS_WEBHOOK`
(уже отправленные сообщения в старом канале бот потом изменить/удалить не сможет).

Полностью убрать бота:
```sql
select cron.unschedule('voc-news-bot');
drop trigger if exists voc_news_bot_posts on public.voc_room;
```

## Частые ошибки (видны в `news_bot_status()`)
| Сообщение | Что сделать |
|---|---|
| «Секрет DISCORD_NEWS_WEBHOOK не задан…» | Шаг 4: проверьте имя секрета и что значение — полный URL вебхука. |
| «Вебхук Discord удалён или недействителен» | Вебхук удалили в Discord — создайте новый и обновите секрет. |
| Ошибок нет, но «в_очереди» растёт и ничего не приходит | Функция названа не `news-bot`, не задеплоена или не выключен Verify JWT (шаг 3). |
| «Discord: слишком много сообщений подряд» | Ничего — бот подождёт и отправит сам. |
