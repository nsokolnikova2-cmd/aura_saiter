#!/usr/bin/env python3
"""Builds docs/reader-editor-install.txt: ONE text to paste into Supabase SQL Editor."""
from pathlib import Path
root=Path(__file__).resolve().parent.parent
parts=[
 ('STEP 1/7: multi-option voting (repeatable)','cloud/polls-upgrade.sql'),
 ('STEP 2/7: subscriptions, "while you were away", rubrics/video events, per-article history (repeatable)','cloud/reader-editor-upgrade.sql'),
 ('STEP 3/7: "Связать с публикациями": manual storylines for all publication paths (repeatable)','cloud/post-links-upgrade.sql'),
 ('STEP 4/7: "Обращение в редакцию": site suggestions, bugs, questions; guests allowed (repeatable)','cloud/editorial-appeals.sql'),
 ('STEP 5/7: small saves: only changes are sent (fixes PACKET_TOO_LARGE on big sites; repeatable)','cloud/state-patch-upgrade.sql'),
 ('STEP 6/7: photos as files in Storage (voc-images): small fast site data, better photo quality (repeatable)','cloud/photo-storage-upgrade.sql'),
 ('STEP 7/7: AI draft formatting and polls (repeatable; needs the AI editor already installed)','cloud/ai-formatting-upgrade.sql'),
]
head='''-- ГОЛОС КОРУСАНТА · ЕДИНОЕ ОБНОВЛЕНИЕ (сборка 20261213-fast-photos-64)
-- Как установить: Supabase → SQL Editor → New query → вставить ВЕСЬ этот текст → Run.
-- Затем запустить обновление сайта (GitHub Actions → static.yml → Run workflow).
-- Повторный запуск безопасен. Аккаунты, персонажи, статьи, голоса и настройки сохраняются.
-- Шаг 7 требует установленного ИИ-редактора; шаги 1–6 от него не зависят.
-- Ничего не удаляется; ИИ, расписание, квоты и ключи не меняются.
'''
out=[head]
for title,path in parts:
    out.append('\n-- '+'='*70+'\n-- '+title+'\n-- source: '+path+'\n-- '+'='*70+'\n')
    out.append((root/path).read_text(encoding='utf-8').rstrip()+'\n')
(root/'docs/reader-editor-install.txt').write_text(''.join(out),encoding='utf-8')
print('ok')
