"""Medidas orientativas de animales. Las coordenadas y recortes no se persisten."""
from functools import lru_cache
from pelicula import np,cv,RUNTIME
from motor import photo,sha

@lru_cache(maxsize=1)
def pose():
    import onnxruntime as ort
    path=RUNTIME/'ap10k.onnx'
    if not path.exists() or sha(path).lower()!='1cfd1c86e0d9e5d5f95178bcd95ee9a4e8386a624cd3c57519f27ff58cac7f28':
        raise ValueError('Modelo de rasgos no disponible o sin verificar.')
    opts=ort.SessionOptions()
    opts.intra_op_num_threads=2
    opts.inter_op_num_threads=1
    return ort.InferenceSession(str(path),opts,providers=['CPUExecutionProvider'])

def landmarks(image,box):
    w,h=image.size
    x,y,r,b=np.array(box)*[w,h,w,h]
    side=max(r-x,b-y)*1.25
    if side<100:return None
    scale=256/side
    m=np.float32([[scale,0,128-(x+r)*scale*.5],[0,scale,128-(y+b)*scale*.5]])
    crop=cv.warpAffine(np.asarray(image.convert('RGB')),m,(256,256))
    batch=np.stack([crop,crop[:,::-1]]).astype('f')
    batch=(batch-np.float32([123.675,116.28,103.53]))/np.float32([58.395,57.12,57.375])
    xx,yy=pose().run(None,{'input':np.ascontiguousarray(batch.transpose(0,3,1,2))})
    pts=np.stack([xx.argmax(2),yy.argmax(2)],2)[:,:3]/2.
    conf=np.minimum(xx.max(2),yy.max(2))[:,:3]
    pts[1,:,0]=255-pts[1,:,0]
    pts[1]=pts[1,[1,0,2]]
    return pts,conf,crop

def measure(points,confidence,crop):
    if not np.isfinite(points).all() or not np.isfinite(confidence).all() or confidence.min()<.65:return
    a,b,n=points.mean(0)
    span=float(np.linalg.norm(a-b))
    if span<16 or np.linalg.norm(points[0]-points[1],axis=1).max()>span*.16:return
    axis=(a-b)/span
    if axis[0]<0:axis=-axis
    down=np.array([-axis[1],axis[0]])
    center=(a+b)/2
    delta=(n-center)/span
    ratio=float(delta@down)
    if abs(delta@axis)>.53 or abs(axis[1])>.6 or not .12<ratio<1.42:return
    def sample(pt):
        x,y=np.rint(pt).astype(int)
        k=max(2,round(span*.11))
        if not k<=x<256-k or not k<=y<256-k:return
        return np.median(crop[y-k:y+k,x-k:x+k].reshape(-1,3),axis=0)
    top=sample(center-down*.32*span)
    muzzle=sample(n-down*.08*span)
    if top is None or muzzle is None:return
    return ratio,top,float(muzzle.mean()/max(1,top.mean()))

def variant(role,model,band,mask,bib):
    from morfologia import key
    import json,os
    from pathlib import Path
    # Reutilizar solo geometría cuantizada ya validada de la misma base y versión.
    code=f"v2-{role}-{key(model['base'])}-{band}-{mask}-{bib}"
    shape=list(model['shape'])
    shape[0]=round(shape[0]*(1-.045*band),3)
    shape[1]=round(shape[1]*(1+.105*band),3)
    spec=dict(code=code,shape=shape,mask=mask,bib=bib)
    store=os.getenv('CAMINO_MODELOS')
    if store:
        path=Path(store)/'perfiles'/(code+'.json')
        if path.is_file():
            try:
                prior=json.loads(path.read_text('utf8'))
                if prior==spec:return prior,True
            except (ValueError,OSError):pass
    return spec,False

