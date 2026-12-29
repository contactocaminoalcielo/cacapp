"""El vuelo. Dedicatorias originales y semblanza compuesta con las cualidades de Orbit."""
import re, json, math, subprocess, tempfile, os, time
from pathlib import Path
from math import sin,cos
from PIL import Image,ImageDraw,ImageEnhance
from pelicula import cv,np,sound
from campanita import Prado
from motor import centered,wrap,width,photo,sha,run,ASSETS
from opciones import Decorado,INK,BROWN,bgr,mark,layer,over,blend,V,X,Y
from vuelo import ease,flight,FPS
import equipo

from control_cine import audit,reference

def pages(words):
    """Partir la dedicatoria por ideas antes de componer los renglones."""
    text=' '.join(words.split())
    if not text:return
    # Una pausa puede quedar en medio de un renglón. Las comillas de cierre
    # pertenecen al fragmento anterior. No cortar cifras, iniciales ni tratamientos.
    cuts={0:0}
    for match in re.finditer(r'[.,!?…;:]+[»”"\')\]]*(?=\s|$|[A-Za-zÁÉÍÓÚÑáéíóúñ¿¡])',text):
        k=match.end()
        sign=match.group()[0]
        if sign=='.' and re.search(r'\b(?:(?i:sr|sra|srta|dr|dra|ud|uds|pág|ej)|[A-ZÁÉÍÓÚÑ])\.$',
                                   text[:k]):
            continue
        cuts[k]=0 if sign in '.!?…' else 1 if sign==',' else 2
    cuts[len(text)]=0
    # Si una cláusula por sí sola desborda el espacio, buscar un enlace
    # adecuado entre palabras. Nunca añadir signos ni omitir texto.
    joins={'y','pero','aunque','cuando','porque','mientras','donde','para','hasta'}
    hanging={'de','del','a','el','la','las','los','un','una','en','por','con','que','mi','tu','nos','te','me'}|joins
    pauses=sorted(cuts)
    for begin,end in zip(pauses,pauses[1:]):
        segment=text[begin:end].strip()
        lines=wrap(segment,35,496)
        if len(lines)<=5:continue
        # Equilibrar los fragmentos sin dejar artículos o pronombres colgando.
        offset=text.index(segment,begin)
        while len(lines)>5:
            target=len(lines)/math.ceil(len(lines)/5)
            def cost(i):
                tail=lines[i-1].lower().split()
                head=lines[i].lower().split()
                return abs(i-target)+(2 if tail and tail[-1] in hanging else 0)-(.8 if head and head[0] in joins else 0)
            i=min(range(2,6),key=cost)
            for line in lines[:i]:
                token=line.strip()
                offset=text.index(token,offset)+len(token)
            cuts[offset]=3
            lines=lines[i:]
    # Preferir el menor número de pantallas y luego el punto a la coma.
    # El coste de equilibrio evita aislar una despedida de una sola palabra.
    stops=sorted(cuts)
    best={0:(0,None)}
    for i,end in enumerate(stops[1:],1):
        for begin in reversed(stops[:i]):
            chunk=text[begin:end].strip()
            if not chunk:continue
            if len(chunk)>420 and end in best:break
            lines=wrap(chunk,39,496)
            smaller=len(lines)>5
            # Conservar la letra habitual cuando ya hay una pausa disponible.
            if smaller and (begin!=stops[i-1] or len(wrap(chunk,35,496))>5):break
            if begin not in best:continue
            score=best[begin][0]+100+cuts[end]*12+smaller*6+((len(chunk)-85)/30)**2
            if len(chunk)<18:score+=18
            if end not in best or score<best[end][0]:best[end]=(score,begin)
    end=len(text)
    result=[]
    while end:
        if end not in best:raise ValueError('Revisar la longitud de la dedicatoria.')
        begin=best[end][1]
        result.append(text[begin:end].strip())
        end=begin
    yield from reversed(result)


def inscription(draw,copy,focus):
    from semblanza import key
    lines=wrap(copy,39,496)
    if len(lines)>5:
        fit(draw,copy,378,405,496,37,6,INK)
        return
    centered(draw,lines,378,405,39,INK)
    for row,line in enumerate(lines):
        for word in re.finditer(r'\w+',line):
            if key(word.group())==key(focus.strip(' .,')):
                x=378-width(line,39)/2+width(line[:word.start()],39)
                y=405+(row-(len(lines)-1)/2)*39*1.4+23
                draw.line((x,y,x+width(word.group(),39),y),fill=BROWN,width=2)
                return

