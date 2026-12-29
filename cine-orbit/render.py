"""Consumidor sin red. No contiene acceso a la base de datos, YouTube ni mensajería."""
import os,time,json,sys,shutil,fcntl,hashlib
from pathlib import Path
from motor import sha,inspect_image,ASSETS
from direccion import prepare,render
from vision_local import detector
from montaje_youtube import sello_montaje
from geometria import geometry
import tempfile
from turnos import atender
from rescate import anterior, plan, equipo, RETRATO, SERIE

ROOT=Path('/cola')
os.environ.setdefault('CAMINO_MODELOS',str(ROOT/'modelos'))
os.environ.setdefault('MESA_SHADER_CACHE_DIR',str(ROOT/'modelos'/'gl'))

def write(folder,data):
    tmp=folder/'resultado.tmp'
    tmp.write_text(json.dumps(dict(data,updated=time.time()),ensure_ascii=False),encoding='utf8')
    tmp.replace(folder/'resultado.json')

def process(folder,usadas):
    start=time.monotonic()
    p=json.loads((folder/'entrada.json').read_text('utf8'))
    def progress(value):
        if (folder/'retirado').exists():raise ValueError('Pedido retirado.')
        write(folder,dict(state='generando',progress=value,team=p.get('team',[]),rescates=usadas,anterior=bool(p.get('rescateAnterior'))))
    if anterior(folder).get('anterior'):
        p['rescateAnterior']=True
        p['privateOnly']=True
    progress(1)
    p.update(photos=[],warnings=[],phrases=[dict(after=i,text=t) for i,t in zip((2,5),p['texts'])])
    for i,digest in enumerate(p['hashes']):
        f=inspect_image(folder/f'{i}.img')
        if f['hash']!=digest:raise ValueError('Cambió un original.')
        if any(x['hash']==digest for x in p['photos']):p['warnings'].append(f'La familia repitió la foto {i+1}.')
        p['photos'].append(f)
    p['seleccionarYoutube']=RETRATO not in usadas
    prepare(folder,p)
    usadas_album={i for i, in p['albumSeguro']} if p.get('albumSeguro') else set(range(1,len(p['photos'])+1))
    for i,f in enumerate(p['photos'],1):
        if i in usadas_album and min(f['width'],f['height'])<600:
            p['warnings'].append(f'Foto {i} de resolución baja.')
    p['team'].extend(equipo(usadas))
    if RETRATO in usadas:
        p.update(character='paisaje',privateOnly=True)
    p['serie']=SERIE in usadas
    progress(3)
    hits,misses=geometry.hits,geometry.misses
    video=render(folder,p,progress)
    p['qualityReport']['sources']=hashlib.sha256('|'.join(p['hashes']).encode()).hexdigest()
    p['qualityReport']['video']=video
    montaje=None
    if p.get('albumSeguro'):
        plan=[[s['image']+1] for s in p['scenes'] if s['style']=='photo']
        if plan!=p['albumSeguro']:raise ValueError('Cambió la selección del álbum.')
        montaje=sello_montaje('VIDEO',plan,p['hashes'],video)
    progress(99)
    if p.get('retratoPrivado') and RETRATO not in usadas:
        usadas=[*usadas,RETRATO]
    write(folder,dict(state='revisar',progress=100,digest=video,seconds=p['seconds'],montaje=montaje,
          rescates=usadas,anterior=bool(p.get('rescateAnterior')),personas=bool(p.get('personas')),
          stageSeconds=p.get('stageSeconds'),geometryHits=geometry.hits-hits,geometryMisses=geometry.misses-misses,
          renderSeconds=round(time.monotonic()-start),character=p['character'],model=p['direction'].get('model'),privateOnly=p['privateOnly'],
          policyVersion=p.get('policyVersion',0),team=p['team'],warnings=p['warnings'],quality=p['qualityReport'],style=p['styleChoice'],template='retrato-privado' if p.get('retratoPrivado') else 'album-nocturno',variant=p['direction'].get('variant')))

def check():
    from direccion import Film,encode
    from vision_local import inspect
    inspect(ASSETS/'img/pet.jpg',16)
    with tempfile.TemporaryDirectory() as tmp:
        folder=Path(tmp)
        p=dict(name='Luna',seconds=6,scenes=[dict(style='title',seconds=6,copy='Luna 🐾')],
               direction=dict(coat=[.55,.35,.14]))
        for role in ('felino','paisaje','canino'):
            p['character']=role
            film=Film(p)
            try:
                shot=film.shot(folder,p,p['scenes'][0],0)
                if shot(2).std()<10:raise ValueError('Imagen vacía.')
                if role=='canino':
                    start=time.monotonic()
                    encode(film,folder,p,lambda n:None)
                    print('Prueba correcta',p['qualityReport'],round(time.monotonic()-start,1))
            finally:film.camera.ctx.release()

def montar(folder):
    previo=anterior(folder)
    usadas=previo.get('rescates',[])
    try:
        if previo.get('state')=='generando' and usadas:
            raise ValueError('Se interrumpió la recuperación. Revisar el motor antes de continuar.')
        if shutil.disk_usage(ROOT).free<10*1024**3:raise ValueError('Espacio insuficiente.')
        process(folder,usadas)
    except Exception as exc:
        print('Fallo de montaje',type(exc).__name__)
        cambio=plan(folder,'VIDEO',exc,usadas)
        if cambio:
            write(folder,dict(state='cola',anterior=bool(previo.get('anterior')),rescates=cambio,team=equipo(cambio)))
            return
        detalle=str(exc)[:160] if isinstance(exc,ValueError) else 'Error técnico de render. Revisa los originales y el motor.'
        write(folder,dict(state='error',anterior=bool(previo.get('anterior')),rescates=usadas,team=anterior(folder).get('team',[]),
              error=('Recuperación agotada. ' if usadas else '')+detalle))

def main():
    with (ROOT/'motor.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        from morfologia import base,DOGS,CATS
        for role,catalog in [('canino',DOGS),('felino',CATS)]:
            for label in catalog:base(role,label)
        detector()
        while True:
            (ROOT/'activo').touch()
            pendientes=[]
            for src in sorted(ROOT.glob('*/entrada.json'),key=lambda f:f.stat().st_mtime):
                folder=src.parent
                result=folder/'resultado.json'
                if (folder/'retirado').exists():continue
                if result.exists() and json.loads(result.read_text())['state'] not in ('generando','cola'):continue
                pendientes.append(folder)
            if not atender(ROOT,'VIDEO',pendientes,montar):time.sleep(5)

if __name__=='__main__':
    os.umask(0o077)
    if '--prueba' in sys.argv:check()
    else:main()