def personalize(folder,p):
    from morfologia import base
    d=p['direction']
    if not d.get('model') or p['character']=='paisaje':return
    refs={}
    for i,(photo_info,e) in enumerate(zip(p['photos'],d['evidence'])):
        if not e.get('box') or 'rgb' not in e or photo_info['hash'] in refs:continue
        try:
            result=landmarks(photo(folder/f'{i}.img'),e['box'])
            traits=measure(*result) if result else None
            if traits:refs[photo_info['hash']]=traits
        except Exception:
            p['warnings'].append('No se pudo comprobar el rostro en la foto '+str(i+1)+'.')
    d['faces']=len(refs)
    def hold(reason):
        p['privateOnly']=True
        p['warnings'].append(reason+' Revisar parecido antes de publicar.')
        return reason
    if len(refs)<max(2,p.get('policy',{}).get('refs',2)):
        return hold('Faltan vistas claras y distintas de ojos y nariz.')
    ratios,colors,contrast=zip(*refs.values())
    ratio=float(np.median(ratios))
    tones=np.array(colors)/np.maximum(30,np.mean(colors,axis=1,keepdims=True))
    if len(ratios)>=3:
        good=np.abs(np.array(ratios)-ratio)<.26
        if sum(good)>len(ratios)/2 and not all(good):
            ratios=np.array(ratios)[good]
            colors=np.array(colors)[good]
            contrast=np.array(contrast)[good]
            tones=tones[good]
            ratio=float(np.median(ratios))
            p['warnings'].append('Se excluyó un ángulo con proporciones atípicas. Revisar el parecido.')
            p['privateOnly']=True
    if len(ratios)<max(2,p.get('policy',{}).get('refs',2)) or np.ptp(ratios)>.41 or np.max(np.ptp(tones,axis=0))>.45:
        return hold('Las proporciones o los tonos de las fotos no coinciden.')
    if d['french'] and ratio>.57:
        return hold('La longitud aparente del hocico no concuerda con la base de cara corta.')
    model=base(p['character'],p['breed'])
    baseline=.34 if d['french'] else .55 if p['character']=='felino' else .8
    band=int(np.clip(round((ratio-baseline)/.14),-2,2))
    mask=int(np.median(contrast)<.52 and d['french'] or d['mask'] and np.median(contrast)<.4) if p['character']=='canino' else 0
    spec,reused=variant(p['character'],model,band,mask,int(d['bib']))
    face_color=np.clip((np.median(colors,axis=0)/255)**1.35*1.22,.085,.95)
    d['coat']=np.round(.65*face_color+.35*np.array(d['coat']),3).tolist()
    d.update(shape=spec['shape'],mask=mask,variant=spec,ratio=round(ratio,2))
    return (f"{len(ratios)} vistas de ojos y nariz. Proporción nariz / separación de ojos {ratio:.2f}. "
            f"Ancho de cabeza ×{spec['shape'][0]} · hocico ×{spec['shape'][1]}. "
            +('Variante aprobada reutilizada.' if reused else 'Variante pendiente de aprobación.'))

def compare_render(p,folder):
    d=p['direction']
    if not d.get('variant') and not (d.get('provisional') and d.get('ratio') is not None):return
    # En la portada el animal ocupa el lado derecho. Comparar estructura, no identidad.
    from PIL import Image
    with Image.open(folder/'0.jpg') as frame:
        image=frame.crop((int(frame.width*.46),0,frame.width,frame.height)).convert('RGB')
    try:
        result=landmarks(image,[0,0,1,1])
        traits=measure(*result) if result else None
        if not traits:
            # Una segunda caja, localizada por el detector, sobre la misma portada.
            from vision_local import detect, SPECIES
            species=SPECIES.get((p.get('species') or '').lower().strip())
            animal=detect(image,species) if species else {}
            if animal.get('people'):
                p['privateOnly']=True
                p['warnings'].append('Posible persona en la portada.')
            elif animal.get('match') and animal.get('confidence',0)>=.80:
                detail=landmarks(image,animal['box'])
                traits=measure(*detail) if detail else None
    except Exception:traits=None
    reason=''
    if not traits:reason='No se pudieron distinguir ojos y nariz en el personaje 3D.'
    elif abs(traits[0]-d['ratio'])>.38:reason='La proporción del hocico animado difiere de las fotos.'
    if reason:
        p['privateOnly']=True
        p['warnings'].append(reason+' Revisar parecido.')
        d.pop('variant',None)
    return reason or 'Ojos y nariz localizados en la portada. Proporciones compatibles como orientación.'
