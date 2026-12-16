"""Equipo de producción local. Cada etapa devuelve decisiones, nunca permisos."""
import wave
from pelicula import cv
import numpy as np
from vision_local import profile, SPECIES, detect
from morfologia import adapt
from PIL import Image
import criterio

def note(p,role,decision):
    p.setdefault('team',[]).append(dict(role=role,decision=decision))

def identity(folder,p):
    protected=p.get('privateOnly',False)
    profile(folder,p)
    p['privateOnly'] |= protected
    adapt(p)
    d=p['direction']
    refs=len({f['hash'] for f,e in zip(p['photos'],d['evidence']) if 'rgb' in e})
    minimum=p.get('policy',{}).get('refs',2)
    if refs<minimum and p['character']!='paisaje':
        p.update(character='paisaje',privateOnly=True)
        d.pop('model',None)
        d['coat']=None
        p['warnings'].append(f'Se requieren {minimum} referencias distintas. Revisar paisaje en privado.')
    note(p,'Identidad',f"Referencias distintas de pelaje · {refs}. "+(
         'Base compatible con la raza registrada · '+d['model'] if d.get('model') else 'Paisaje sin personaje.'))

def editor(p):
    pref=p.get('preference') or {}
    option=p.get('choice') or 'normal'
    learned=False
    pace=p.get('policy',{}).get('pace','auto')
    if p.get('automatic') and pace!='auto':option=pace
    if pace=='auto' and p.get('automatic') and pref.get('count',0)>=5 and pref.get('votes',0)>=.8*pref['count'] and pref.get('style')=='lectura':
        option='lectura'
        learned=True
    criterio.apply(p,option)
    if option=='paisaje':p['direction'].pop('model',None)
    reason=f"Elegido en {pref['votes']} de {pref['count']} ajustes aprobados de esta especie." if learned else (
        'Ajuste manual.' if p.get('automatic') is False else 'Ritmo de la serie.')
    if p.get('automatic') and pace!='auto':reason='Ritmo definido por administración.'
    note(p,'Montaje',criterio.OPTIONS[option]+'. '+reason)

def camera(e,w,h):
    # Coordenadas del lienzo de 1280 x 564. La toma termina en el original entero.
    if not e.get('box') or e.get('people') or e.get('confidence',0)<.6:
        return (1.,0.,0.)
    x,y,r,b=e['box']
    scale=min(1280/w,564/h)
    w,h=w*scale,h*scale
    # Reservar margen entre la mascota y cada borde, incluso en el primer plano.
    zoom=max(1.,min(1.52,1140/max(1,(r-x)*w),500/max(1,(b-y)*h)))
    def offset(a,b,extent,limit):
        delta=(.5-(a+b)/2)*extent*zoom
        room=max(0,(extent*zoom-limit)/2)
        return max(-room,min(room,delta))
    return (zoom,offset(x,r,w,1280),offset(y,b,h,564))

def restore(image):
    # Modificar solo luminancia. Evitar inventar textura en imágenes oscuras o ruidosas.
    lab=cv.cvtColor(np.asarray(image.convert('RGB')),cv.COLOR_RGB2LAB)
    y=lab[:,:,0].astype('f')
    detail=y-cv.GaussianBlur(y,(5,5),.95)
    if np.median(np.abs(detail))>6 or y.std()<8:return image
    broad=y-cv.GaussianBlur(y,(0,0),6)
    delta=np.where(np.abs(detail)>2,.23*detail,0)+.065*broad
    lab[:,:,0]=np.clip(y+np.clip(delta,-6,6),0,255).round().astype('uint8')
    return Image.fromarray(cv.cvtColor(lab,cv.COLOR_LAB2RGB))

def photography(folder,p,film):
    expected=SPECIES.get((p.get('species') or '').strip().lower())
    d=p['direction']
    d['moves']={}
    framed=retry=0
    for s in p['scenes']:
        if s['style']!='photo':continue
        i=s['image']
        f=p['photos'][i]
        e=d['evidence'][i]
        move=(1.,0.,0.) if s.get('mount')=='album' or p.get('policy',{}).get('photos')=='full' else camera(e,f['width'],f['height'])
        d['moves'][i]=move
        if move[0]<=1:continue
        # Verificar la composición renderizada con una segunda inferencia de YOLOX.
        sample=film.shot(folder,p,s,0)(0)[78:642,640:]
        check=detect(Image.fromarray(sample[:,:,::-1]),expected)
        if check['people']:
            p['privateOnly']=True
            p['warnings'].append(f'Posible persona en el encuadre {i+1}. Revisar en privado.')
        if not check['match'] or check['people'] or check.get('confidence',0)<.55:
            d['moves'][i]=(1.,0.,0.)
            retry+=1
        else:framed+=1
    note(p,'Fotografía',f'Nitidez adaptativa en luminancia. Acercamientos verificados · {framed}. Fotos completas · {len(p["photos"])-framed}. Encuadres corregidos · {retry}.')

def mix(p,path):
    with wave.open(str(path),'rb') as track:
        params=track.getparams()
        if params.sampwidth!=2 or params.nchannels!=2:raise ValueError('Formato de mezcla inesperado.')
        samples=np.frombuffer(track.readframes(params.nframes),dtype='<i2').astype('f')
    peak=float(np.max(np.abs(samples)))
    rms=float(np.sqrt(np.mean(samples*samples)))
    if rms<32:raise ValueError('Mezcla sin volumen suficiente.')
    gain=min(30000/peak,1.4,max(.65,4200/rms))
    if p.get('policy',{}).get('audio')=='soft':gain*=10**(-3/20)
    with wave.open(str(path),'wb') as track:
        track.setparams(params)
        track.writeframes((samples*gain).astype('<i2').tobytes())
    note(p,'Sonido',f'Ajuste estéreo de {20*np.log10(gain):+.1f} dB con límite de pico.')

def quality(p,folder=None):
    report=p['qualityReport']
    if report['shots']!=len(p['scenes']) or report['samples']!=p['seconds']*2:
        raise ValueError('Faltan controles de imagen.')
    checked=0
    if folder:
        species=SPECIES.get((p.get('species') or '').strip().lower())
        for index,scene in enumerate(p['scenes']):
            if scene['style']!='photo':continue
            i=scene['image']
            with Image.open(folder/f'{index}.jpg') as frame:
                check=detect(frame.crop((frame.width//2,0,frame.width,frame.height)).convert('RGB'),species)
            checked+=1
            if check['people'] and not p['direction']['evidence'][i]['people']:
                p['privateOnly']=True
                p['warnings'].append(f'Posible persona en la vista previa de la foto {i+1}.')
            if not check['match'] and p['direction']['evidence'][i]['match']:
                p['privateOnly']=True
                p['warnings'].append(f'Comprobar la mascota en la foto {i+1}. El detector perdió la referencia en el montaje.')
    if p.get('policy',{}).get('review')=='strict':
        p['privateOnly']=True
        p['warnings'].append('Revisión estricta. Este corte solo admite aprobación privada.')
    note(p,'Control de calidad',f"{report['samples']} muestras de imagen y audio verificado. Fotos revisadas de nuevo · {checked}. Pendiente de revisión humana.")
