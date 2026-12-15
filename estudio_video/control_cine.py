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

def audit(folder,scenes,path):
    ff=['ffmpeg','-nostdin','-v','error','-xerror','-threads','3','-i',str(path)]
    raw=run(ff+['-an','-vf',r'select=not(mod(n\,12)),scale=160:90:flags=area,format=gray',
                '-fps_mode','passthrough','-f','rawvideo','-'],folder,600)
    pcm=run(ff+['-vn','-ac','1','-ar','8000','-f','s16le','-'],folder,120)
    return check_samples(folder,scenes,np.frombuffer(raw,np.uint8).reshape(-1,90,160),np.frombuffer(pcm,'<i2'))
