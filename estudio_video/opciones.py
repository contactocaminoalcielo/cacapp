"""Tres tratamientos de montaje. Ensayo local independiente de la película entregada."""
from pathlib import Path
from functools import lru_cache
import sys,math,subprocess,tempfile
from math import sin,cos,pi
from PIL import Image,ImageDraw,ImageFont
from campanita import Prado,cv,np,ease
from motor import photo,sha,font
from vuelo import flight,W,H,glow


X,Y=1280,720
FPS=24
LEN=9
V=(X,Y)
INK=(56,45,38)
BROWN=(123,85,45)
HONEY=(226,191,119)
WHITE=(255,247,227)
NAVY=(17,28,33)
def textile(w,h,rng):
    v=np.array(rng.normal(0,2.46,(h,w)),dtype='f')
    v+=cv.resize(rng.normal(0,1.58,(h//9,w//9)).astype('f'),(w,h),interpolation=cv.INTER_CUBIC)
    v+=cv.resize(rng.normal(0,1.94,(h//34,w//34)).astype('f'),(w,h),interpolation=cv.INTER_CUBIC)
    return v

@lru_cache(None)
def typeface(name,sz):
    f=font(sz,name)
    if name=='Nunito':f.set_variation_by_name('SemiBold')
    return f

def text(d,xy,label,size,color,face='GARA.TTF',tracking=0,anchor='mm'):
    f=typeface(face,size)
    if not tracking:
        d.text(xy,label,fill=color,font=f,anchor=anchor)
    else:
        w=sum(f.getlength(c) for c in label)+tracking*(len(label)-1)
        x,y=xy
        if anchor=='mm':x-=w/2
        for ch in label:
            d.text((x,y),ch,fill=color,font=f,anchor='lm')
            x+=f.getlength(ch)+tracking

def star(d,x,y,r,color):
    d.polygon([(x+r*cos(i*pi/4)*(.29 if i%2 else 1),y+r*sin(i*pi/4)*(.29 if i%2 else 1)) for i in range(8)],fill=color)

def mark(d,x,y,r,c):
    d.line((x-r,y,x-17,y),fill=c,width=1)
    d.line((x+17,y,x+r,y),fill=c,width=1)
    star(d,x,y,8,c)

def bgr(p):return cv.cvtColor(np.asarray(p),cv.COLOR_RGB2BGR)

def blend(a,b,w):
    k=cv.cvtColor(w,cv.COLOR_GRAY2BGR)
    return cv.add(cv.multiply(a,255-k,scale=1/255),cv.multiply(b,k,scale=1/255))

def fade(a,b,k):
    return cv.addWeighted(a,1.-k,b,k,0)

def crop(img,w,h,z=1.,ax=.5,ay=.5):
    h0,w0=img.shape[:2]
    scale=z*max(w/w0,h/h0)
    return cv.warpAffine(img,np.float32([[scale,0,(w-scale*w0)*ax],[0,scale,(h-scale*h0)*ay]]),(w,h),flags=cv.INTER_LINEAR,borderMode=cv.BORDER_REFLECT_101)

def layer(image):
    return cv.cvtColor(np.asarray(image),cv.COLOR_RGBA2BGRA)

def over(img,rgba,amount=1.):
    if amount<=0:return img
    m=cv.convertScaleAbs(rgba[:,:,3],alpha=amount)
    return blend(img,rgba[:,:,:3].copy(),m)

class Decorado:
    def table(self):
        yy,xx=np.mgrid[-1:1:720j,-1:1:1280j]
        wood=(5*np.sin(143*xx+4*np.cos(yy*1.5+xx*5))+3*np.sin(293*xx+yy*5)+textile(X,Y,self.rng)*1.68)
        light=1.2-.27*xx-.22*yy**2
        return np.uint8(np.clip((wood[:,:,None]+np.float32([37,58,82]))*light[:,:,None],0,255))

    def daybreak(self):
        y,x=np.mgrid[0:1:720j,0:1:1280j]
        v=(.19+.81*y**1.88)[:,:,None]
        return np.clip((1-v)*np.array([237,248,255])+v*np.array([151,204,247])+textile(X,Y,self.rng)[:,:,None]*.64,0,255).astype('uint8')

    def book(self,caption=None):
        p=Image.new('RGB',(1440,838),(54,68,57))
        d=ImageDraw.Draw(p)
        for m in [9,14]:
            d.rounded_rectangle((m,m,1439-m,837-m),radius=17,outline=(190,155,101),width=1)
        for j in range(15):
            d.rounded_rectangle((30+j//2,28-j//3,1409-j//2,807-j),radius=8,fill=(179+j*4,157+j*4,121+j*5),outline=(133+j*6,118+j*6,92+j*6))
        d.rounded_rectangle((38,24,1402,790),radius=6,fill=(248,238,215))
        if caption:
            caption(d)
        else:
            text(d,(378,132),self.name.upper(),23,BROWN,'Nunito',7)
            mark(d,378,200,87,(174,131,68))
            pieces=self.words.split()
            lines=[' '.join(pieces[:2]),' '.join(pieces[2:4]),' '.join(pieces[4:])]
            assert ' '.join(lines)==self.words
            for i,s in enumerate(lines):
                text(d,(377,332+79*i),s,63,INK,'GARAIT.TTF' if i==2 else 'GARA.TTF')
            d.line((321,637,435,637),fill=(188,146,86),width=1)
            text(d,(378,687),'CAMINO AL CIELO',15,BROWN,'Nunito',4)
        # Una copia montada en la hoja, con cuatro esquineras y lomo de encuadernación.
        if caption:
            h,w=self.ref.shape[:2]
            scale=min(570/w,625/h)
            w,h=max(1,round(w*scale)),max(1,round(h*scale))
            x,y=1062-w//2,399-h//2
        else:
            w,h=568,426
            x,y=778,159
        d.rectangle((x-12,y-12,x+w+12,y+h+12),fill=(210,189,154))
        d.rectangle((x-10,y-10,x+w+10,y+h+10),fill=(255,251,237))
        p.paste(Image.fromarray(cv.cvtColor(cv.resize(self.ref,(w,h),interpolation=cv.INTER_AREA),cv.COLOR_BGR2RGB)),(x,y))
        for dx,dy in [(0,0),(1,0),(0,1),(1,1)]:
            a=x+w*dx+(dx*2-1)*12
            b=y+h*dy+(dy*2-1)*12
            d.polygon([(a,b),(a+52*(1-dx*2),b),(a,b+52*(1-dy*2))],fill=(143,110,71))
        if not caption:text(d,(1062,676),self.quality,54,INK,'GARAIT.TTF')
        img=bgr(p).astype('f')
        yy,xx=np.mgrid[-1:1:838j,-1:1:1440j]
        light=1.-.045*xx+.018*np.cos(8.*abs(xx))-.058*yy
        light-=.31*np.exp(-np.abs(xx)*32.)+.062*np.exp(-np.abs(xx)*5)
        light-=.082*np.exp(-np.abs(xx-1.)*25.)
        img=img*light[:,:,None]+textile(1440,838,self.rng)[:,:,None]
        spacing=np.linspace(0,1,1440)
        arch=np.float32(15.*np.sin(pi*abs(2*spacing-1))**.54)
        return cv.remap(np.clip(img,0,255).astype('uint8'),np.float32(np.broadcast_to(np.arange(1440),(838,1440))),
                        np.float32(np.arange(838)[:,None]+arch[None,:]*.71),cv.INTER_LINEAR,borderMode=cv.BORDER_REPLICATE)

    def shade(self):
        canvas=np.zeros((500,840),np.uint8)
        for origin in ((763,-23),(-65,472)):
            for j in range(23):
                x0,y0=origin
                x=x0+self.rng.integers(-177,219)
                y=y0+self.rng.integers(-123,166)
                cv.ellipse(canvas,(x,y),(62,21),int(self.rng.integers(0,180)),0,360,60,-1)
        return cv.GaussianBlur(canvas,(61,61),13)

    def album(self,t,u):
        # Cámara por encima del libro. El giro convergente conserva el contacto con la mesa.
        z=1.11-.16*ease(u)
        angle=-.052+.089*ease(u)
        corners=[]
        for a,b in [(-1,-1),(1,-1),(1,1),(-1,1)]:
            dx=a*546*z
            dy=b*302*z
            k=1.+.047*b-.02*a
            corners.append([633-24*cos(pi*u)+(dx*cos(angle)-dy*sin(angle))*k,
                            349+9*cos(pi*u)+(dy*cos(angle)+dx*sin(angle))*k])
        dst=np.float32(corners)
        M=cv.getPerspectiveTransform(np.float32([[0,0],[1439,0],[1439,837],[0,837]]),dst)
        cast=np.zeros((Y//4,X//4),np.uint8)
        cv.fillConvexPoly(cast,np.int32((dst+[6,15])/4),197)
        cast=cv.resize(cv.GaussianBlur(cast,(25,25),6),V)
        img=cv.multiply(self.base,cv.cvtColor(255-cast,cv.COLOR_GRAY2BGR),scale=1/255)
        cv.warpPerspective(self.pages,M,V,dst=img,borderMode=cv.BORDER_TRANSPARENT)
        off=int(83+28*sin(t*.595))
        shade=cv.resize(self.leaves[64:424,off:off+640],V)
        cv.multiply(img,cv.cvtColor(255-shade,cv.COLOR_GRAY2BGR),scale=1/255,dst=img)
        if t<3.7:
            # Las alas atraviesan el margen de la página y abandonan el libro.
            small=cv.resize(img,(1536,864))
            flight(small,t,862+254*t,109+29*sin(t*2),57+17*sin(1.4*t),1.1,13)
            img=cv.resize(small,V,interpolation=cv.INTER_AREA)
        return img

class Test(Decorado):
    def __init__(self,job):
        import estudio as e
        self.job=job
        self.home=e.JOBS/job['id']
        src=self.home/'1.img'
        if sha(src)!=job['photos'][1]['hash']:raise ValueError('La foto no coincide')
        self.ref=bgr(photo(src))
        self.words=job['scenes'][3]['copy']
        self.name=job['name']
        self.quality=job['qualities'][1]
        self.rng=np.random.default_rng(73)
        self.canvas=Prado(W,H,felino=True)
        self.pages=self.book()
        self.layout=self.copy()
        self.sky=self.daybreak()
        self.base=self.table()
        self.angles=self.rng.uniform(0,1,(46,4))
        self.leaves=self.shade()
        self.cache={}

    def copy(self):
        layers=[]
        for i in range(4):
            p=Image.new('RGBA',V)
            d=ImageDraw.Draw(p)
            if i<2:
                text(d,(640,657),self.quality if i else self.words,46 if i else 42,WHITE,'GARAIT.TTF' if i else 'BASKVILL.TTF')
                if i:mark(d,640,612,64,HONEY)
            else:
                text(d,(107,205),self.name.upper(),19,(118,75,39),'Nunito',6,'lm')
                d.line((107,242,213,242),fill=(143,95,52),width=2)
                star(d,232,242,6,(143,95,52))
                if i==2:
                    words=self.words.split()
                    for j,s in enumerate([' '.join(words[:2]),' '.join(words[2:4]),' '.join(words[4:])]):
                        text(d,(102,314+67*j),s,57,INK,'GARAIT.TTF' if j==2 else 'GARA.TTF',anchor='lm')
                else:
                    text(d,(102,345),self.quality,81,INK,'GARAIT.TTF',anchor='lm')
            layers.append(layer(p))
        return layers
    def scene(self,i,t):
        # La mirada del personaje y la foto comparten el eje de cámara.
        u=t/LEN
        r=ease((t-.06)/4.28)
        if i==0:
            im=np.empty((Y,X,3),np.uint8)
            im[:]=NAVY[::-1]
            alpha=ease((t-4.076)/.52)
            if alpha<1.:
                raw=self.canvas.frame(t+4.7,angle=.419-r*.356,distance=3.36-r*.538,
                      height=1.19,aim=1.24,offset=-.12+.189*r,look=.135-.148*r,tilt=.078*sin(1.2*t),flare=.24)
                im[69:601]=crop(raw,X,532)
            if alpha>.0:
                pic=crop(self.ref,1280,532,1.018+.059*ease((t-4.29)/4.71),.405,.157)
                im[69:601]=pic if alpha>=1. else fade(im[69:601],pic,alpha)
            z=sin(pi*alpha)
            if z>0:glow(im,590,236,563,z*.77)
            available=ease((t-.14)/.45)*ease((4.19-t)/.47)
            other=ease((t-4.54)/.61)*ease((LEN-t)/.48)
            if available>0:im=over(im,self.layout[0],available)
            if other>0:im=over(im,self.layout[1],other)
            return im
        if i==1:return self.album(t,u)
        # Recuerdo como transición de la misma escena. Fotografía a sangre a la derecha.
        alpha=ease((t-3.76)/1.81)
        if alpha<1.:
            raw=self.canvas.frame(21.6+t,angle=.54-.39*r,distance=3.83-.45*r,
                      height=.67,aim=.514,offset=.305,nap=1.,look=-.09,flare=.27)
            img=crop(raw,X,Y,1.,.696,.5)
        if alpha>0.:
            pic=crop(self.ref,884,Y,1.+.048*ease((t-4.78)/4.2),.48,.28)
            pic=cv.copyMakeBorder(pic,0,0,396,0,cv.BORDER_REPLICATE)
            img=pic if alpha>=1. else fade(img,pic,alpha)
        y,x=np.mgrid[0:1:180j,0:1:320j]
        edge=.417+.022*np.sin(y*4.54+u*3.26)+.012*np.cos(y*10.+t*.52)+.118*sin(pi*alpha)
        m=np.clip((x-edge+.127)/.247,0,1)
        mask=cv.resize(np.uint8(255*(m*m*(3.-2.*m))),V)
        img=blend(self.sky,img,mask)
        glow(img,560+int(76*sin(t*.65)),132,356,.255+.314*sin(pi*alpha))
        if t<4.7:img=over(img,self.layout[2],ease(t/.63)*ease((4.7-t)/.53))
        else:img=over(img,self.layout[3],ease((t-4.7)/.75)*ease((LEN-t)/.54))
        for a,b,c,d in self.angles:
            x=int(X*(.456+.147*a+.031*sin(t+5.*d)))
            y=int(Y*((b-.051*t+.015*cos(2.52*t+d))%1))
            glow(img,x,y,int(4+14*d),.71*(.71+cos(t*2.+c*6.)*.23))
        return img

    def generate(self,output):
        path=output/'Mono-tres-montajes.mp4'
        with tempfile.TemporaryDirectory(dir=output) as tmp:
            out=Path(tmp)
            audio=out/'musica.wav'
            from pelicula import sound
            sound(audio,LEN*3,[dict(seconds=LEN)]*3)
            cmd=['ffmpeg','-v','error','-nostdin','-f','rawvideo','-pix_fmt','bgr24','-s','1280x720','-r','24',
                 '-i','pipe:0','-i',str(audio),'-c:v','libx264','-threads','3','-crf','16','-preset','veryfast',
                 '-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-movflags','+faststart',str(out/'cortes.mp4')]
            with subprocess.Popen(cmd,stdin=subprocess.PIPE) as enc:
                for i in range(3):
                    for j in range(FPS*LEN):
                        img=self.scene(i,j/FPS)
                        f=ease(min(j,FPS*LEN-1-j)/9)
                        if f<1:img=cv.convertScaleAbs(img,alpha=f)
                        enc.stdin.write(img.tobytes())
                    print('Estilo',i+1,flush=True)
                enc.stdin.close()
                if enc.wait()!=0:raise RuntimeError('Comprobar FFmpeg')
            subprocess.run(['ffmpeg','-v','error','-xerror','-threads','3','-i',str(out/'cortes.mp4'),'-f','null','-'],check=True)
            (out/'cortes.mp4').replace(path)


if __name__=='__main__':
    import estudio as e
    target=Path(sys.argv[1])
    target.mkdir(exist_ok=True,parents=True)
    job=next(j for j in e.all_jobs() if j.get('character')=='felino' and j.get('edition')=='prado')
    demo=Test(job)
    for i in range(3):
        for k,t in enumerate((2.71,6.69)):
            img=demo.scene(i,t)
            cv.imwrite(str(target/f'estilo-{i+1}-{k}.jpg'),img,[cv.IMWRITE_JPEG_QUALITY,96])
    if '--render' in sys.argv:demo.generate(target)
