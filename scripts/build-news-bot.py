#!/usr/bin/env python3
"""Single-file Edge Functions for the Supabase dashboard editor: cloud/news-bot.ts, cloud/shadow-ai.ts, cloud/shadow-bot.ts."""
import pathlib, re
root = pathlib.Path(__file__).resolve().parent.parent
BUNDLES = [
    ('news-bot', 'cloud/news-bot.ts', 'Бот новостей «Голос Корусанта» → Discord. Вставьте ВЕСЬ этот файл в index.ts функции news-bot.'),
    ('shadow-ai', 'cloud/shadow-ai.ts', 'ИИ «Вестника Независимых Систем» (сайт КНС). Вставьте ВЕСЬ этот файл в index.ts функции shadow-ai.'),
    ('galaxy-ai', 'cloud/galaxy-ai.ts', 'ИИ карты Галактики (map.html): угадывает планету, только если в новости её нет ни в рубрике, ни в тексте. Новых планет не добавляет. Вставьте ВЕСЬ этот файл в index.ts функции galaxy-ai.'),
    ('bv-reader', 'cloud/bv-reader.ts', 'Боевые вылеты из Discord → черновики новостей. Бот только читает два канала. Вставьте ВЕСЬ этот файл в index.ts функции bv-reader.'),
    ('shadow-bot', 'cloud/shadow-bot.ts', 'Бот КНС «Вестник Независимых Систем» → Discord. Вставьте ВЕСЬ этот файл в index.ts функции shadow-bot.'),
]
for name, target, title in BUNDLES:
    handler = (root / f'supabase/functions/{name}/handler.mjs').read_text()
    index = (root / f'supabase/functions/{name}/index.ts').read_text()
    body = re.sub(r'^export (async function|function|const) ', r'\1 ', handler, flags=re.M)
    entry = '\n'.join(line for line in index.splitlines() if not line.startswith('import '))
    text = (f'// {title}\n'
            f'// Собрано из supabase/functions/{name} (scripts/build-news-bot.py). Не редактируйте вручную.\n'
            + body.rstrip() + '\n\n' + entry.strip() + '\n')
    (root / target).write_text(text)
print('ok')
