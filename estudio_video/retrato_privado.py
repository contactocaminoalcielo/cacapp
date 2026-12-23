"""Versión de revisión con retratos originales si no se puede certificar la geometría.
Nunca se identifica como personaje 3D ni es apta para publicación automática.
"""
from math import sin
from PIL import Image, ImageDraw, ImageOps, ImageFilter
from pelicula import cv, np, card, paint
from motor import photo
from opciones import bgr, mark, BROWN, INK, layer, over, V, X, Y
from vuelo import ease, flight, W, H, SIZE


def preparar_retrato(p):
    d=p['direction']
    refs=[(i,e['confidence']) for i,e in enumerate(d['evidence'])
          if e.get('match') and e.get('animals')==1 and not e.get('people')
          and e.get('confidence',0)>=.67 and not e.get('portrait')]
    if not refs:
        raise ValueError('Sin personaje 3D ni retrato despejado. Revisar especie, rostros y selección de fotos.')
    p.update(character='retrato',privateOnly=True,retratoPrivado=True)
    d.pop('model',None)
    d.pop('variant',None)
    d['retratos']=[i for i,_ in sorted(refs,key=lambda item:-item[1])]
    p['warnings']=[w for w in p['warnings'] if 'paisaje' not in w.lower()]
    p['warnings'].append('Identidad 3D pendiente. Esta versión con fotos originales es solo para revisión privada.')
    p['team'].append(dict(role='Continuidad',decision='Álbum con retratos del pedido. Se mantiene bloqueada la publicación.'))


def retrato(folder,p,s,start,sky,fit):
    from direccion import logo,fireflies
    ending=s['style']=='end'
    refs=p['direction']['retratos']
    index=0 if ending or s['style']=='title' else (1+s['phrase']+s['page'])%len(refs)
    original=photo(folder/f'{refs[index]}.img')
    original.thumbnail((1600,1400),Image.Resampling.LANCZOS)
    # El fondo se ajusta a la ventana; la fotografía principal se conserva entera.
    w,h=(W,H) if ending else (X//2,Y)
    base=bgr(ImageOps.fit(original,(w,h)).filter(ImageFilter.GaussianBlur(36)))
    base=cv.convertScaleAbs(base,alpha=.42,beta=10)
    full=bgr(ImageOps.contain(original,(w,h)))
    if ending:
        label=card(p['name'],W*.5,H*.395,1040,104)
        brand=logo()
    else:
        paper=Image.new('RGBA',V)
        draw=ImageDraw.Draw(paper)
        if s['style']=='title':
            fit(draw,'En memoria de',303,155,480,30,1,BROWN)
            mark(draw,303,213,70,BROWN)
            fit(draw,s['copy'],303,351,496,76,2,INK)
        else:
            mark(draw,303,152,73,BROWN)
            fit(draw,s['copy'],303,369,496,39,5,INK)
        lettering=layer(paper)

    def frame(t,visible=True):
        u=ease(t/s['seconds'])
        zoom=.94+.06*u
        img=base.copy()
        if visible:
            fg=cv.resize(full,None,fx=zoom,fy=zoom,interpolation=cv.INTER_LINEAR)
            y,x=(h-fg.shape[0])//2,(w-fg.shape[1])//2
            img[y:y+fg.shape[0],x:x+fg.shape[1]]=fg
        if ending:
            # La mariposa abandona el retrato y da paso al emblema nocturno.
            img=cv.convertScaleAbs(img,alpha=1.-ease((t-1.45)/2.75))
            fireflies(img,t+68,1.)
            flight(img,t+68,W*(.21+.61*u),H*(.64-.52*u+.056*sin(2.3*t)),max(12,50-34*u),.65,13)
            paint(img,label,ease((t-1.65)/1.1)*ease((4.9-t)/.9))
            paint(img,brand,ease((t-4.25)/.9)*ease((7-t)/.85))
            return cv.copyMakeBorder(cv.resize(img,(1280,540),interpolation=cv.INTER_AREA),90,90,0,0,cv.BORDER_CONSTANT)
        out=sky.copy()
        out[:,X//2:]=img
        flight(out,start+t,535+100*u,207+57*sin(t*1.4)-95*u,49-25*u,.98,14)
        return over(out,lettering,ease((t-.3)/.71)*ease((s['seconds']-t)/.6))

    def testigo(img,t):
        def gris(a):return cv.cvtColor(cv.resize(a,(160,90),interpolation=cv.INTER_AREA),cv.COLOR_BGR2GRAY)
        return gris(img),gris(frame(t,False))
    frame.testigo=testigo
    return frame
