"""Decisión de montaje local. No concede autorización de difusión ni sustituye el control final."""

def seleccion_youtube(tipo,lecturas):
    """Posiciones desde 1, dentro de un único producto. Sin cambios si faltan referencias."""
    n,minimo={'VIDEO':(5,3),'SHORT':(3,2)}[tipo]
    if len(lecturas)!=n or any(type(r.get('people')) is not bool for r in lecturas):return None
    aptas=[i for i,r in enumerate(lecturas,1) if not r['people']]
    if len(aptas)==n or len(aptas)<minimo:return None
    if tipo=='SHORT':return [[aptas[0]],[aptas[1]],aptas]
    # Las dos dedicatorias separan las páginas. Volver a la primera vista al cerrar.
    orden=aptas+([aptas[1]] if len(aptas)==3 else [])+[aptas[0]]
    return [[i] for i in orden]

def sello_montaje(tipo,plan,hashes,video):
    """Vincular el orden de los originales, el montaje y el archivo que controlará Calidad."""
    import hashlib,json
    datos=json.dumps([tipo,plan,hashes,video],separators=(',',':')).encode()
    return dict(plan=plan,sello=hashlib.sha256(datos).hexdigest())