def memories(p):
    from semblanza import ADJ,NOUNS,SPELLING,key
    special={
        'amorosa':'Qué amorosa eras. A tu lado, cualquier lugar se sentía como casa.',
        'fiel':'Fuiste tan fiel que aún sentimos tus pasos junto a los nuestros.',
        'tierna':'Eras tan tierna que hasta el silencio contigo era un abrazo.',
        'alegre':'Con tu manera alegre de vivir, nos enseñaste a celebrar lo pequeño.',
        'noble':'Tu corazón noble dejó una huella que el tiempo no borra.',
        'jugueton':'Bastaba verte tan juguetón para que empezara la diversión.',
        'curiosa':'Siempre curiosa, nos enseñaste a mirar el mundo con asombro.',
        'lealtad':'Tu lealtad nos acompañó incluso en los días más difíciles.',
        'amor':'Tu amor sigue vivo en cada rincón de nuestra casa.',
        'ternura':'Todavía nos abriga el recuerdo de tu ternura.',
        'alegria':'Tu alegría se nos contagia cada vez que te recordamos.',
        'compania':'Tu compañía convirtió tantos momentos sencillos en recuerdos preciosos.'}
    adjectives=['Siempre recordaremos lo {} que eras.','Gracias por ser tan {} con nosotros.',
                'Qué suerte haber compartido la vida con alguien tan {}.',
                'Al pensar en lo {} que eras, volvemos a sonreír.',
                'Nos queda el recuerdo de lo {} que fuiste.']
    nouns=['Guardamos tu {} en el corazón.','Gracias por regalarnos tu {}.',
           'Tu {} hizo más hermosa nuestra vida.','Aún sentimos tu {} muy cerca.',
           'Nunca olvidaremos tu {}.']
    other=['Así te recordamos','Una parte de tu historia','Lo que guardamos de ti',
           'Cuando pensamos en ti, recordamos estas palabras','Así vives en nuestra memoria']
    result=[]
    for i,raw in enumerate(p['qualities']):
        value=' '.join(raw.split()).rstrip(' .,')
        if not value:raise ValueError('Falta una cualidad.')
        k=key(value)
        word=SPELLING.get(k,value.lower())
        options=[special[k]] if k in special else []
        for j in range(5):
            n=(i+j)%5
            if k in ADJ or k in NOUNS:
                options.append((adjectives if k in ADJ else nouns)[n].format(word))
            options.append(other[n]+' · «'+value+'».')
        result.append(next(x for x in options if x not in result))
    return result

def turn(old,new,u):
    # Hoja flexible proyectada en el plano del libro. El borde inferior se adelanta.
    if u<=0:return old
    if u>=1:return new
    sheet=old.copy()
    sheet[:,720:]=new[:,720:]
    angle=math.pi*ease(u)
    lift=sin(angle)
    y=np.arange(838,dtype='f')[:,None]
    theta=angle+.21*lift*(y/838-.5)
    edge=682*np.cos(theta)
    x=np.arange(-720,720,dtype='f')[None,:]
    shadow=np.exp(-np.abs(x-edge+45*lift)/(15+65*lift))
    sheet=cv.multiply(sheet,cv.cvtColor(np.uint8(255-85*lift*shadow),cv.COLOR_GRAY2BGR),scale=1/255)
    # La cara anterior muestra la foto saliente y el reverso la dedicatoria entrante.
    v=x/np.where(abs(edge)<1,1,edge)
    a=np.clip(v,0,1)
    curve=np.sin(math.pi*a)*lift
    depth=lift*a
    sx=720+np.sign(edge)*682*(a+.065*curve)
    sy=405+(y-405+26*depth+29*curve)/(1+.14*depth)
    mask=(v>=0)&(v<=1)&(sy>=22-10*np.sin(math.pi*a))&(sy<790-10*np.sin(math.pi*a))
    face=cv.remap(old,sx,sy,cv.INTER_LINEAR)
    back=cv.remap(new,sx,sy,cv.INTER_LINEAR)
    cv.copyTo(back,np.uint8(np.broadcast_to(edge<0,v.shape)),face)
    light=np.clip(1+lift*(.17*np.cos(5*a)-.09-.14*a),.45,1.2)
    face=cv.multiply(face,cv.cvtColor(light,cv.COLOR_GRAY2BGR),dtype=cv.CV_8U)
    cv.copyTo(face,np.uint8(mask),sheet)
    return sheet

