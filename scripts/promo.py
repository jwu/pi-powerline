# /// script
# dependencies = ["pillow>=11"]
# ///
"""Run uv run scripts/promo.py after regenerating the gallery on macOS."""
from pathlib import Path
from glob import glob
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'assets'
OUT.mkdir(exist_ok=True)
FONT = '/System/Library/Fonts/HelveticaNeue.ttc'
MONO = Path.home() / 'Library/Fonts/FiraMonoNerdFontMono-Regular.otf'
SC = glob('/System/Library/AssetsV2/com_apple_MobileAsset_Font*/*/AssetData/PingFang.ttc')[0]
INK, PAPER = '#13152a', '#f3f1ea'
COLORS = ['#bb9bff', '#84b9ff', '#73e3ca', '#ffa482']
NAMES = ['Aurora', 'Ember', 'Lagoon', 'Paper']


def text(x, y, msg, size, color=INK, font=FONT, index=1, anchor='lt'):
    face = ImageFont.truetype(font, size, index=index)
    draw.text((x, y), msg, font=face, fill=color, anchor=anchor)


def logo(x, y, w):
    for i, c in enumerate(COLORS):
        a = x + w*i
        draw.polygon([(a,y),(a+w-5,y),(a+w+7,y+20),(a+w-5,y+40),(a,y+40),(a+12,y+20)],c)


def terminal(name, x, y, width):
    src = Image.open(ROOT / 'assets' / (name.lower()+'.png')).convert('RGB')
    h = round(src.height * width / src.width)
    image.paste(src.resize((width,h),Image.Resampling.LANCZOS),(x,y))
    return h


image = Image.new('RGB',(1280,640),PAPER)
draw = ImageDraw.Draw(image)
text(72,56,'pi-powerline',87)
logo(986,76,54)
text(76,164,'Six places to put your model, branch and token counts.',36,index=0)
terminal('Aurora',76,240,1128)
draw.line((76,461,1204,461),'#bfbeb7',2)
text(76,514,'$ pi install npm:pi-powerline',32,font=MONO,index=0)
text(1204,517,'github.com/jwu/pi-powerline',25,'#565767',MONO,0,'rt')
image.save(OUT / 'social.png',optimize=True)

image = Image.new('RGB',(1080,1350),INK)
draw = ImageDraw.Draw(image)
logo(56,58,33)
text(225,61,'pi-powerline',38,PAPER)
text(1024,66,'PI  /  TUI',24,COLORS[2],MONO,0,'rt')
text(54,148,'把 Pi 输入框变成你的状态栏',68,PAPER,SC,11)
text(56,251,'输入框上沿、下沿和页脚，左右两侧都能自由搭配。',32,'#c0c0d1',SC,3)
for i, name in enumerate(NAMES):
    y = 345 + 224*i
    text(56,y,f'0{i+1}  {name.upper()}',25,COLORS[[0,3,2,1][i]],MONO,0)
    text(1024,y,'/powerline preview:'+name.lower(),23,'#abaabc',MONO,0,'rt')
    terminal(name,56,y+41,968)
text(56,1264,'github.com/jwu/pi-powerline',26,PAPER,MONO,0)
image.save(OUT / 'gallery-zh.png',optimize=True)

frames=[]
for i,name in enumerate(NAMES):
    image = Image.new('RGB',(1080,420),PAPER)
    draw = ImageDraw.Draw(image)
    text(42,35,'pi-powerline',42)
    text(1038,46,f'{name}   /   0{i+1}',27,INK,MONO,0,'rt')
    terminal(name,42,118,996)
    text(42,324,'/powerline preview:'+name.lower(),29,INK,MONO,0)
    for j in range(4):
        x = 864 + 45*j
        draw.rectangle((x,332,x+36,342),INK if i==j else '#d0cdc7')
    frames.append(image)
frames[0].save(OUT / 'themes.gif',save_all=True,append_images=frames[1:],duration=2400,loop=0,disposal=2)
