"""Comprobación del MP4 decodificado contra los planos de montaje, sin red."""
from motor import run
from pelicula import cv,np

def check_samples(folder,scenes,frames,audio):
    # Dos muestras por segundo. La miniatura corresponde al centro exacto del plano.
    start=0
    residuals=[]
    for i,shot in enumerate(scenes):
        n=2*shot['seconds']
        sample=frames[start:start+n]
        if len(sample)!=n:raise ValueError('Faltan fotogramas de control.')
        midpoint=sample[n//2]
        expected=cv.imdecode(np.frombuffer((folder/f'{i}.jpg').read_bytes(),np.uint8),cv.IMREAD_GRAYSCALE)
        if expected is None:raise ValueError('Miniatura dañada.')
        reference=cv.resize(expected,(160,90),interpolation=cv.INTER_AREA)
        residual=float(cv.absdiff(midpoint,reference).mean())
        if midpoint.std()<5 or residual>9:
            raise ValueError(f'El plano {i+1} está vacío o no coincide con su vista previa.')
        # Excluir las disoluciones al evaluar el movimiento del plano.
        motion=np.mean(np.abs(sample[2:-1].astype('f')-sample[1:-2]),axis=(1,2))
        if motion.max()<.55:
            raise ValueError(f'Posible imagen congelada en el plano {i+1}.')
        residuals.append(residual)
        start+=n
    if start!=len(frames):raise ValueError('Duración de montaje inesperada.')
    if abs(len(audio)-4000*start)>1600:raise ValueError('Falta audio en la película.')
    rms=float(np.sqrt(np.mean((audio.astype('f')/32768)**2)))
    if rms<.001:raise ValueError('La pista de sonido está vacía o es inaudible.')
    return dict(shots=len(scenes),samples=start,maxDifference=round(max(residuals),2),
                rmsDb=round(float(20*np.log10(rms)),1))

def reference(camera, shot, elapsed, image):
    """Componer el mismo instante sin el animal, sin leer ni escribir caché de geometría."""
    shader=camera.dog[0]
    memo=camera.memo
    if 'landscape' not in shader or shader['landscape'].value:
        raise ValueError('Falta el personaje del pedido.')
    try:
        camera.memo=False
        shader['landscape'].value=True
        if memo:shader['reuseGeometry'].value=False
        empty=shot(elapsed)
    finally:
        shader['landscape'].value=False
        camera.memo=memo
    def gray(img):
        return cv.cvtColor(cv.resize(img,(160,90),interpolation=cv.INTER_AREA),cv.COLOR_BGR2GRAY)
    return gray(image),gray(empty)

def presence(scenes,frames,checks):
    """El MP4 debe conservar la silueta en portada, dedicatorias y carrera final."""
    start=0
    verified=[]
    for i,scene in enumerate(scenes):
        mode=scene['style']
        n=scene['seconds']*2
        if mode in ('title','quote','end'):
            sample=start+(2 if mode=='end' else n//2)
            if sample not in checks:raise ValueError('Falta comprobar la mascota en el plano '+str(i+1)+'.')
            expected,empty=checks[sample]
            delta=cv.absdiff(expected,empty)
            mask=delta>=15
            if mode!='end':mask[:,:77]=False
            else:mask[:,:40]=False;mask[:,120:]=False
            count=int(mask.sum())
            area=int(cv.connectedComponentsWithStats(mask.astype('uint8'))[2][1:,cv.CC_STAT_AREA].max(initial=0))
            minimum=38 if mode=='end' else 110
            if area<minimum or count<minimum*2:
                raise ValueError(f'No se ve la mascota en el plano {i+1}. Revisar el modelo y las fotos.')
            actual=frames[sample]
            correct=cv.absdiff(actual,expected)[mask].astype('f')
            absent=cv.absdiff(actual,empty)[mask].astype('f')
            retained=float(np.mean(correct<absent))
            if retained<.86 or correct.mean()>.32*absent.mean():
                raise ValueError(f'Falta el personaje en el video exportado, plano {i+1}.')
            verified.append(dict(scene=i+1,style=mode,area=area,match=round(retained,3)))
        start+=n
    return verified

def audit(folder,scenes,path,checks):
    ff=['ffmpeg','-nostdin','-v','error','-xerror','-threads','3','-i',str(path)]
    raw=run(ff+['-an','-vf',r'select=not(mod(n\,12)),scale=160:90:flags=area,format=gray',
                '-fps_mode','passthrough','-f','rawvideo','-'],folder,600)
    pcm=run(ff+['-vn','-ac','1','-ar','8000','-f','s16le','-'],folder,120)
    frames=np.frombuffer(raw,np.uint8).reshape(-1,90,160)
    report=check_samples(folder,scenes,frames,np.frombuffer(pcm,'<i2'))
    report['presence']=presence(scenes,frames,checks)
    return report
