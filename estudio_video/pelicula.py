"""Montaje de películas. No se publican. Todos los planos se verifican en Digitales local."""
import os
from pathlib import Path
import sys
import math
import tempfile
import json
from functools import lru_cache
import wave
from PIL import Image,ImageDraw,ImageEnhance
from motor import ASSETS,photo,sha,wrap,centered,run
from arte import score
RUNTIME=Path(os.environ.get('CAMINO_RUNTIME',Path(os.environ.get('LOCALAPPDATA',Path.home()))/'CaminoAlCielo'/'cine-runtime'))
sys.path.insert(0,str(RUNTIME))
from vuelo import W,H,FPS,SIZE,cv,np,sky,ease,plates,pollen,glow,flight


def compose(p):
    if len(p['photos'])!=len(p['qualities']):
        raise ValueError('Faltan cualidades')
    scenes=[dict(style='title',seconds=7,copy=p['name'])]
    for i,q in enumerate(p['qualities']):
        scenes.append(dict(style='photo',image=i,copy=q,seconds=6 if len(q)<50 else 8))
        for f in p['phrases']:
            if f['after']!=i+1:continue
            lines=wrap(f['text'],52,1190)
            for j in range(0,len(lines),4):
                page='\n'.join(lines[j:j+4])
                if page.strip():
                    scenes.append(dict(style='quote',copy=page,seconds=max(6,math.ceil(len(page)/14)+2)))
    elapsed=sum(s['seconds'] for s in scenes)
    scenes.append(dict(style='end',copy=p['name'],seconds=7+(-(elapsed+7))%3))
    p.update(scenes=scenes,seconds=sum(s['seconds'] for s in scenes))
    if p['seconds']>240:raise ValueError('Revisar duración del pedido')


@lru_cache(1)
def model():
    import onnxruntime as rt
    options=rt.SessionOptions()
    options.intra_op_num_threads=3
    options.inter_op_num_threads=1
    return rt.InferenceSession(str(RUNTIME/'depth.onnx'),options,providers=['CPUExecutionProvider'])


def depth(im):
    w,h=im.size
    sample=np.asarray(im.resize((378,378),Image.Resampling.BICUBIC),dtype='f')/255
    sample=(sample-np.float32([.485,.456,.406]))/np.float32([.229,.224,.225])
    z=model().run(None,{'pixel_values':sample.transpose(2,0,1)[None]})[0][0]
    z=cv.GaussianBlur(z,(15,15),4)
    low,high=np.percentile(z,[2,98])
    return np.clip((z-low)/max(.01,high-low),0,1).astype('f')


def vignette():
    y,x=np.mgrid[-1:1:162j,-1:1:384j]
    a=np.clip(1.05-.16*(x*x+y*y),0,1)
    return cv.cvtColor(cv.resize(np.uint8(a*255),SIZE),cv.COLOR_GRAY2BGR)


VIGNETTE=vignette()


