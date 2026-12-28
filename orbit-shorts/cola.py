"""Cola de Shorts. Sólo procesa directorios validados, un corte a la vez y sin red."""
import hashlib, json, os, re, time, subprocess, shutil, signal
from pathlib import Path
from turnos import atender
from rescate import anterior, plan, SERIE
import tempfile
from datetime import datetime,timezone

ROOT=Path('/cola')
def write(d,state,**extra):
    tmp=d/'resultado.tmp'
    tmp.write_text(json.dumps(dict(state=state,at=time.time(),**extra)))
    tmp.replace(d/'resultado.json')
def clean(d):
    for f in ['0.img','1.img','2.img','entrada.json','textos.json','avance','corte.mp4']:
        (d/f).unlink(missing_ok=True)
def render(d,usadas):
    started=time.monotonic()
    write(d,'generando',rescates=usadas)
    if shutil.disk_usage(ROOT).free<10*1024**3:raise ValueError('espacio')
    with tempfile.TemporaryFile() as log:
        args=['python','galeria.py',str(d),'--seleccion']+(['--serie'] if SERIE in usadas else [])
        p=subprocess.Popen(args,start_new_session=True,stderr=log)
        try:
            if p.wait(timeout=1800):
                log.seek(max(0,log.tell()-2048))
                detalle=log.read()
                if any(t in detalle for t in (b'BrokenPipeError',b'RuntimeError: Codificador',b'Resource temporarily unavailable')):
                    raise ValueError('codificador')
                if any(t in detalle for t in (b'UnidentifiedImageError',b'Dimensiones',b'Foto panor',b'Cambio de fotos')):
                    raise ValueError('foto')
                raise ValueError('render')
        except subprocess.TimeoutExpired:
            os.killpg(p.pid,signal.SIGKILL)
            p.wait()
            raise
    f=d/'corte.mp4'
    streams=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-of','json',str(f)]))['streams']
    v,a=streams
    if (v['codec_name'],v['width'],v['height'],v['nb_frames'],a['codec_name'])!=('h264',1080,1920,'576','aac') or abs(float(a['duration'])-24)>.1:raise ValueError('formato')
    if (d/'cancelar').exists():raise ValueError('retirado')
    with f.open('rb') as stream: digest=hashlib.file_digest(stream,'sha256').hexdigest()
    lines=json.loads((d/'textos.json').read_text())
    f.replace(d/'video.mp4')
    entrada=json.loads((d/'entrada.json').read_text())
    hashes=entrada['hashes']
    montaje=None
    if lines['plan']:
        from montaje_youtube import sello_montaje
        montaje=sello_montaje('SHORT',lines['plan'],hashes,digest)
    write(d,'revisar',digest=digest,seconds=24,renderSeconds=round(time.monotonic()-started),copy=lines['copy'],montaje=montaje,hashes=hashes,rescates=usadas,anterior=bool(entrada.get('rescateAnterior')))
def montar(d):
    previo=anterior(d)
    usadas=previo.get('rescates',[])
    if not previo and (d/'rescate.json').exists():usadas=[SERIE]
    try:
        if previo.get('state')=='generando' and usadas:raise ValueError('interrumpido')
        render(d,usadas)
    except Exception as e:
        cambio=plan(d,'SHORT',e,usadas)
        if cambio:
            write(d,'cola',rescates=cambio)
            return
        motivo={'foto':'Revisa las tres fotos originales.', 'espacio':'Espacio insuficiente.',
                'codificador':'Falló el codificador de video.', 'formato':'Revisa el formato de salida.'}
        write(d,'error',rescates=usadas,error=motivo.get(str(e),'Revisar el motor del Short.'))
    clean(d)

def tick():
    pendientes=[]
    (ROOT/'activo').touch()
    for d in sorted((p for p in ROOT.iterdir() if re.fullmatch('[a-f0-9]{64}',p.name) and p.is_dir()),key=lambda p:p.stat().st_mtime):
        r=d/'resultado.json'
        state=json.loads(r.read_text()) if r.exists() else {}
        if (d/'cancelar').exists() or (state.get('state')=='revisar' and time.time()-state['at']>604800):
            (d/'video.mp4').unlink(missing_ok=True)
            clean(d)
            if state.get('state')!='caducado':write(d,'caducado')
            continue
        if state.get('state') in ('revisar','error','caducado'):
            if (d/'entrada.json').exists():clean(d)
            continue
        if not (d/'entrada.json').exists():continue
        pendientes.append(d)
    if not atender(ROOT,'SHORT',pendientes,montar):time.sleep(5)
if __name__=='__main__':
    os.umask(0o077)
    while True:tick()
