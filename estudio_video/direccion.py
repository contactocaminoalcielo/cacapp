"""Dirección local de la serie El vuelo. Los únicos textos personales son los de Orbit."""
import json, math, subprocess, tempfile, os
from pathlib import Path
from math import sin,cos
from PIL import Image,ImageDraw,ImageEnhance
from pelicula import cv,np,sound
from campanita import Prado
from motor import centered,wrap,width,photo,sha,run,ASSETS
from opciones import bgr,layer,over,blend,V,X,Y
from vuelo import ease,flight,FPS,glow
from morfologia import adapt
from vision_local import profile
from control_cine import audit

def pages(words):
    lines=wrap(words,39,496)
    while len(lines)>5:
        n=math.ceil(len(lines)/5)
        def penalty(i):
            tail=lines[i-1].strip()
            dangling=bool(tail) and tail.lower().split()[-1] in 'de del a el la las los un una y en con por que'.split()
            pause=tail.endswith(('.',',','!','?','…'))
            return abs(i-len(lines)/n)+2*int(dangling)-1.6*int(pause)
        cut=min(range(max(2,len(lines)-5*(n-1)),6),key=penalty)
        yield '\n'.join(lines[:cut])
        lines=lines[cut:]
    yield '\n'.join(lines)

def plan(p):
    out=[]
    def add(style,copy,seconds,**extra):
        out.append(dict(style=style,copy=copy,seconds=seconds,**extra))
    add('title',p['name'],10)
    for i,q in enumerate(p['qualities']):
        add('photo',q,max(7,math.ceil(len(q)/13)+2),image=i,mount='cine')
        for j,f in enumerate(p['phrases']):
            if f['after']!=i+1:continue
            for n,page in enumerate(pages(f['text'])):
                if page.strip():
                    extra=2 if p.get('styleChoice')=='lectura' else 0
                    add('quote',page,max(6,math.ceil(len(page)/13)+1)+extra,phrase=j,page=n)
    duration=sum(s['seconds'] for s in out)
    closing=max(10,60-duration)
    add('end',p['name'],closing+(-(duration+closing))%3)
    return out

def verify(p):
    if len(p['photos'])!=len(p['qualities']) or len(p['phrases'])!=2:
        raise ValueError('Selección incompleta.')
    if p['scenes']!=plan(p) or sum(s['seconds'] for s in p['scenes'])!=p['seconds']:
        raise ValueError('Cambió el montaje.')
    norm=lambda t:''.join(t.split())
    for j,f in enumerate(p['phrases']):
        transcript=''.join(s['copy'] for s in p['scenes'] if s.get('phrase')==j)
        if not transcript or norm(transcript)!=norm(f['text']):
            raise ValueError('Dedicatoria incompleta.')
    if p['seconds']<60:raise ValueError('Duración mínima de un minuto.')
    if p['seconds']>240:raise ValueError('Revisar duración del pedido.')