class Memory:
    def __init__(self,folder,p,s):
        i=s['image']
        path=folder/f'{i}.img'
        info=p['photos'][i]
        if sha(path)!=info['hash']:raise ValueError('Foto cambiada')
        original=photo(path)
        if p['demo'] and info['hash']==sha(ASSETS/'img/pet.jpg'):
            original=original.crop((43,9,467,529))
        gain=info['gain'] if info['light']=='auto' else 1+int(info['light'])/100
        original=ImageEnhance.Brightness(original).enhance(gain)
        self.z=depth(original)
        self.w,self.h=original.size
        self.i=i
        self.sign=1 if i%2==0 else -1
        self.im=cv.cvtColor(np.array(original),cv.COLOR_RGB2BGR)
        self.small=self.w/self.h<1.44
        self.cx=W*(.66 if self.sign>0 else .34) if self.small else W*.5
        self.capture=None
        # Solo se usan tomas externas si existe el archivo ligado al hash de la foto.
        clip=folder/('toma-'+info['hash']+'.mp4')
        if clip.is_file():
            self.capture=cv.VideoCapture(str(clip))
            if not self.capture.isOpened():raise ValueError('Toma generativa inválida')
        self.base=cv.resize(cv.GaussianBlur(cv.resize(self.im,(96,54)),(0,0),8),SIZE)
        self.base=cv.addWeighted(self.base,.48,cv.resize(plates()[0],SIZE),.13,0)
        self.base=cv.add(self.base,(13,10,2,0))
        # Borde de transición a la exposición ambiental, sin marcos ni estirar la foto.
        self.y,self.x=np.mgrid[:H,:W].astype('f')
        self.y-=H*.5
        self.x-=self.cx
        self.fov=max(.0001,min(W/self.w,H/self.h))
        self.alpha=None

    def frame(self,t,u):
        motion=ease(u)
        z=self.z
        image=self.im
        zoom=(1.015+.21*math.sin(math.pi*u/2)**2) if self.i%2==0 else (1.225-.21*motion)
        if self.capture is not None:
            pos=round(u*(self.capture.get(cv.CAP_PROP_FRAME_COUNT)-1))
            if pos!=getattr(self,'last',None):
                while int(self.capture.get(cv.CAP_PROP_POS_FRAMES))<pos:
                    if not self.capture.grab():raise ValueError('Archivo externo incompleto.')
                ok,self.generated=self.capture.read()
                if not ok:raise ValueError('No se pudo decodificar un plano generado.')
                self.last=pos
            image=cv.resize(self.generated,(self.w,self.h))
            z=np.zeros((4,4),'f')
            zoom=1.01
        scale=self.fov*zoom
        tw,th=self.w*scale,self.h*scale
        # Reproyección de la profundidad monocular con recorrido lateral y una leve grúa.
        zm=cv.warpAffine(z,np.float32([[tw/z.shape[1],0,self.cx-tw/2],[0,th/z.shape[0],H/2-th/2]]),SIZE,
                         borderMode=cv.BORDER_REPLICATE)
        parallax=(motion-.5)*(zm-.5)*min(60,tw*.11)
        X=(self.x+self.sign*parallax)/scale+self.w*.5
        Y=(self.y+.4*parallax)/scale+self.h*.5
        live=cv.remap(image,X,Y,cv.INTER_LINEAR,borderMode=cv.BORDER_REFLECT_101)
        # Cubrir sólo los bordes laterales, nunca tapar el centro con la palabra.
        mask=np.clip((tw*.5-np.abs(self.x)+9)/min(125,tw*.2),0,1)
        if th<H:mask*=np.clip((th*.5-np.abs(self.y)+9)/50,0,1)
        m=cv.cvtColor(np.uint8(mask*255),cv.COLOR_GRAY2BGR)
        pic=cv.add(cv.multiply(live,m,scale=1/255),cv.multiply(self.base,255-m,scale=1/255))
        glow(pic,150+int(330*motion),44,590,.27)
        pollen(pic,t+2*self.i,.52)
        return pic


def card(text,x,y,limit,size,color=(255,247,218),rows=3):
    for fs in range(size,25,-2):
        lines=wrap(text,fs,limit)
        if len(lines)<=rows:break
    if len(lines)>rows:raise ValueError('Texto muy extenso para el plano')
    layer=Image.new('RGBA',SIZE)
    d=ImageDraw.Draw(layer)
    centered(d,lines,x,y,fs,color)
    box=layer.getbbox()
    if not box or box[0]<12 or box[2]>W-12 or box[1]<10 or box[3]>H-10:
        raise ValueError('Texto fuera del área de lectura')
    return cv.cvtColor(np.array(layer),cv.COLOR_RGBA2BGRA)


def paint(img,layer,a):
    if a<.004:return
    alpha=cv.cvtColor(np.uint8(layer[:,:,3]*a),cv.COLOR_GRAY2BGR)
    cv.multiply(img,255-alpha,scale=1/255,dst=img)
    cv.add(img,cv.multiply(cv.cvtColor(layer,cv.COLOR_BGRA2BGR),alpha,scale=1/255),dst=img)


def dusk(t,u):
    """El reflejo de las nubes sobre una superficie de agua animada."""
    field=plates()[0]
    w,h=768,324
    env=cv.resize(field[:510,:1450],(w,h))
    line=196
    xx,yy=np.meshgrid(np.arange(w,dtype='f'),np.arange(h-line,dtype='f')+1)
    z=220/(yy+7)
    dx=(xx-384)*z/260
    ripple=(np.sin(6*dx+10*z+t*2.3)+np.sin(3*dx-25*z+t*1.4)+
            np.cos(14*dx-13*z-t*1.5)+np.sin(2*dx+48*z+t*3.4))
    env[line:]=cv.remap(env,xx+2*ripple,line-yy+.16*ripple*yy,cv.INTER_LINEAR,borderMode=cv.BORDER_REFLECT)
    env=cv.resize(env,SIZE)
    env=cv.addWeighted(env,.29,env,0,0)
    env=cv.add(env,(22,11,1,0))
    glow(env,W*.46,H*.72,380,.16)
    pollen(env,t,.5)
    return env


