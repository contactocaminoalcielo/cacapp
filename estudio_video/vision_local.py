"""Análisis orientativo local. Ninguna detección acredita identidad ni consentimiento."""
from functools import lru_cache
from pelicula import RUNTIME, np, cv
from motor import photo, sha
from montaje_youtube import seleccion_youtube, evaluar_foto

MODEL='c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063'
SPECIES={'perro':16,'canino':16,'gato':15,'felino':15}

@lru_cache(1)
def detector():
    import onnxruntime as ort
    path=RUNTIME/'yolox.onnx'
    if not path.exists() or sha(path).lower()!=MODEL:
        raise ValueError('Ejecuta preparar_cine.ps1 para instalar el detector local verificado.')
    options=ort.SessionOptions()
    options.intra_op_num_threads=3
    options.inter_op_num_threads=1
    net=ort.InferenceSession(str(path),options,providers=['CPUExecutionProvider'])
    grids=[]
    for step in (8,16,32):
        y,x=np.mgrid[:640//step,:640//step]
        grids.append(np.stack([x,y,np.full_like(y,step)],-1).reshape(-1,3))
    return net,np.concatenate(grids)

def inspect(path,expected):
    return detect(photo(path),expected)

def segunda_lectura(im,expected,first):
    """Una duda de contraste se puede resolver con dos vistas consistentes.
    Las alertas de personas, varias mascotas y especie distinta se mantienen."""
    from PIL import ImageOps
    if (expected not in (15,16) or first.get('people') or first.get('portrait')
            or first.get('animals') not in (0,1)
            or first['animals']==1 and not first.get('match')
            or first.get('confidence',0)>=.70):
        return first
    # Limitar memoria incluso con fotos de alta resolución. Sin recortar bordes.
    small=im.copy() if max(im.size)<=800 else im.resize(tuple(max(1,round(800*x/max(im.size))) for x in im.size))
    other=detect(ImageOps.mirror(small),expected)
    if other.get('people'):return dict(first,people=True)
    if not other.get('match') or other.get('confidence',0)<.82:return first
    enhanced=detect(ImageOps.autocontrast(small,cutoff=1),expected)
    if enhanced.get('people'):return dict(first,people=True)
    if not enhanced.get('match') or enhanced.get('confidence',0)<.82:return first
    def same(a,b):
        x,y,r,s=a
        u,v,w,h=b
        overlap=max(0,min(r,w)-max(x,u))*max(0,min(s,h)-max(y,v))
        return overlap/max(1e-6,(r-x)*(s-y)+(w-u)*(h-v)-overlap)>=.72
    x,y,r,s=other['box']
    if not same(enhanced['box'],[1-r,y,1-x,s]):return first
    if first.get('box') and not same(enhanced['box'],first['box']):return first
    # Conservar pelaje y marcas del original. El contraste artificial no aporta color.
    return dict(first,animals=1,match=True,box=enhanced['box'],second=True,
                confidence=min(other['confidence'],enhanced['confidence']))

def detect(im,expected):
    net,grid=detector()
    ratio=640/max(im.size)
    w,h=[max(1,round(n*ratio)) for n in im.size]
    rgb=np.asarray(im.resize((w,h)))
    data=np.full((640,640,3),114,dtype=np.float32)
    data[:h,:w]=rgb
    out=net.run(None,{net.get_inputs()[0].name:data.transpose(2,0,1)[None]})[0][0]
    candidates=[]
    human=False
    for category in (0,15,16):
        scores=out[:,4]*out[:,5+category]
        if category==0:
            human=bool(scores.max()>.19)
            continue
        idx=np.where(scores>.4)[0]
        if not len(idx):continue
        strides=grid[idx,2:3]
        centers=(out[idx,:2]+grid[idx,:2])*strides
        sizes=np.exp(out[idx,2:4])*strides
        rects=np.hstack([centers-sizes*.5,sizes])
        for k in cv.dnn.NMSBoxes(rects.tolist(),scores[idx].tolist(),.4,.48):
            x,y,a,b=rects[k]
            candidates.append((category,float(scores[idx[k]]),x,y,a,b))
    result=dict(people=human,animals=len(candidates),match=False,portrait=h>1.84*w)
    if len(candidates)==1 and candidates[0][0]==expected:
        _,score,x,y,a,b=candidates[0]
        result.update(match=True,confidence=round(score,2),
                      box=np.clip([x/w,y/h,(x+a)/w,(y+b)/h],0,1).tolist())
        # Uso local, nunca enviar la imagen. Con una persona al lado se exige más certeza.
        if score>=.60 and (not human or score>=.90):
            patch=rgb[max(0,int(y+b*.23)):min(h,int(y+b*.72)),max(0,int(x+a*.25)):min(w,int(x+a*.75))]
            if patch.size>300:
                gray=patch.astype(float).mean(axis=2)
                lower=gray[len(gray)*2//3:]
                center=gray[:len(gray)//2,gray.shape[1]//4:3*gray.shape[1]//4]
                result['bib']=float((lower>max(176,np.median(gray)+46)).mean())
                result['mask']=float((center<np.median(gray)*.58).mean())
                result['rgb']=np.median(patch.reshape(-1,3),axis=0).astype(int).tolist()
    return result

def profile(folder,p):
    species=SPECIES.get((p.get('species') or '').strip().lower())
    evidence=[inspect(folder/f'{i}.img',species) for i in range(len(p['photos']))]
    p.pop('albumSeguro',None)
    activado=p.get('seleccionarYoutube') and p.get('automatic') and not p.get('privateOnly') and not p.get('rescateAnterior')
    plan=None
    if activado and species is not None:
        medidas=[evaluar_foto(folder/f'{i}.img',species,r,'VIDEO') for i,r in enumerate(evidence)]
        plan=seleccion_youtube('VIDEO',medidas)
    visibles=evidence
    if plan:
        p['albumSeguro']=plan
        # Mantener índices originales. Las omitidas no aportan color, rostro ni geometría.
        indices={i-1 for i, in plan}
        evidence=[r if i in indices else dict(people=r['people'],portrait=r['portrait'],match=False,animals=-1)
                  for i,r in enumerate(medidas)]
        visibles=[evidence[i] for i in sorted(indices)]
        p['team'].append(dict(role='Montaje',decision='Páginas con fotos aptas · '+' / '.join(str(i) for i, in plan)))
    samples=[f['rgb'] for f in visibles if 'rgb' in f]
    matched=sum(f['match'] for f in visibles)
    # Una persona no retiene el corte. Calidad decide según lo que aceptó la familia.
    if any(f['people'] for f in visibles):p['personas']=True
    if any(f['portrait'] for f in visibles):p['warnings'].append('Formato de pantalla. Revisar si hay textos o datos personales.')
    if matched<len(visibles):p['warnings'].append('Hay fotos sin una única mascota reconocible de la especie registrada.')
    if len(samples)>=2:
        coat=np.median(samples,axis=0)
        character='felino' if species==15 else 'canino'
        # Paleta de ilustración, sin inferir raza ni identidad.
        rgb=np.clip((coat/255.)**1.35*1.22,.085,.95).round(3).tolist()
    else:
        character='paisaje'
        rgb=None
        p['warnings'].append('Sin referencias claras para el personaje. Se usará el paisaje animado.')
    p.update(character=character,privateOnly=any(f['portrait'] or not f['match'] for f in visibles)
             or character=='paisaje',direction=dict(evidence=evidence,coat=rgb,matches=matched))