def prepare(folder,p):
    import criterio
    restricted=p.get('privateOnly',False)
    profile(folder,p)
    p['privateOnly']=restricted or p['privateOnly']
    criterio.apply(p,p.get('choice') or p.get('preference',{}).get('style','normal'))
    adapt(p)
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
            logo.thumbnail((345,191),Image.Resampling.LANCZOS)
            paper.paste((255,242,210),(640-logo.width//2,360-logo.height//2,640-logo.width//2+logo.width,360-logo.height//2+logo.height),logo.getchannel('A'))
        elif title:
            fit(d,s['copy'],640,657,1050,58,1,(255,239,199))
        else:
            fit(d," ".join(s['copy'].split()),640,661,1140,34 if mode=='quote' else 38,2,(255,241,214))
        text=layer(paper)
        if mode=='photo':
            i=s['image']
            original=clean_borders(photo(folder/f'{i}.img'))
            original=ImageEnhance.Brightness(original).enhance(min(p['photos'][i]['gain'],1.14))
            original.thumbnail((1750,1750),Image.Resampling.LANCZOS)
            ref=bgr(original)
            h,w=ref.shape[:2]
            # Un único encuadre óptico. La imagen abre hasta revelar el original completo.
            scale=min(1280/w,564/h)
            backdrop=cv.GaussianBlur(cv.resize(ref,(100,75)),(25,25),6)
            backdrop=cv.convertScaleAbs(backdrop,alpha=.62)
            yy,xx=np.mgrid[0:564,0:1280].astype('f')
        def frame(elapsed):
            t=start+elapsed
            u=elapsed/duration
            r=ease(u)
            if mode=='photo':
                move=ease(min(1,u*1.39))
                z=scale*(1+.74*(1-move))
                x0=640+(-1)**i*54*(1-move)
                y0=282+60*(1-move)
                mat=np.float32([[z,0,x0-z*w/2],[0,z,y0-z*h/2]])
                img=cv.warpAffine(ref,mat,(1280,564),borderMode=cv.BORDER_REPLICATE)
                haze=cv.resize(backdrop,(1460,685))[50:614,int(165*r):int(165*r)+1280]
                feather=np.clip((z*w/2-abs(xx-x0))/(min(104,z*w*.16)),0,1)
                img=blend(haze,img,np.uint8(feather*255))
                glow(img,1160-900*u,50,500,.23+.63*(1-r)**5)
            else:
                speed=1.21 if self.cat else 3.64
                if end:
                    img=self.camera.frame(t,angle=2.64+.556*r,height=.52+1.75*r,aim=1.02,
                        distance=4.59+13.35*u,offset=0.,run=1.,travel=speed*t,flare=.54)
                elif title:
                    img=self.camera.frame(t,angle=-.63+.95*r,distance=3.48+1.27*r,
                        aim=1.26-.36*r,height=1.22-.58*r,look=-.22+.28*r,tilt=.116*sin(t*1.22),
                        focus=1.9*(1-ease(t/1.65)),flare=.32)
                elif (s['phrase']+s['page'])%2==0:
                    img=self.camera.frame(t,angle=.66-.8*r,distance=3.99-.51*r,height=.58-.27*r,
                            nap=1.,aim=.56,look=-.11,flare=.25)
                else:
                    img=self.camera.frame(t,angle=1.42-1.04*r,distance=5.48-.42*r,
                        height=.56+.53*r,aim=.88,run=1.,travel=t*speed)
                if img.shape[:2]!=(564,1280):img=cv.resize(img,(1280,564),interpolation=cv.INTER_CUBIC)
                if end:
                    flight(img,t,1280*(.36+.33*u),564*(.47-.39*u+.071*sin(3*t)),max(9,47-37*u),.61,14)
                    img=cv.convertScaleAbs(img,alpha=1-.72*ease((u-.45)/.42))
                elif title or self.landscape:
                    flight(img,t,90+1080*u,171+75*sin(t*1.93)-67*r,94-53*r,1.24+.43*cos(t*1.93),14)
            full=cv.copyMakeBorder(img,78,78,0,0,cv.BORDER_CONSTANT,value=(8,12,13))
            alpha=ease((elapsed-(2.3 if title else .4))/.85)*ease((duration-elapsed)/.8)
            if end:alpha=ease((u-.54)/.17)*ease((1-u)/.08)
            return over(full,text,alpha)
        return frame

def render(folder,p,progress):
    verify(p)
    for i,f in enumerate(p['photos']):
        if sha(folder/f'{i}.img')!=f['hash']:raise ValueError('Cambió una fotografía.')
    film=Film(p)
    try:
        return encode(film,folder,p,progress)
    finally:
        film.camera.ctx.release()

def encode(film,folder,p,progress):
    duration=p['seconds']
    total=duration*FPS
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        work=Path(tmp)
        sound(work/'mix.wav',duration,p['scenes'])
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
        (work/'final.mp4').replace(folder/'video.mp4')
    return sha(folder/'video.mp4')
