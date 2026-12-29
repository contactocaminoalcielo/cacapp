"""Control local de los originales y del MP4. Solo devuelve métricas y motivos."""
import sys, json, subprocess, re
from pathlib import Path
sys.path.insert(0,'/app/estudio_video')
from vision_local import inspect, SPECIES, segunda_lectura
from motor import photo
from montaje_youtube import seleccion_youtube,sello_montaje
from PIL import Image,ImageOps
import numpy as np
import cv2 as cv

def media(file,kind):
    streams=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-of','json',file],timeout=30))['streams']
    v,a=streams
    w,h,seconds=v['width'],v['height'],float(v['duration'])
    if v['codec_name']!='h264' or a['codec_name']!='aac' or abs(seconds-float(a['duration']))>0.35: return 'Pistas o duración de audio incorrectas'
    if kind=='SHORT' and ((w,h)!=(1080,1920) or int(v['nb_frames'])!=576 or abs(seconds-24)>.06):return 'Formato de Short inesperado'
    if kind=='MEMORIAL' and (w!=1080 or h not in (1350,1920) or int(v['nb_frames'])!=360 or abs(seconds-12)>.06):return 'Formato de memorial inesperado'
    if kind=='VIDEO' and (w<1280 or h<720 or seconds<60 or seconds>600):return 'Verificar formato o duración de la película'
    args=['ffmpeg','-nostdin','-v','error','-xerror','-threads','1','-i',file]
    def decode(flags):return subprocess.check_output(args+flags+['pipe:1'],timeout=240)
    audio=np.frombuffer(decode(['-vn','-ac','1','-ar','8000','-f','s16le']),'<i2').astype('f')/32768
    if len(audio)<(seconds-.5)*8000 or np.sqrt(np.mean(audio**2))<.001:return 'Pista de audio vacía o incompleta'
    frames=np.frombuffer(decode(['-an','-vf','fps=2,scale=160:90,format=gray','-threads','1','-f','rawvideo']),np.uint8).reshape(-1,90,160)
    if abs(len(frames)-seconds*2)>1 or np.median(np.std(frames,axis=(1,2)))<8:return 'Faltan fotogramas o hay una imagen vacía'
    if np.max(np.mean(np.abs(np.diff(frames.astype('f'),axis=0)),axis=(1,2)))<.4:return 'Video inmóvil'
    return None

def check(data):
    issue=media(data['file'],data['kind'])
    if issue:return issue
    expected=SPECIES.get(data['species'].lower().strip())
    if not expected:return 'Especie sin detector validado'
    montaje=data.get('montaje')
    lectura=None
    if montaje is not None:
        if data['kind'] not in ('VIDEO','SHORT'):return 'Montaje no permitido'
        # La evidencia se recalcula sobre TODOS los originales descargados y verificados.
        lectura=[inspect(Path(file),expected) for file in data['photos']]
        plan=seleccion_youtube(data['kind'],lectura)
        if not plan or montaje!=sello_montaje(data['kind'],plan,data['hashes'],data['digest']):
            return 'La selección de fotos no corresponde al corte'
        usadas={pos for cuadro in plan for pos in cuadro}
    for i,file in enumerate(data['photos']):
        if lectura is not None and i+1 not in usadas:continue
        with Image.open(file) as im:
            if im.width*im.height>65000000 or min(im.size)<420:return 'Resolución del original fuera de rango'
            img=np.array(ImageOps.exif_transpose(im).convert('L').copy())
            img=cv.resize(img,(512,512),interpolation=cv.INTER_AREA)
            if cv.Laplacian(img,cv.CV_64F).var()<16 or img.std()<12:return 'Comprobar nitidez y exposición'
            if cv.QRCodeDetector().detect(img)[0]:return 'Posible código visible en la imagen'
        r=lectura[i] if lectura is not None else inspect(Path(file),expected)
        if not r['people'] and not r['portrait'] and r.get('confidence',0)<.70:
            r=segunda_lectura(photo(Path(file)),expected,r)
            if r.get('second'):data['segundas']=data.get('segundas',0)+1
        if r['people'] and data.get('personas') is not True:return 'Posible persona en la foto '+str(i+1)
        if r['portrait'] or not r['match'] or r.get('confidence',0)<.70:return 'Revisar especie, encuadre o número de mascotas en la foto '+str(i+1)
    return None

if __name__=='__main__':
    try:
        data=json.load(sys.stdin)
        issue=check(data)
        print(json.dumps({'ok':issue is None,'issue':issue,'segundas':data.get('segundas',0)}))
    except Exception as e:
        print(json.dumps({'ok':False,'issue':'Control técnico incompleto ('+type(e).__name__+')'}))
