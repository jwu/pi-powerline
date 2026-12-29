"""Run `uv run scripts/gallery.py` with Bun and Fira Mono Nerd Font Mono installed."""
# /// script
# dependencies = ["pillow>=11"]
# ///

import json
import os
from pathlib import Path
import re
import subprocess

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
FONTS = Path(os.environ.get('GALLERY_FONTS', Path.home() / 'Library/Fonts'))
FACES = [ImageFont.truetype(FONTS / f'FiraMonoNerdFontMono-{weight}.otf', 30)
         for weight in ('Regular', 'Bold')]
COLS, CELL, LINE = 80, 18, 42
SCENES = {
  'aurora': ('#191b30', '#e1e5ff', 'Add a regression test for narrow terminals.'),
  'paper': ('#faf7ef', '#303746', 'Explain how project settings override global defaults.'),
  'ember': ('#261c21', '#ffeddc', 'Show the diff before updating the snapshots.'),
  'lagoon': ('#0e2330', '#d5edf7', 'Check the footer at 60, 80 and 120 columns.'),
}

# Use the extension for layout, truncation, ANSI styling and prompt validation.
RENDER = r"""
import { editorGlyph, renderRow } from './extensions/layout.ts';
const values = {
  model: 'Claude Sonnet 4.5', folder: 'pi-powerline', cwd: '/home/sam/dev/pi-powerline',
  branch: 'main', thinking: 'high', mode: 'INSERT', context: '42.5%/200k',
  bar: '████░░░░░░', input: '↑12k', output: '↓3.4k', cacheRead: 'R87k',
  cost: '$0.114', mcp: 'MCP 3/3',
};
const { layout } = await Bun.file(`examples/${process.argv[1]}.json`).json();
const row = name => renderRow(name, Number(process.argv[2]), layout, values);
const prompt = editorGlyph(layout.prompt, layout.promptColor, '❯', s => s);
console.log(JSON.stringify([row('top'), prompt + ' ' + process.argv[3] + '█',
                            row('bottom'), row('footer')]));
"""


def cells(line, default):
  """Decode the renderer's SGR subset for these single-cell examples."""
  fg, bg, bold = default, None, False
  for part in re.split(r'(\x1b\[[0-9;]+m)', line):
    if not part.startswith('\x1b'):
      for char in part:
        yield char, fg, bg, bold
      continue
    codes = iter(map(int, part[2:-1].split(';')))
    for code in codes:
      if code == 0:
        fg, bg, bold = default, None, False
      elif code == 1:
        bold = True
      elif code in (38, 48) and next(codes) == 2:
        rgb = tuple(next(codes) for _ in range(3))
        if code == 38:
          fg = rgb
        else:
          bg = rgb
      else:
        raise ValueError(part)


for name, (background, foreground, message) in SCENES.items():
  rows = json.loads(subprocess.check_output(
    ['bun', '-e', RENDER, name, str(COLS), message], cwd=ROOT))
  image = Image.new('RGB', ((COLS + 2) * CELL, 5 * LINE), background)
  draw = ImageDraw.Draw(image)
  for index, row in enumerate(rows):
    line = list(cells(row, foreground))
    assert len(line) == COLS or (index == 1 and len(line) < COLS), row
    y = LINE // 2 + index * LINE
    for column, (char, fg, bg, bold) in enumerate(line, 1):
      x = column * CELL
      box = (x, y, x + CELL - 1, y + LINE - 1)
      if bg:
        draw.rectangle(box, bg)
      if char == '─':
        draw.rectangle((x, y + 20, x + CELL - 1, y + 21), fg)
      elif char == '█':
        draw.rectangle(box, fg)
      elif char in '░│':
        # Terminals stretch block and Powerline glyphs to cover the cell.
        mask = FACES[0].getmask(char, mode='L')
        tile = Image.frombytes('L', mask.size, bytes(mask))
        tile = tile.resize((CELL, LINE))
        if char in '':
          edge = 0 if char in '' else CELL - 1
          ImageDraw.Draw(tile).line((edge, 0, edge, LINE - 1), fill=255)
        image.paste(fg, (x, y, x + CELL, y + LINE), tile)
      else:
        draw.text((x, y + 32), char, font=FACES[bold], fill=fg, anchor='ls')
  image.save(ROOT / 'assets' / f'{name}.png')