def sequence(folder,p,s):
    kind=s['style']
    dur=s['seconds']
    opening=None
    if kind=='title' and (folder.parent.parent/'amanecer.mp4').is_file():
        opening=cv.VideoCapture(str(folder.parent.parent/'amanecer.mp4'))
        if not opening.isOpened():opening=None
    if kind=='photo':
        mem=Memory(folder,p,s)
        x=W*(.205 if mem.sign>0 else .795) if mem.small else W*.5
        y=H*.51 if mem.small else H*.82
        text=card(s['copy'],x,y,522 if mem.small else 1100,62,rows=4 if mem.small else 2)
        shade=np.zeros((H,W),'uint8')
        cv.ellipse(shade,(int(x),int(y)),(350 if mem.small else 600,165),0,0,360,143,-1)
        shade=cv.resize(cv.GaussianBlur(cv.resize(shade,(96,40)),(0,0),5),SIZE)
        dark=cv.cvtColor(255-shade,cv.COLOR_GRAY2BGR)
    elif kind=='quote':
        text=card(s['copy'],W/2,H*.475,1220,52,rows=4)
    elif kind=='title':
        text=card(s['copy'],W*.69,H*.56,810,126)
    else:
        text=card(s['copy'],W*.5,H*.47,1100,110)
        logo=Image.open(ASSETS/'img/logo.png').convert('RGBA')
        logo=logo.crop(logo.getbbox())
        logo=logo.resize((275,round(275*logo.height/logo.width)),Image.Resampling.LANCZOS)
        mark=np.zeros((H,W,4),'uint8')
        a=np.array(logo)[:,:,3]
        mark[H//2-a.shape[0]//2:H//2-a.shape[0]//2+a.shape[0],W//2-137:W//2+138,:3]=[211,234,246]
        mark[H//2-a.shape[0]//2:H//2-a.shape[0]//2+a.shape[0],W//2-137:W//2+138,3]=a
    def frame(t):
        u=t/dur
        if kind=='photo':
            img=mem.frame(t,u)
            cv.multiply(img,dark,scale=1/255,dst=img)
            alpha=ease((t-.55)/.95)*ease((dur-t-.45)/.6)
        elif kind=='quote':
            img=dusk(t,u)
            alpha=ease((t-.15)/.8)*ease((dur-t-.16)/.7)
        elif kind=='title':
            img=None
            if opening is not None:
                # El avance del fondo se sincroniza con el vuelo, sin alargar el audio generado.
                index=round(u*(opening.get(cv.CAP_PROP_FRAME_COUNT)-1))
                if int(opening.get(cv.CAP_PROP_POS_FRAMES))!=index:
                    opening.set(cv.CAP_PROP_POS_FRAMES,index)
                ok,external=opening.read()
                if ok:
                    ratio=max(W/external.shape[1],H/external.shape[0])
                    img=cv.warpAffine(external,np.float32([[ratio,0,(W-external.shape[1]*ratio)/2],
                        [0,ratio,(H-external.shape[0]*ratio)/2]]),SIZE)
                    flight(img,t,W*(-.08+1.19*u),H*(.54+.18*math.sin(6*u)),125-111*u,1.28,15)
                    pollen(img,t)
            if img is None:img=sky(t,u)
            alpha=ease((t-3.1)/1.1)*ease((dur-t-.12)/.7)
            img=cv.convertScaleAbs(img,alpha=1-.49*alpha)
        else:
            img=sky(t,u,True)
            img=cv.convertScaleAbs(img,alpha=1-.84*ease(t/(dur*.63)))
            alpha=ease((t-.8)/1.1)*ease((dur-t-3)/.7)
            paint(img,mark,ease((t-dur+3)/.6)*ease((dur-t)/.9))
        cv.multiply(img,VIGNETTE,scale=1/255,dst=img)
        paint(img,text,alpha)
        return img
    return frame


def previews(folder,p):
    for i,s in enumerate(p['scenes']):
        shot=sequence(folder,p,s)
        img=shot(s['seconds']*(.72 if i==0 else .46))
        save=cv.copyMakeBorder(cv.resize(img,(960,405)),67,68,0,0,cv.BORDER_CONSTANT)
        (folder/f'{i}.jpg').write_bytes(cv.imencode('.jpg',save)[1].tobytes())


def sound(path,duration,scenes):
    score(path,duration)
    with wave.open(str(path),'rb') as src:
        rate=src.getframerate()
        audio=np.frombuffer(src.readframes(src.getnframes()),dtype='<i2').reshape(-1,2).astype('f')
    rng=np.random.default_rng(562)
    # Aire estéreo, aleteo, pulso grave en los cortes y ecos del motivo musical.
    for channel in range(2):
        for i in range(0,len(audio),rate*5):
            signal=audio[i:i+rate*5,channel]
            signal+=np.interp(np.arange(len(signal)),np.arange(0,len(signal),29),
                              rng.normal(0,66,len(signal[::29])))
    at=0
    for s in scenes:
        start=max(0,int((at-1.35)*rate))
        n=min(len(audio)-start,int(3*rate))
        t=np.arange(n)/rate
        wavelet=np.exp(-((t-1.32)/.56)**2)
        roll=wavelet*(np.sin(2*np.pi*(83*t-6*t*t))*645+rng.normal(0,66,n))
        audio[start:start+n]+=roll[:,None]
        at+=s['seconds']
    for t0 in [1.12,1.49,1.91,2.36,2.81,3.28,duration-5.1,duration-4.6]:
        n=int(rate*.26)
        t=np.arange(n)/rate
        tone=np.exp(-((t-.11)/.05)**2)*np.interp(np.arange(n),np.arange(0,n,11),rng.normal(0,440,len(t[::11])))
        i=int(t0*rate)
        audio[i:i+n]+=tone[:,None]
    audio[-rate:]*=np.linspace(1,0,rate)[:,None]
    with wave.open(str(path),'wb') as target:
        target.setparams((2,2,rate,0,'NONE','NONE'))
        target.writeframes(np.clip(audio,-31900,31900).astype('<i2').tobytes())


def render(folder,p,progress):
    scenes=p['scenes']
    dur=p['seconds']
    total=dur*FPS
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        work=Path(temp)
        movie=work/'cine.avi'
        writer=cv.VideoWriter(str(movie),cv.VideoWriter_fourcc(*'MJPG'),FPS,SIZE)
        if not writer.isOpened():raise ValueError('No se pudo iniciar el motor de cine')
        k=0
        previous=None
        try:
            for i,s in enumerate(scenes):
                frame=sequence(folder,p,s)
                for j in range(s['seconds']*FPS):
                    pic=frame(j/FPS)
                    if j<14 and previous is not None:
                        a=ease(j/14)
                        pic=cv.addWeighted(previous,1-a,pic,a,0)
                    if k<20 or total-k<22:
                        pic=cv.convertScaleAbs(pic,alpha=ease(min(k,total-k-1)/20))
                    writer.write(pic)
                    k+=1
                    if k%48==0:progress(int(83*k/total))
                previous=pic
        finally:
            writer.release()
        progress(84)
        sound(work/'musica.wav',dur,scenes)
        progress(90)
        run(['ffmpeg','-v','error','-nostdin','-i',movie.name,'-i','musica.wav','-vf',
             'scale=1920:810:flags=lanczos,pad=1920:1080:0:135,setsar=1','-pix_fmt','yuv420p',
             '-threads','4','-c:v','libx264','-preset','veryfast','-crf','16','-c:a','aac','-b:a','192k',
             '-movflags','+faststart','final.mp4'],work,900)
        progress(97)
        v,a=json.loads(run(['ffprobe','-v','error','-show_streams','-of','json','final.mp4'],work))['streams']
        if (v['codec_name']!='h264' or int(v['nb_frames'])!=total or a['codec_name']!='aac' or
            abs(float(a['duration'])-dur)>.1 or (v['width'],v['height'])!=(1920,1080)):
            raise ValueError('La película no pasó el control técnico.')
        run(['ffmpeg','-v','error','-xerror','-threads','3','-i','final.mp4','-f','null','-'],work,600)
        (work/'final.mp4').replace(folder/'video.mp4')
    return sha(folder/'video.mp4')