from vuelo import glow,W,H,SIZE
from math import pi
from pelicula import paint,card

def fireflies(im,t,night):
    for j in range(18):
        a=j/17
        phase=t*.63+2.39*j
        toward=ease((t-62.)/9.)
        x=.5+.49*sin(6.4*a+.33*t)+.052*sin(phase)
        y=.51+.39*cos(14.7*a+.47*t)+.064*cos(phase)
        x=x*(1.-toward)+(.5+.408*cos(2*pi*j/18+.1*t))*toward
        y=y*(1.-toward)+(.474+.38*sin(2*pi*j/18+.1*t))*toward
        x,y=round(x*W),round(y*H)
        strength=(.52+.39*sin(phase*2.))*(.31+night*.55)+.46*toward
        glow(im,x,y,19+int(11*cos(phase)),strength)
        if night>.2:
            cv.circle(im,(x,y),2,(174,220,255),-1,cv.LINE_AA)


def logo():
    art=Image.open(ASSETS/'img/logo.png').convert('RGBA')
    art=art.crop(art.getbbox())
    art=art.resize((337,round(337*art.height/art.width)),Image.Resampling.LANCZOS)
    layer=np.zeros((H,W,4),np.uint8)
    region=layer[H//2-art.height//2:H//2-art.height//2+art.height,W//2-168:W//2+169]
    region[:,:,:3]=(208,237,255)
    region[:,:,3]=np.asarray(art)[:,:,3]
    return layer

def night_run(camera,p,seconds):
    # Plano de Mono (segundos 68 a 75). El reloj local sincroniza alas, luces y carrera.
    title=card(p['name'],W*.5,H*.395,1040,104)
    mark=logo()
    speed=1.21 if p['character']=='felino' else 3.64
    def frame(elapsed):
        u=elapsed/seconds
        elapsed=7*u
        t=68+elapsed
        r=ease(u)
        im=camera.frame(t,angle=2.527+.601*r,height=.862+1.57*r,aim=1.119,
                        distance=4.88+6.18*u,run=1.,travel=t*speed,flare=.168)
        if im.shape[:2]!=(H,W):im=cv.resize(im,SIZE,interpolation=cv.INTER_CUBIC)
        night=ease((t-55)/15.)
        im=cv.transform(im,np.float32([[1.-.231*night,0,0,36*night],[0,1.-.559*night,0,7*night],
                                       [0,0,1.-.696*night,9*night]]))
        fireflies(im,t,night)
        flight(im,t,W*(.348+.326*u),H*(.518-.46*u+.051*sin(2.48*t)),max(9,39-31*u),.61,13)
        im=cv.convertScaleAbs(im,alpha=1.-.57*ease((elapsed-1.04)/2.38))
        paint(im,title,ease((elapsed-1.4)/1.1)*ease((5.06-elapsed)/.94))
        paint(im,mark,ease((elapsed-4.4)/.77)*ease((7-elapsed)/.97))
        return cv.copyMakeBorder(cv.resize(im,(1280,540),interpolation=cv.INTER_AREA),90,90,0,0,cv.BORDER_CONSTANT)
    return frame

def plan(p):
    out=[]
    def add(style,copy,seconds,**extra):
        out.append(dict(style=style,copy=copy,seconds=seconds,**extra))
    add('title',p['name'],8)
    for i,line in enumerate(memories(p)):
        pagina={} if not p.get('albumSeguro') else dict(pagina=i)
        foto=p['albumSeguro'][i][0]-1 if pagina else i
        add('photo',line,max(7,math.ceil(len(line)/15)+2),image=foto,mount='album',**pagina)
        for j,f in enumerate(p['phrases']):
            if f['after']!=i+1:continue
            for n,page in enumerate(pages(f['text'])):
                if page.strip():
                    extra=2 if p.get('styleChoice')=='lectura' else 0
                    add('quote',page,max(6,math.ceil(len(page)/13)+1)+extra,phrase=j,page=n)
    duration=sum(s['seconds'] for s in out)
    out[-1]['seconds']+=max(0,53-duration)+(-(max(53,duration)+7))%3
    add('end',p['name'],7)
    return out

def verify(p):
    if len(p['photos'])!=len(p['qualities']) or len(p['phrases'])!=2:
        raise ValueError('Selección incompleta.')
    if p['scenes']!=plan(p) or sum(s['seconds'] for s in p['scenes'])!=p['seconds']:
        raise ValueError('Cambió el montaje.')
    norm=lambda t:''.join(t.split())
    if [s['copy'] for s in p['scenes'] if s['style']=='photo']!=memories(p):
        raise ValueError('Falta una frase del álbum.')
    for j,f in enumerate(p['phrases']):
        transcript=''.join(s['copy'] for s in p['scenes'] if s.get('phrase')==j)
        if not transcript or norm(transcript)!=norm(f['text']):
            raise ValueError('Dedicatoria incompleta.')
    if p['seconds']<60:raise ValueError('Duración mínima de un minuto.')
    if p['seconds']>240:raise ValueError('Revisar duración del pedido.')

def prepare(folder,p):
    p['team']=[]
    equipo.identity(folder,p)
    from recuperar import recuperar
    recuperar(folder,p)
    equipo.proofread(p)
    equipo.editor(p)
    p['team'][-1]['decision']+=' Recuerdos · '+' / '.join(memories(p))
    scenes=plan(p)
    p.update(edition='album',scenes=scenes,seconds=sum(s['seconds'] for s in scenes))
    verify(p)

def fit(d,words,x,y,limit,size,rows,color):
    for fs in range(size,23,-2):
        lines=wrap(words,fs,limit)
        if len(lines)<=rows and all(width(l,fs)<=limit for l in lines):
            centered(d,lines,x,y,fs,color)
            return
    raise ValueError('Texto demasiado largo para la zona segura.')

def retrato_album(im,e):
    """Acercar solo mascotas pequeñas sin cortar la caja detectada ni ampliar píxeles."""
    if (not e.get('box') or not e.get('match') or e.get('people') or e.get('portrait')
            or e.get('confidence',0)<.8 or e.get('animals')!=1):return im
    x,y,r,b=e['box']
    if (r-x)*(b-y)>=.10:return im
    w,h=im.size
    lado=max(660,math.ceil(max((r-x)*w,(b-y)*h)*1.8))
    if lado>=min(w,h):return im
    u=min(w-lado,max(0,round((x+r)*w/2-lado/2)))
    v=min(h-lado,max(0,round((y+b)*h/2-lado/2)))
    return im.crop((u,v,u+lado,v+lado))

def imagen_album(original,p,foto):
    if not p.get('albumSeguro') or p.get('policy',{}).get('photos')!='auto':return original
    encuadre=retrato_album(original,p['direction']['evidence'][foto])
    if encuadre is original:return original
    # Verificar una vez por original. Calidad también revisará cada página ya compuesta.
    revisadas=p['direction'].setdefault('encuadresAlbum',{})
    if foto not in revisadas:
        from vision_local import detect,SPECIES
        lectura=detect(encuadre,SPECIES.get(p['species'].strip().lower()))
        revisadas[foto]=bool(lectura['match'] and not lectura['people'] and lectura.get('confidence',0)>=.70)
        if revisadas[foto]:
            equipo.note(p,'Fotografía',f'Foto {foto+1} · encuadre de la mascota verificado en el álbum.')
        elif lectura['people']:p['personas']=True  # Se usa la foto original completa.
        else:
            p['privateOnly']=True
            p['warnings'].append(f'Revisar el encuadre de la mascota en la foto {foto+1}.')
    return encuadre if revisadas[foto] else original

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

class Film(Decorado):
    def __init__(self,p):
        self.rng=np.random.default_rng(73)
        self.sky=self.daybreak()
        self.base=self.table()
        self.leaves=self.shade()
        if p.get('retratoPrivado'):
            self.camera=None
            return
        self.cat=p['character']=='felino'
        self.landscape=p['character']=='paisaje'
        # El servidor usa Mesa sin GPU. Componer texto y fotografías siempre a 1280 × 720.
        w,h=(768,432) if os.environ.get('CAMINO_EGL')=='1' else V
        self.french=p['direction'].get('french',False)
        self.new_camera=lambda w,h:Prado(w,h,felino=self.cat,coat=p['direction']['coat'],
                          landscape=self.landscape,french=self.french,breed=p['direction'].get('model'),
                          shape=p['direction'].get('shape'),bib=p['direction'].get('bib',0.),
                          mask=p['direction'].get('mask',0.),ratio=p['direction'].get('ratio'))

        self.camera=self.new_camera(w,h)
        self.camera.covered = os.getenv('CINE_GEOMETRIA') == '1'
        self.y,self.x=np.mgrid[0:1:180j,0:1:320j]

    def shot(self,folder,p,s,start):
        mode=s['style']
        duration=s['seconds']
        copy=s['copy']
        title=mode=='title'
        paper=Image.new('RGBA',V)
        d=ImageDraw.Draw(paper)
        if mode=='photo':
            foto=s['image']
            i=s.get('pagina',foto)
            original=clean_borders(imagen_album(photo(folder/f'{foto}.img'),p,foto))
            original=ImageEnhance.Brightness(original).enhance(min(p['photos'][foto]['gain'],1.14))
            original.thumbnail((1500,1500),Image.Resampling.LANCZOS)
            restored=equipo.restore(original)
            self.ref=bgr(restored)
            p['direction'].setdefault('sharpness',{})[str(i+1)]={'applied':restored is not original}
            def caption(draw):
                fit(draw,p['name'],378,136,545,36,2,BROWN)
                mark(draw,378,223,80,BROWN)
                inscription(draw,copy,p['qualities'][i].strip())
                mark(draw,378,605,46,BROWN)
                fit(draw,'Camino al Cielo',378,681,525,24,1,BROWN)
            previous=getattr(self,'pages',None)
            current=self.book(caption)
            self.pages=current
            def album_frame(t):
                if i and previous is not None and t<1.95:
                    self.pages=turn(previous,current,(t-(.62 if i==2 else .08))/1.29)
                else:self.pages=current
                try:return self.album(t if i==0 else t+4,t/duration if i%2==0 else 1-t/duration)
                finally:self.pages=current
            return album_frame
        if p.get('retratoPrivado'):
            from retrato_privado import retrato
            return retrato(folder,p,s,start,self.sky,fit)
        if mode=='end':
            self.camera.ctx.release()
            self.camera=self.new_camera(*((768,324) if os.environ.get('CAMINO_EGL')=='1' else SIZE))
            return night_run(self.camera,p,duration)
        if mode!='quote':
            mark(d,303,213,70,BROWN)
            if mode=='title':fit(d,'En memoria de',303,155,480,30,1,BROWN)
        else:mark(d,303,152,73,BROWN)
        fit(d,copy,303,351 if title else 369,496,76 if title else 39,
            2 if title else 5,INK)
        text=layer(paper)
        def frame(elapsed):
            u=elapsed/duration
            r=ease(u)
            t=start+elapsed
            walking=mode=='quote' and s['page']%2==1
            if walking:
                angle=1.29-.69*r
                img=self.camera.frame(t,angle=angle,distance=5.3-.5*r,
                      height=.69+.45*r,aim=.95,offset=.31,run=1.,travel=t*(1.21 if self.cat else 3.64))
            elif mode=='quote' and s['phrase']==0:
                img=self.camera.frame(t,angle=.59-.62*r,distance=3.92-.53*r,height=.62-.18*r,
                        nap=1.,aim=.48,offset=.305,look=-.11,flare=.25)
            else:
                img=self.camera.frame(t,angle=-.49+.83*r,distance=3.99-.48*r,height=.97+.38*r,
                        aim=1.08,offset=.305,look=-.25+.11*sin(t),tilt=.115*sin(1.53*t),flare=.32)
            if img.shape[:2]!=(Y,X):img=cv.resize(img,V,interpolation=cv.INTER_CUBIC)
            if title or self.landscape:
                flight(img,t,595+533*u,197+65*sin(t*1.9)-95*u,74-42*r,1.19+.44*cos(t*1.9),14)
            edge=.447+.009*np.sin(self.y*4.54+u*3.26)+.007*np.cos(self.y*10.+t*.52)
            m=np.clip((self.x-edge+.04)/.095,0,1)
            img=blend(self.sky,img,cv.resize(np.uint8(255*m*m*(3.-2.*m)),V))
            img=over(img,text,ease((elapsed-.3)/.71)*ease((duration-elapsed)/.6))
            return img
        return frame

def render(folder,p,progress):
    verify(p)
    if p.get('character') not in ('canino','felino') or not p['direction'].get('model'):
        from retrato_privado import preparar_retrato
        preparar_retrato(p)
    for i,f in enumerate(p['photos']):
        if sha(folder/f'{i}.img')!=f['hash']:raise ValueError('Cambió una fotografía.')
    film=Film(p)
    try:
        equipo.photography(folder,p,film)
        return encode(film,folder,p,progress)
    finally:
        if film.camera is not None:film.camera.ctx.release()

def encode(film,folder,p,progress):
    duration=p['seconds']
    total=duration*FPS
    checks={}
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        work=Path(tmp)
        sound(work/'mix.wav',duration,p['scenes'])
        equipo.mix(p,work/'mix.wav')
        progress(4)
        timings=p['stageSeconds']={}
        cmd=['ffmpeg','-v','error','-nostdin','-f','rawvideo','-pix_fmt','bgr24','-s',f'{X}x{Y}',
             '-r',str(FPS),'-i','pipe:0','-i','mix.wav','-vf','scale=1920:1080:flags=lanczos,setsar=1',
             '-c:v','libx264','-pix_fmt','yuv420p','-threads','1' if p.get('serie') else '3','-preset','veryfast','-crf','16',
             '-c:a','aac','-b:a','192k','-movflags','+faststart','final.mp4']
        with subprocess.Popen(cmd,stdin=subprocess.PIPE,cwd=work) as encoder:
            k=0
            last=None
            for i,s in enumerate(p['scenes']):
                started=time.monotonic()
                shot=film.shot(folder,p,s,k/FPS)
                count=s['seconds']*FPS
                for j in range(count):
                    img=shot(j/FPS)
                    if s['style'] in ('title','quote','end') and j==(FPS if s['style']=='end' else count//2):
                        if p.get('retratoPrivado'):
                            checks[k//12]=shot.testigo(img,j/FPS)
                        else:
                            checks[k//12]=reference(film.camera,shot,j/FPS,img)
                    if j==count//2:
                        jpg=cv.imencode('.jpg',cv.resize(img,(960,540)))[1]
                        (work/'frame.jpg').write_bytes(jpg.tobytes())
                        (work/'frame.jpg').replace(folder/f'{i}.jpg')
                    if j<14 and last is not None and not (s['style']=='photo' and p['scenes'][i-1]['style']=='photo'):
                        a=ease(j/14)
                        img=cv.addWeighted(last,1-a,img,a,0)
                    if k<20 or total-k<22:
                        img=cv.convertScaleAbs(img,alpha=ease(min(k,total-k-1)/20))
                    encoder.stdin.write(img.tobytes())
                    k+=1
                    if k%48==0:progress(4+int(90*k/total))
                last=img
                key=s['style']
                timings[key]=round(timings.get(key,0)+time.monotonic()-started,3)
            encoder.stdin.close()
            if encoder.wait(timeout=120):raise ValueError('Error al comprimir la película.')
        progress(96)
        started=time.monotonic()
        v,a=json.loads(run(['ffprobe','-v','error','-show_streams','-of','json','final.mp4'],work))['streams']
        if (v['codec_name']!='h264' or int(v['nb_frames'])!=total or a['codec_name']!='aac' or
            a['channels']!=2 or v['avg_frame_rate']!='24/1' or
            abs(float(a['duration'])-duration)>.1 or (v['width'],v['height'])!=(1920,1080)):
            raise ValueError('Archivo incompleto o audio desincronizado.')
        p['qualityReport']=audit(folder,p['scenes'],work/'final.mp4',checks)
        if p.get('retratoPrivado'):
            p['qualityReport']['retratos']=p['qualityReport'].pop('presence')
        equipo.quality(p,folder)
        timings['quality']=round(time.monotonic()-started,3)
        (work/'final.mp4').replace(folder/'video.mp4')
    return sha(folder/'video.mp4')
