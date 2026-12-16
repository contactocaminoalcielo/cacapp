"""El vuelo. Dedicatorias originales y semblanza compuesta con las cualidades de Orbit."""
import json, math, subprocess, tempfile, os
from pathlib import Path
from math import sin,cos
from PIL import Image,ImageDraw,ImageEnhance
from pelicula import cv,np,sound
from campanita import Prado
from motor import centered,wrap,width,photo,sha,run,ASSETS
from opciones import bgr,layer,over,blend,V,X,Y
from vuelo import ease,flight,FPS,pollen
import equipo
from semblanza import sentence
from control_cine import audit

def pages(words):
    # Dos renglones por plano, con un corte próximo a la pausa natural.
    words=' '.join(words.split())
    while words:
        lines=wrap(words,31,1100)
        if len(lines)<=2:
            yield words
            return
        limit=len(' '.join(line.strip() for line in lines[:2]))
        stops=[i+1 for i,c in enumerate(words[:limit]) if c in '.!?…, ' and i>=limit*.6 and
               (c==' ' or words[i+1:i+2]==' ')]
        cut=max(stops,key=lambda i:i+(40 if words[i-1]!=' ' else 0)) if stops else limit
        yield words[:cut].strip()
        words=words[cut:].lstrip()

def caption(d,copy):
    words=copy.split()
    if not words:return
    if width(copy,36)<=1110:
        centered(d,[copy],640,680,36,(255,241,214))
        return
    for size in (31,30,29,28,27,26):
        candidates=[]
        for i in range(1,len(words)):
            a,b=' '.join(words[:i]),' '.join(words[i:])
            x,y=width(a,size),width(b,size)
            if max(x,y)>1110:continue
            penalty=abs(x-y)-(130 if a.endswith((',', '.', '…')) else 0)
            if words[i-1].lower() in ('te','de','lo','y','e','el','la','que','por','tu','con'):penalty+=290
            candidates.append((penalty,[a,b]))
        if candidates:
            first,second=min(candidates)[1]
            centered(d,[first],640,661,size,(255,241,214))
            centered(d,[second],640,697,size,(255,241,214))
            return
    fit(d,copy,640,679,1120,30,2,(255,241,214))

def plan(p):
    out=[]
    def add(style,copy,seconds,**extra):
        out.append(dict(style=style,copy=copy,seconds=seconds,**extra))
    add('title',p['name'],8)
    extra=2 if p.get('styleChoice')=='lectura' else 0
    for i in range(len(p['qualities'])):
        add('photo','',6,image=i,mount='prado')
        if i==min(2,len(p['qualities'])-1):
            for n,page in enumerate(pages(sentence(p))):
                add('tribute',page,max(10,math.ceil(len(page)/13)+2)+extra,page=n)
        for j,f in enumerate(p['phrases']):
            if f['after']!=i+1:continue
            lines=list(pages(f['text']))
            for n,page in enumerate(lines):
                if page.strip():
                    add('quote',page,max(10 if len(lines)==1 else 7,math.ceil(len(page)/13)+2)+extra,phrase=j,page=n)
    duration=sum(s['seconds'] for s in out)
    closing=max(7,60-duration)
    add('end',p['name'],closing+(-(duration+closing))%3)
    return out

def verify(p):
    if len(p['photos'])!=len(p['qualities']) or len(p['phrases'])!=2:
        raise ValueError('Selección incompleta.')
    if p['scenes']!=plan(p) or sum(s['seconds'] for s in p['scenes'])!=p['seconds']:
        raise ValueError('Cambió el montaje.')
    norm=lambda t:''.join(t.split())
    tribute=''.join(s['copy'] for s in p['scenes'] if s['style']=='tribute')
    if norm(tribute)!=norm(sentence(p)):raise ValueError('Frase de cualidades incompleta.')
    for j,f in enumerate(p['phrases']):
        transcript=''.join(s['copy'] for s in p['scenes'] if s.get('phrase')==j)
        if not transcript or norm(transcript)!=norm(f['text']):
            raise ValueError('Dedicatoria incompleta.')
    if p['seconds']<60:raise ValueError('Duración mínima de un minuto.')
    if p['seconds']>240:raise ValueError('Revisar duración del pedido.')

