"""Control sin red ni originales. Ejecutar en la imagen del motor con CAMINO_EGL=1."""
import hashlib
import os
from time import monotonic
from direccion import Film
from geometria import geometry


def sample(role, french, enabled, coat, count):
    os.environ['CINE_GEOMETRIA'] = '1' if enabled else '0'
    model = dict(french=french, coat=coat, bib=float(coat[1] > .5),
                 mask=float(coat[0] < .5))
    p = dict(name='Luna', character=role, direction=model)
    f = Film(p)
    checks, seconds = [], {}
    hits, misses = geometry.hits, geometry.misses
    try:
        for kind, page in [('title',0),('quote',0),('quote',1),('end',0)]:
            shot = f.shot(None,p,dict(style=kind,seconds=7,page=page,phrase=0,copy='Luna'),0)
            # No incluir la compilación inicial de Mesa en el tiempo por fotograma.
            shot(.075)
            start = monotonic()
            for i in range(count):
                t = .4 + (6.15*i / max(1,count-1))
                checks.append(hashlib.sha256(shot(t).tobytes()).digest())
            seconds[kind+str(page)] = round(monotonic()-start,3)
        print(role,french,enabled,seconds,'total',round(sum(seconds.values()),3),
              'hits',geometry.hits-hits,'misses',geometry.misses-misses,flush=True)
    finally:
        f.camera.ctx.release()
    return checks


if __name__=='__main__':
    if os.environ.get('CAMINO_EGL')!='1':
        raise RuntimeError('Usar el entorno del motor en servidor.')
    for role, french in [('canino',False),('felino',False),('canino',True),('paisaje',False)]:
        count = 3 if role == 'canino' and not french else 1
        a, b = [.55,.35,.14], [.32,.61,.45]
        for color in (a,b):
            expected = sample(role,french,False,color,count)
            hits = geometry.hits
            actual = sample(role,french,True,color,count)
            if expected != actual:
                raise RuntimeError(f'Diferencia de píxeles en {role}, {french}, {color}')
            if role!='paisaje' and color==b and geometry.hits-hits < len(actual):
                raise RuntimeError('No se reutilizó la geometría')
        print('Igualdad exacta',role,french,flush=True)
