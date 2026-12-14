#!/usr/bin/env python3
"""Single-file Edge Function for the Supabase dashboard editor: cloud/news-bot.ts."""
import pathlib, re
root = pathlib.Path(__file__).resolve().parent.parent
handler = (root / 'supabase/functions/news-bot/handler.mjs').read_text()
index = (root / 'supabase/functions/news-bot/index.ts').read_text()
body = re.sub(r'^export (async function|function|const) ', r'\1 ', handler, flags=re.M)
entry = '\n'.join(line for line in index.splitlines() if not line.startswith('import '))
text = ('// Бот новостей «Голос Корусанта» → Discord. Вставьте ВЕСЬ этот файл в index.ts функции news-bot.\n'
        '// Собрано из supabase/functions/news-bot (scripts/build-news-bot.py). Не редактируйте вручную.\n'
        + body.rstrip() + '\n\n' + entry.strip() + '\n')
(root / 'cloud/news-bot.ts').write_text(text)
print('ok')
