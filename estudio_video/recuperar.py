"""Segundo análisis privado. Nunca combinar fotos de distintos pedidos o contar dos veces un archivo."""
import numpy as np
from PIL import ImageOps
from motor import photo
from morfologia import base
from vision_local import SPECIES, detect, segunda_lectura
from rostro import landmarks,measure

def coincide(a,b,solo_apoyo=False):
    x,y,r,s=a
    u,v,w,h=b
    area=max(0,min(r,1-u)-max(x,1-w))*max(0,min(s,h)-max(y,v))
    first,second=(r-x)*(s-y),(w-u)*(h-v)
    iou=area/max(1e-6,first+second-area)
    # En brazos puede variar el límite del cuerpo. Solo sirve para corroborar especie.
    return iou>.60 or (solo_apoyo and iou>.50 and area>.93*min(first,second))

def recuperar(folder,p):
    if p.get('character')!='paisaje' or p.get('choice')=='paisaje':return
    expected=SPECIES.get((p.get('species') or '').lower().strip())
    if expected not in (15,16):return
    role='felino' if expected==15 else 'canino'
    model=base(role,p.get('breed'))
    # Sin inventar una raza ni guardar una variante en la biblioteca. Solo se
    # permite un borrador privado basado en tres rostros independientes.
    sin_raza=role=='canino' and not (p.get('breed') or '').strip()
    if sin_raza:model=dict(base='Canino sin raza registrada',french=False,shape=[1.,1.,1.,0.])
    if not model:return
    d=p['direction']
    threshold=max(3 if sin_raza else 2,p.get('policy',{}).get('refs',2))
    support=set()
    faces={}
    for i,(f,e) in enumerate(zip(p['photos'],d['evidence'])):
        if f['hash'] in support:continue
        im=None
        if e.get('animals')==0 or (e.get('match') and e.get('confidence',0)<.70):
            im=photo(folder/f'{i}.img')
            e=segunda_lectura(im,expected,e)
        if (e.get('animals')!=1 or not e.get('match') or
            e.get('confidence',0)<.5 or not e.get('box')):continue
        if im is None:im=photo(folder/f'{i}.img')
        other=detect(ImageOps.mirror(im),expected)
        if (not other.get('match') or other.get('animals')!=1 or other.get('confidence',0)<.67 or
            not coincide(e['box'],other['box'],e.get('people') and other.get('people'))):continue
        support.add(f['hash'])
        # Una toma con personas no aporta colores ni medidas. Un segundo animal invalida la toma.
        if e.get('people') or other.get('people') or e.get('portrait') or e['confidence']<.72:continue
        if 'rgb' not in e and not e.get('second'):continue
        pose=landmarks(im,e['box'])
        traits=measure(*pose) if pose else None
        if traits is None or pose[1].min()<.72:continue
        ratio,color,contrast=traits
        if model['french'] and ratio>.57:continue
        faces[f['hash']]=(i,ratio,color,dict(e,rgb=e.get('rgb',color)))
    if len(support)<threshold or not faces:return
    if threshold>2 and len(faces)<threshold:return
    colors=np.array([t[2] for t in faces.values()])
    ratios=[t[1] for t in faces.values()]
    tones=colors/np.maximum(30,np.mean(colors,axis=1,keepdims=True))
    if np.ptp(ratios)>.41 or np.max(np.ptp(tones,axis=0))>.45:return
    i,ratio,color,e=max(faces.values(),key=lambda t:t[3]['confidence'])
    shape=list(model['shape'])
    if sin_raza:
        if np.ptp(ratios)>.24 or np.max(np.ptp(tones,axis=0))>.32:return
        ratio=float(np.median(ratios))
        color=np.median(colors,axis=0)
        model['french']=ratio<.45
        shape[0]=round(float(np.clip(1-.22*(ratio-.8),.88,1.14)),3)
        shape[1]=round(float(np.clip(.64+.43*ratio,.74,1.18)),3)
        p['warnings'].append('Sin raza registrada. Proporciones estimadas de las fotos. Solo borrador privado.')
    # Anotación humana de esta referencia en un montaje privado, nunca de otra familia.
    reviewed=p.get('reviewedEars') or {}
    if (model['base']=='Criollo' and reviewed.get('source')==p['photos'][i]['hash'] and
        reviewed.get('kind')=='erect'):shape[3]=.95
    baseline=.34 if model['french'] else .55 if role=='felino' else .8
    shape[1]=round(shape[1]*float(np.clip(1+.6*(ratio-baseline),.88,1.12)),3)
    # El rostro pesa más que el centro del cuerpo, donde puede haber ropa o una manta.
    coat=(.72*np.array(color)+.28*np.array(e['rgb']))/255.
    d.pop('variant',None)
    d.update(model=model['base'],french=model['french'],shape=shape,
             coat=np.round(np.clip(1.22*coat**1.35,.085,.95),3).tolist(),
             bib=float(e.get('bib',0)>.36),mask=float(e.get('mask',0)>.32),
             provisional=True,reference=i+1,ratio=round(ratio,2))
    p.update(character=role,privateOnly=True)
    p['warnings']=[w for w in p['warnings'] if 'paisaje' not in w.lower()]
    p['warnings'].append(f'Borrador 3D con referencia principal en la foto {i+1}. Confirme identidad y parecido. Solo revisión privada.')
    p['team']=[t for t in p['team'] if t['role']!='Identidad']
    p['team'].append(dict(role='Identidad',decision=f"Segunda lectura · {model['base']}. Foto {i+1} para el rostro. {len(support)} tomas distintas con detección coincidente. Confirmar parecido."))