def prepare(folder,p):
    p['team']=[]
    equipo.identity(folder,p)
    equipo.editor(p)
    p['team'][-1]['decision']+=' Frase de recuerdo · '+sentence(p)
    scenes=plan(p)
    p.update(edition='prado',scenes=scenes,seconds=sum(s['seconds'] for s in scenes))
    verify(p)

def fit(d,words,x,y,limit,size,rows,color):
    for fs in range(size,23,-2):
        lines=wrap(words,fs,limit)
        if len(lines)<=rows and all(width(l,fs)<=limit for l in lines):
            centered(d,lines,x,y,fs,color)
            return
    raise ValueError('Texto demasiado largo para la zona segura.')

def clean_borders(original):
    # Solo filas casi negras, continuas y simétricas, fuera de la fotografía.
    a=np.asarray(original)
    visible=np.flatnonzero(a.max(axis=(1,2))>14)
    if len(visible):
        top=int(visible[0])
        bottom=original.height-int(visible[-1])-1
        if (min(top,bottom)>=original.height*.05 and abs(top-bottom)<original.height*.02
                and top+bottom<original.height*.78):
            return original.crop((0,top,original.width,original.height-bottom))
    return original

class Film:
    def __init__(self,p):
        self.cat=p['character']=='felino'
        self.landscape=p['character']=='paisaje'
        self.french=p['direction'].get('french',False)
        w,h=(816,360) if os.environ.get('CAMINO_EGL')=='1' else (1280,564)
        self.camera=Prado(w,h,felino=self.cat,coat=p['direction']['coat'],
                          landscape=self.landscape,french=self.french,
                          shape=p['direction'].get('shape'),bib=p['direction'].get('bib',0.),
                          mask=p['direction'].get('mask',0.))

    def shot(self,folder,p,s,start):
        mode=s['style']
        duration=s['seconds']
        paper=Image.new('RGBA',V)
        d=ImageDraw.Draw(paper)
        title=mode=='title'
        end=mode=='end'
        if end:
            logo=Image.open(ASSETS/'img/logo.png').convert('RGBA')
            logo=logo.crop(logo.getbbox())
            logo.thumbnail((275,145),Image.Resampling.LANCZOS)
            # El logo aparece en el cielo lateral y deja visible la carrera.
            paper.paste((255,242,210),(197-logo.width//2,245-logo.height//2,197-logo.width//2+logo.width,245-logo.height//2+logo.height),logo.getchannel('A'))
            fit(d,p['name'],640,680,1050,51,1,(255,239,199))
        elif title:
            fit(d,s['copy'],640,680,1050,56,1,(255,239,199))
        elif mode!='photo':
            caption(d,s['copy'])
        text=layer(paper)
        if mode=='photo':
            i=s['image']
            original=photo(folder/f'{i}.img')
            zoom,dx,dy=p['direction'].get('moves',{}).get(i,(1.,0.,0.))
            original=ImageEnhance.Brightness(original).enhance(min(p['photos'][i]['gain'],1.14))
            original.thumbnail((1750,1750),Image.Resampling.LANCZOS)
            ref=bgr(equipo.restore(original))
            h,w=ref.shape[:2]
            # El borde de la fotografía queda fijo y se mezcla con la luz del prado.
            scale=min(640/w,564/h)
            zoom=min(zoom,1.18)
            backdrop=cv.resize(cv.GaussianBlur(cv.resize(ref,(48,36)),(19,19),5),(760,564))
            yy,xx=np.mgrid[0:564,0:760].astype('f')
            edge=np.clip((xx-38+16*np.sin(yy*.012))/238,0,1)
            veil=np.uint8(255*edge*edge*(3-2*edge))
        def frame(elapsed):
            t=start+elapsed
            u=elapsed/duration
            r=ease(u)
            speed=1.21 if self.cat else 3.64
            if mode=='photo':
                jog=i%2==1
                img=self.camera.frame(t,angle=(-.64,-1.23,.48,-.98,-.28)[i%5]+.61*r,
                    distance=5.38-.49*r if jog else 3.42+.39*r,
                    aim=(.93 if jog else 1.16)-.09*self.french,offset=-.342,
                    height=.91+.34*cos(1.6*u),look=-.035 if jog else .33+.13*sin(t),
                    tilt=.165*sin(t*1.66),run=float(jog),travel=speed*t if jog else 0.)
            elif mode=='tribute':
                # Cámara baja que acompaña la carrera y termina frente al personaje.
                img=self.camera.frame(t,angle=-1.18+1.32*r,distance=5.38-.93*r,
                    height=.39+.68*r,aim=.94-.10*self.french,offset=-.21+.16*r,
                    run=1.,travel=speed*t,look=.15+.11*sin(t*1.34),flare=.29)
            elif end:
                img=self.camera.frame(t,angle=2.64+.556*r,height=.52+1.75*r,aim=1.02,
                    distance=4.59+13.35*u,offset=0.,run=1.,travel=speed*t,flare=.54)
            elif title:
                pull=ease((elapsed-.68)/4.7)
                img=self.camera.frame(t,angle=-.53+.86*r,distance=2.52+1.47*pull,
                    aim=1.25-.37*pull-.11*self.french,height=1.31-.39*pull,
                    offset=.12*pull,look=-.36+.258*pull,tilt=-.18*sin(1.31*t),
                    focus=1.4*(1.-ease(elapsed/.96)))
            else:
                rest=s['phrase']==0
                # Travelling de carrera y contraplano sin cortar la dedicatoria.
                def close():
                    if rest:
                        return self.camera.frame(t,angle=.764-.771*r,nap=1.,height=.531-.179*u,
                            aim=.449,distance=3.36+.436*u,look=-.19,flare=.17)
                    return self.camera.frame(t,angle=.56-.577*u,aim=1.18-.12*self.french,
                        distance=3.67-.48*r,height=.83+.45*u,look=-.24,tilt=.243*sin(1.6*t),flare=.58)
                a=ease((u-.47)/.06)
                if not rest:a=1.-a
                if a<1:
                    img=self.camera.frame(t,angle=1.43-.74*r,aim=.96,distance=5.26-.33*u,
                        height=.611+.365*u,run=1.,travel=speed*t,flare=.36)
                if a>0:img=close() if a==1 else cv.addWeighted(img,1-a,close(),a,0)
            if img.shape[:2]!=(564,1280):img=cv.resize(img,(1280,564),interpolation=cv.INTER_CUBIC)
            if mode=='tribute':
                flight(img,t,917+145*sin(u*3.8),207-67*r+46*sin(4.7*elapsed),45-14*r,.92,14)
            elif end or self.landscape and not title:
                flight(img,t,1280*(.36+.33*u),564*(.47-.39*u+.071*sin(3*t)),max(8,42-37*u),.61,14)
                if end:img=cv.convertScaleAbs(img,alpha=1.-.48*ease((u-.39)/.43))
            elif title:
                bx=1280*(.03+.55*ease(t/2.6)-.78*ease((t-2.6)/2.92))
                by=564*(.33+.138*sin(2.51*t)+.064*t-.44*ease((t-2.65)/2.8))
                flight(img,t,bx,by,116-86*ease(t/2.66),1.23+2.7*ease((t-2.22)/1.12),16)
            pollen(img,t,.56)
            if mode=='photo':
                z=scale*(1+(zoom-1)*(1-r))
                cx=440+np.clip(dx,-max(0,z*w-640)/2,max(0,z*w-640)/2)*(1-r)
                cy=282+np.clip(dy,-max(0,z*h-564)/2,max(0,z*h-564)/2)*(1-r)
                mat=np.float32([[z,0,cx-z*w/2],[0,z,cy-z*h/2]])
                still=cv.warpAffine(ref,mat,(760,564),borderMode=cv.BORDER_REPLICATE)
                feather=np.minimum((z*w/2-abs(xx-cx))/min(76,z*w*.15),(z*h/2-abs(yy-cy))/42)
                feather=np.clip(feather,0,1)
                still=blend(backdrop,still,np.uint8(255*feather*feather*(3-2*feather)))
                img[:,520:]=blend(img[:,520:],still,veil)
            full=cv.copyMakeBorder(img,78,78,0,0,cv.BORDER_CONSTANT,value=(8,12,13))
            alpha=ease((elapsed-(2.3 if title else .4))/.85)*ease((duration-elapsed)/.8)
            if end:alpha=ease((u-.39)/.2)*ease((1-u)/.08)
            return full if mode=='photo' else over(full,text,alpha)
        return frame

def render(folder,p,progress):
    verify(p)
    for i,f in enumerate(p['photos']):
        if sha(folder/f'{i}.img')!=f['hash']:raise ValueError('Cambió una fotografía.')
    film=Film(p)
    try:
        equipo.photography(folder,p,film)
        return encode(film,folder,p,progress)
    finally:
        film.camera.ctx.release()

def encode(film,folder,p,progress):
    duration=p['seconds']
    total=duration*FPS
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        work=Path(tmp)
        sound(work/'mix.wav',duration,p['scenes'])
        equipo.mix(p,work/'mix.wav')
        progress(4)
        cmd=['ffmpeg','-v','error','-nostdin','-f','rawvideo','-pix_fmt','bgr24','-s',f'{X}x{Y}',
             '-r',str(FPS),'-i','pipe:0','-i','mix.wav','-vf','scale=1920:1080:flags=lanczos,setsar=1',
             '-c:v','libx264','-pix_fmt','yuv420p','-threads','3','-preset','veryfast','-crf','16',
             '-c:a','aac','-b:a','192k','-movflags','+faststart','final.mp4']
        with subprocess.Popen(cmd,stdin=subprocess.PIPE,cwd=work) as encoder:
            k=0
            last=None
            for i,s in enumerate(p['scenes']):
                shot=film.shot(folder,p,s,k/FPS)
                count=s['seconds']*FPS
                for j in range(count):
                    img=shot(j/FPS)
                    if j==count//2:
                        jpg=cv.imencode('.jpg',cv.resize(img,(960,540)))[1]
                        (work/'frame.jpg').write_bytes(jpg.tobytes())
                        (work/'frame.jpg').replace(folder/f'{i}.jpg')
                    if j<14 and last is not None:
                        a=ease(j/14)
                        img=cv.addWeighted(last,1-a,img,a,0)
                    if k<20 or total-k<22:
                        img=cv.convertScaleAbs(img,alpha=ease(min(k,total-k-1)/20))
                    encoder.stdin.write(img.tobytes())
                    k+=1
                    if k%48==0:progress(4+int(90*k/total))
                last=img
            encoder.stdin.close()
            if encoder.wait(timeout=120):raise ValueError('Error al comprimir la película.')
        progress(96)
        v,a=json.loads(run(['ffprobe','-v','error','-show_streams','-of','json','final.mp4'],work))['streams']
        if (v['codec_name']!='h264' or int(v['nb_frames'])!=total or a['codec_name']!='aac' or
            a['channels']!=2 or v['avg_frame_rate']!='24/1' or
            abs(float(a['duration'])-duration)>.1 or (v['width'],v['height'])!=(1920,1080)):
            raise ValueError('Archivo incompleto o audio desincronizado.')
        p['qualityReport']=audit(folder,p['scenes'],work/'final.mp4')
        equipo.quality(p,folder)
        (work/'final.mp4').replace(folder/'video.mp4')
    return sha(folder/'video.mp4')
