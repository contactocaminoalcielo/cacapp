"""Decisión de montaje local. No concede autorización de difusión ni sustituye el control final."""

def problema_imagen(path,minimo=420):
    """Mismos límites sobre el original en el motor y en el control independiente."""
    import cv2 as cv
    import numpy as np
    from PIL import Image, ImageOps
    with Image.open(path) as im:
        if im.width*im.height>65000000 or min(im.size)<minimo:
            return 'Resolución del original fuera de rango'
        gris=cv.resize(np.asarray(ImageOps.exif_transpose(im).convert('L')),(512,512),interpolation=cv.INTER_AREA)
        if cv.Laplacian(gris,cv.CV_64F).var()<16 or gris.std()<12:
            return 'Comprobar nitidez y exposición'
        if cv.QRCodeDetector().detect(gris)[0]:
            return 'Posible código visible en la imagen'
    return None

def evaluar_foto(path,especie,primera,tipo):
    """El motor y Calidad analizan sus propias copias, sin aceptar una lista del cliente."""
    from motor import photo
    from vision_local import segunda_lectura
    r=primera
    if r.get('people') is not False:
        return r
    if r.get('portrait') is not False:
        return dict(r,incidencia='Revisar encuadre')
    problema=problema_imagen(path,600 if tipo=='VIDEO' else 420)
    if problema:
        return dict(r,incidencia=problema)
    if r.get('confidence',0)<.70 and r.get('animals') in (0,1):
        r=segunda_lectura(photo(path),especie,r)
    if not r.get('match') or r.get('animals')!=1 or r.get('confidence',0)<.70:
        return dict(r,incidencia='Revisar especie, encuadre o número de mascotas')
    return r

def seleccion_youtube(tipo,lecturas,*,retrato_unico=False):
    """Posiciones desde 1, dentro de un único producto. Sin cambios si faltan referencias."""
    n,minimo={'VIDEO':(5,3),'SHORT':(3,2)}[tipo]
    if len(lecturas)!=n or any(type(r.get('people')) is not bool for r in lecturas):return None
    aptas=[i for i,r in enumerate(lecturas,1) if not r['people'] and not r.get('incidencia')]
    if tipo=='SHORT' and retrato_unico is True and len(aptas)==1:
        return [aptas.copy() for _ in range(3)]
    if len(aptas)==n or len(aptas)<minimo:return None
    if tipo=='SHORT':return [[aptas[0]],[aptas[1]],aptas]
    # Las dos dedicatorias separan las páginas. Volver a la primera vista al cerrar.
    orden=aptas+([aptas[1]] if len(aptas)==3 else [])+[aptas[0]]
    return [[i] for i in orden]

def toma_retrato(t):
    """Tiempo de la cámara real del jardín y las tres aproximaciones al marco."""
    if t<5.3:return 0,t
    if t<9.5:return 1,7.55+(t-5.3)*(9.5-7.55)/4.2
    if t<14:return 2,11.64+(t-9.5)*(14-11.64)/4.5
    return 2,t

def sello_montaje(tipo,plan,hashes,video):
    """Vincular el orden de los originales, el montaje y el archivo que controlará Calidad."""
    import hashlib,json
    datos=json.dumps([tipo,plan,hashes,video],separators=(',',':')).encode()
    return dict(plan=plan,sello=hashlib.sha256(datos).hexdigest())
