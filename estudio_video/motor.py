"""Montaje de fotografías completas, dedicatorias y música local."""
from functools import lru_cache
from pathlib import Path
import hashlib
import json
import math
import re
import subprocess
import tempfile

from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageOps, ImageEnhance, ImageStat
from arte import ASSETS, FPS, SIZE, W, H, score, landscape

INK = '#103b39'
GOLD = '#9b672b'
Image.MAX_IMAGE_PIXELS = 48000000


def sha(path):
    with open(path, 'rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def photo(path):
    try:
        with Image.open(path, formats=['JPEG','PNG','WEBP','AVIF','HEIF']) as src:
            if src.width * src.height > Image.MAX_IMAGE_PIXELS or getattr(src, 'is_animated', False):
                raise ValueError('Usa fotos fijas de hasta 48 megapíxeles.')
            src.draft('RGB', (2160,2160))
            im = ImageOps.exif_transpose(src)
            if 'A' in im.getbands() or 'transparency' in im.info:
                rgba = im.convert('RGBA')
                im = Image.new('RGB', im.size, '#fffcf5')
                im.paste(rgba, mask=rgba.getchannel('A'))
            return im.convert('RGB')
    except (OSError, KeyError, Image.DecompressionBombError) as exc:
        raise ValueError('Foto ilegible. Convierte HEIC a JPG y revisa el tamaño.') from exc


def inspect_image(path):
    im = photo(path)
    luma = im.convert('L').resize((120,120))
    mean = ImageStat.Stat(luma).mean[0]
    gain = min(1.16, max(.94, 1+(120-mean)/380))
    gain = 1 if 100 < mean < 155 else gain
    if sum(luma.histogram()[238:]) > 720:
        gain = min(1.02,gain)
    return dict(width=im.width, height=im.height, gain=round(gain,3), hash=sha(path))


@lru_cache(150)
def font(size, face='Playfair'):
    path = ASSETS / 'fonts' / (face+'.ttf') if face in ('Playfair','Nunito') else face
    return ImageFont.truetype(str(path), size)


@lru_cache(4096)
def family(char):
    if char == '\n':
        return 'Playfair'
    for face in ('Playfair','Nunito','seguiemj.ttf','seguisym.ttf','Symbola_hint.ttf','Symbola.ttf','DejaVuSans.ttf'):
        try:
            f = font(48, face)
        except OSError:
            continue
        if bytes(f.getmask(char)) != bytes(f.getmask('\uffff')):
            return face
    raise ValueError(f'No hay tipografía para «{char}». Revisa el texto antes de producir.')


def runs(line, size):
    previous, buf = None,''
    for c in line:
        if c in '\ufe0f\ufe0e':
            continue
        face = family(c)
        if previous and previous != face:
            yield buf,font(size,previous)
            buf = ''
        previous,buf = face,buf+c
    if buf:
        yield buf,font(size,previous)


def width(line,size):
    return sum(max(f.getlength(s),f.getbbox(s)[2]) for s,f in runs(line,size))


def wrap(text, size, limit):
    result = []
    for line in text.split('\n'):
        current = ''
        for word in re.findall(r'\s+|\S+', line):
            if width(current+word,size) > limit and current:
                result.append(current.rstrip())
                current = ''
            if width(word,size) > limit:
                for c in word:
                    if width(current+c,size)>limit:
                        result.append(current)
                        current = ''
                    current += c
            else:
                current += word
        result.append(current.rstrip())
    return result


def scene_plan(p):
    if not isinstance(p['name'],str) or not p['name'].strip() or len(p['name'])>80:
        raise ValueError('Escribe el nombre de la mascota (hasta 80 caracteres).')
    if not isinstance(p['date'],str) or len(p['date'])>42:
        raise ValueError('La fecha debe tener hasta 42 caracteres.')
    count = len(p['photos'])
    if not 1<=count<=40 or len(p['phrases'])>24:
        raise ValueError('Admite de 1 a 40 fotos y hasta 24 dedicatorias.')
    title = p['name']
    for size in range(146,63,-4):
        lines = wrap(title,size,792)
        if len(lines)<=3 and len(lines)*size <= 310:
            break
    else:
        raise ValueError('Revisa la longitud del nombre para que se lea completo.')
    if len(wrap(p['date'],42,790))>2:
        raise ValueError('La fecha ocupa demasiado espacio.')
    scenes = [dict(style='title', image=0, text=lines, size=size, seconds=6)]
    last = 0
    for f in p['phrases']:
        if not isinstance(f['text'],str) or not f['text'].strip() or len(f['text'])>900:
            raise ValueError('Cada frase necesita texto y admite hasta 900 caracteres.')
        if type(f['after'])!=int or not last<=f['after']<=count or f['after']<1:
            raise ValueError('Elige las posiciones de las frases en orden de lectura.')
        last=f['after']
    pace = {'breve': 5, 'normal': 7, 'pausado': 9}[p['pace']]
    for i in range(count):
        if i or count == 1 or p['photos'][i]['width']>p['photos'][i]['height']:
            scenes.append(dict(style='photo',image=i,seconds=pace))
        for phrase in p['phrases']:
            if phrase['after'] != i+1:
                continue
            size = 74
            lines = wrap(phrase['text'],size,842)
            if len(lines)>4:
                size = 59
                lines = wrap(phrase['text'],size,842)
            for start in range(0,len(lines),6):
                page = lines[start:start+6]
                text = ' '.join(page)
                if not text.strip():
                    continue
                seconds = max(pace, 2+math.ceil(max(len(text.split())/2.3,len(text)/15)))
                scenes.append(dict(style='quote',image=i,size=size,text=page,seconds=seconds))
    total = sum(x['seconds'] for x in scenes)
    scenes.append(dict(style='end',seconds=4+(-(total+4))%3))
    if sum(x['seconds'] for x in scenes)>300:
        raise ValueError('La película supera los 5 minutos. Elige ritmo breve o revisa el pedido.')
    return scenes


@lru_cache(1)
def backgrounds():
    valley = landscape()
    cream = Image.blend(valley,Image.new('RGB',SIZE,'#fff8e9'),.83)
    logo = Image.open(ASSETS/'img/logo.png').convert('RGBA')
    logo = logo.crop(logo.getbbox())
    logo = logo.resize((406,round(406*logo.height/logo.width)),Image.Resampling.LANCZOS)
    valley.paste(logo,((W-logo.width)//2,132),logo)
    return cream,valley


def centered(d, lines, cx, cy, size, color):
    y = cy - (len(lines)-1)*size*.7 + size*.36
    for line in lines:
        x = cx-width(line,size)/2
        for text, f in runs(line,size):
            d.text((round(x),round(y)),text,anchor='ls',font=f,fill=color)
            x += f.getlength(text)
        y += size*1.4


def fitted(im,w,h):
    ratio = min(w/im.width,h/im.height)
    return im.resize((max(1,round(im.width*ratio)),max(1,round(im.height*ratio))),Image.Resampling.LANCZOS)


def still(folder, p, scene):
    cream,valley = backgrounds()
    style = scene['style']
    if style=='end':
        return valley.copy()
    index = scene['image']
    info = p['photos'][index]
    path = folder / f'{index}.img'
    if sha(path)!=info['hash']:
        raise ValueError('Una imagen cambió desde la revisión. Vuelve a importar el pedido.')
    im = photo(path)
    # Solo la foto histórica de demostración lleva un arco gris ya impreso.
    if p.get('demo') and info['hash']==sha(ASSETS/'img/pet.jpg'):
        im = im.crop((43,9,467,529))
    gain = info['gain'] if info['light']=='auto' else 1+int(info['light'])/100
    if gain!=1:
        im=ImageEnhance.Brightness(im).enhance(gain)
    if style=='photo':
        bg = ImageOps.fit(im,(320,180)).filter(ImageFilter.GaussianBlur(16)).resize(SIZE)
        bg = Image.blend(bg,Image.new('RGB',SIZE,'#042828'),.62)
        pic = fitted(im,1810,1000)
        x,y = (W-pic.width)//2,(H-pic.height)//2
        bg.paste(pic,(x,y))
        return bg
    cover = style=='title'
    bg = Image.blend(cream,Image.new('RGB',SIZE,'#032b2c'),.94) if cover else cream.copy()
    pic = fitted(im,815,905)
    px,tx = (1410,512) if cover else (505,1400)
    x,y = px-pic.width//2,(H-pic.height)//2
    shadow=Image.new('L',SIZE)
    ImageDraw.Draw(shadow).rectangle((x-7,y+9,x+pic.width+22,y+pic.height+27),fill=84)
    bg.paste('#251d13',(0,0,W,H),shadow.filter(ImageFilter.GaussianBlur(29)))
    bg.paste('#fffcef',(x-13,y-13,x+pic.width+13,y+pic.height+13))
    bg.paste(pic,(x,y))
    d = ImageDraw.Draw(bg)
    if cover:
        d.text((tx,260),'E N   M E M O R I A   D E',font=font(34,'Nunito'),anchor='mm',fill='#f0ce91')
        centered(d,scene['text'],tx,498,scene['size'],'#fff9ec')
        d.line((tx-114,746,tx+114,746),fill='#f0ce91',width=2)
        centered(d,wrap(p['date'],42,790),tx,832,42,'#fff4dc')
    else:
        d.text((tx,159),'“',font=font(150),anchor='mm',fill=GOLD)
        centered(d,scene['text'],tx,520,scene['size'],INK)
        d.line((tx-95,842,tx+95,842),fill=GOLD,width=2)
    return bg


def run(args, cwd, timeout=300):
    result = subprocess.run(args,cwd=cwd,stdin=subprocess.DEVNULL,capture_output=True,timeout=timeout)
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors='replace')[-500:])
    return result.stdout


def render(folder,p,progress):
    scenes = scene_plan(p)
    duration = sum(x['seconds'] for x in scenes)
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        work = Path(tmp)
        common = ['ffmpeg','-loglevel','error','-nostdin','-filter_complex_threads','2']
        score(work/'tema.wav',duration)
        progress(5)
        frames_done = 0
        files = []
        def prepare(j):
            still(folder,p,scenes[j]).save(work/f'{j}.png',compress_level=1)
        prepare(0)
        for i,scene in enumerate(scenes):
            sec = scene['seconds']
            n=sec*FPS
            cmd = common+['-i',f'{i}.png']
            zoom = f'1+0.035*(1-cos(PI*on/{n}))/2'
            filt = (f"[0:v]format=yuv444p,scale=3840:2160:flags=bicubic,"
                    f"zoompan=z='{zoom}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d={n}:s=1920x1080:fps=24,"
                    "setsar=1,format=yuv420p")
            if not i:
                filt += ',fade=in:st=0:d=0.65'
            if i+1<len(scenes):
                prepare(i+1)
                cmd += ['-framerate','24','-loop','1','-i',f'{i+1}.png']
                filt += (f"[a];[1:v]format=yuva420p,fade=in:st=0:d=1:alpha=1,"
                         f"setpts=PTS+{sec-1}/TB[b];[a][b]overlay=shortest=1[out]")
            else:
                filt += f',fade=out:st={sec-1}:d=0.96[out]'
            run(cmd+['-filter_complex',filt,'-map','[out]','-frames:v',str(n),'-threads','4',
                     '-c:v','libx264','-preset','veryfast','-crf','17','-pix_fmt','yuv420p',f'{i}.mp4'],work)
            files.append(f"file '{i}.mp4'\n")
            (work/f'{i}.png').unlink()
            frames_done += n
            progress(5+round(89*frames_done/(duration*FPS)))
        (work/'cortes.txt').write_text(''.join(files),encoding='ascii')
        run(common+['-f','concat','-safe','1','-i','cortes.txt','-i','tema.wav',
                    '-map','0:v','-map','1:a','-c:v','copy','-c:a','aac','-b:a','192k',
                    '-movflags','+faststart','final.mp4'],work)
        streams = json.loads(run(['ffprobe','-v','error','-show_streams','-of','json','final.mp4'],work))['streams']
        v,a = streams
        if (v['codec_name']!='h264' or a['codec_name']!='aac' or int(v['nb_frames'])!=duration*FPS
            or v['width']!=W or v['height']!=H or abs(float(a['duration'])-duration)>.1):
            raise ValueError('El archivo final no pasó el control de audio y video.')
        run(['ffmpeg','-v','error','-xerror','-threads','3','-i','final.mp4','-f','null','-'],work)
        (work/'final.mp4').replace(folder/'video.mp4')
    return sha(folder/'video.mp4')
