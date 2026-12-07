"""Refresh exact standalone deployment blocks after build:ai-function and SQL generation.
Run from repository root; never substitute partial code into an existing bundle.
"""
from pathlib import Path
import re


def replace_block(guide, language, artifact, fence='```'):
    text = guide.read_text()
    pattern = re.escape(fence) + language + r'\n.*?\n' + re.escape(fence) + r'(?=\n|$)'
    blocks = list(re.finditer(pattern, text, re.S))
    if not blocks:
        raise ValueError(f'Missing {language} block in {guide}')
    block = blocks[-1]  # Earlier SQL may be a historical pause-only instruction.
    payload = fence + language + '\n' + Path(artifact).read_text().rstrip() + '\n' + fence
    guide.write_text(text[:block.start()] + payload + text[block.end():])


for name, sql in [
    ('UPDATE', 'ai-batch-upgrade.sql'),
    ('STARWARS', 'ai-starwars-upgrade.sql'),
    ('COVER-STORAGE', 'ai-cover-storage.sql'),
    ('DATABANK', 'ai-databank-upgrade.sql'),
    ('IMAGE-VARIETY', 'ai-image-variety.sql'),
    ('EDITOR-TOPICS', 'ai-editor-topics.sql'),
    ('BACKGROUND', 'ai-background.sql'),
]:
    guide = Path(f'cloud/AI-{name}.md')
    fence = '~~~~' if name in ('EDITOR-TOPICS', 'BACKGROUND') else '```'
    replace_block(guide, 'sql', f'cloud/{sql}', fence)
    replace_block(guide, 'typescript', 'cloud/ai-editor.ts', fence)
