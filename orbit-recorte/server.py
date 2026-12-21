"""Recorte de la foto de la cédula — corre en el VPS, la foto no sale a terceros.

En el diseño de la cédula la mascota va RECORTADA: solo la carita, sin fondo.
Eso se hacía a mano en Illustrator y era el único paso manual que quedaba
(David, 27-nov-2026: «Que lo haga Orbit»).

Dos pasos:
  1. Quitar el fondo (rembg, modelo en el propio servidor).
  2. Quedarse con la carita: si la foto trae cuerpo, se corta por debajo del
     collar con una curva suave, como el corte del diseño.

⚠️ Un recorte malo es PEOR que ninguno: sale impreso. Por eso:
  · si el modelo no encuentra a la mascota (o se queda con todo), se responde
    422 y el formulario sigue con la foto original;
  · coordinación ve la foto original y el recorte antes de imprimir.

Se copió el patrón de `orbit-whisper`: sin puerto al host, un modelo en un
volumen y de a una petición por vez.
"""
import io
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
from PIL import Image, ImageFilter, ImageOps

MODELO = os.environ.get('RECORTE_MODELO', 'isnet-general-use')
PUERTO = int(os.environ.get('PORT', '8789'))

MAX_BYTES = 10 * 1024 * 1024   # el formulario manda la foto ya reducida (~0,5 MB)
LADO_ENTRADA = 1600            # más grande no mejora el borde y sí tarda más
LADO_SALIDA = 1000             # la carita impresa mide ~3 cm: sobra
PROPORCION_CARITA = 1.6        # alto del recorte = 1,6 × el ancho de la cabeza (ver `carita`)
# Bordes suaves (David, 18-dic-2026, al ver la primera cédula automática: «no
# está dándole bordes suaves a la imagen de la mascota y la huella se nota mucho
# los recortes»). En fracción del lado mayor del recorte:
BORDE_CARITA = 0.014           # ~0,4 mm en la cédula impresa: borde blando, sin comerse el pelo
BORDE_COMPLETO = 0.028         # la huella o patica va sobre un círculo blanco: más fundida
FUNDIDO_MARCO = 0.22           # donde la FOTO cortó a la mascota (brazo, cuello): se desvanece
TOCA_MARCO = 0.12              # cuánto de un lado de la foto debe ocupar para contar como cortada

_sesion = None
_candado = threading.Lock()
# De a una: el modelo usa varios núcleos y el servidor los comparte con Postgres.
turno = threading.Lock()


def sesion():
    """El modelo se carga la primera vez que se pide (pesa ~170 MB)."""
    global _sesion
    if _sesion is None:
        with _candado:
            if _sesion is None:
                from rembg import new_session
                print(f'[recorte] cargando el modelo {MODELO}...', flush=True)
                _sesion = new_session(MODELO, providers=['CPUExecutionProvider'])
                print('[recorte] listo', flush=True)
    return _sesion


def _escalon(t):
    """0→1 sin esquinas (smoothstep)."""
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def borde_suave(alfa: np.ndarray, radio: float) -> np.ndarray:
    """Difumina la silueta HACIA ADENTRO (alfa 0-255, float32).

    El modelo entrega un borde duro, de tijera. Aquí se funde en `radio` píxeles
    sin crecer hacia afuera: crecer traería de vuelta un halo del fondo viejo.
    """
    if radio < 0.6:
        return alfa
    img = Image.fromarray(alfa.astype(np.uint8))
    difuso = np.asarray(img.filter(ImageFilter.GaussianBlur(radio))).astype(np.float32) / 255.0
    return np.minimum(alfa, _escalon((difuso - 0.5) * 2.0) * 255.0)


def fundir_marco(alfa: np.ndarray, lados: dict) -> np.ndarray:
    """Desvanece hacia los lados donde la FOTO misma cortó a la mascota.

    Una patica sostenida en la mano llega hasta el borde de la foto: sin esto el
    brazo termina en una línea recta, que es lo que más se nota en el impreso.
    """
    h, w = alfa.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    f = np.ones((h, w), np.float32)
    dy, dx = max(1.0, h * FUNDIDO_MARCO), max(1.0, w * FUNDIDO_MARCO)
    if lados.get('arriba'):
        f *= _escalon(yy / dy)
    if lados.get('abajo'):
        f *= _escalon((h - 1 - yy) / dy)
    if lados.get('izquierda'):
        f *= _escalon(xx / dx)
    if lados.get('derecha'):
        f *= _escalon((w - 1 - xx) / dx)
    return alfa * f


def carita(img: Image.Image, completo: bool = False):
    """De la mascota ya sin fondo (RGBA) a solo su carita.

    `completo=True`: no corta el cuerpo — solo quita el fondo y ajusta al borde.
    Es lo que sirve para la huella o patica, y para cuando coordinación pide
    «recortar de nuevo» con el cuerpo entero (David, 30-nov-2026).

    Devuelve (imagen, tipo) con tipo 'carita' (se cortó el cuerpo) o 'completo'
    (la foto ya era de la cara). None si no hay una mascota clara que recortar.
    """
    a = np.asarray(img.getchannel('A'))
    m = a > 128
    cubre = float(m.mean())
    # Menos del 3 %: no encontró nada. Más del 97 %: no separó ningún fondo.
    if cubre < 0.03 or cubre > 0.97:
        return None
    filas = np.flatnonzero(m.any(axis=1))
    y0, y1 = int(filas[0]), int(filas[-1]) + 1
    alto = y1 - y0
    # El ancho de la cabeza se mide arriba (el 30 % superior de la silueta):
    # en una foto con cuerpo, el cuerpo es más ancho que la cabeza.
    # El corte va a 1,6 veces ese ancho: así entran la cabeza, las orejas caídas
    # y el collar, que es como queda la foto de ejemplo de David (30-nov-2026:
    # silueta de 184 de alto con 119 de ancho arriba → 1,55). Con 1,25 esa misma
    # foto perdía el collar.
    arriba = m[y0:y0 + max(1, int(alto * 0.30))]
    cols = np.flatnonzero(arriba.any(axis=0))
    ancho_cabeza = int(cols[-1]) + 1 - int(cols[0])
    corte = min(alto, int(ancho_cabeza * PROPORCION_CARITA))
    cortar = (not completo) and corte < alto * 0.92
    if not cortar:
        corte = alto
    banda = m[y0:y0 + corte]
    cols = np.flatnonzero(banda.any(axis=0))
    x0, x1 = int(cols[0]), int(cols[-1]) + 1
    # Por dónde la foto cortó a la mascota (la silueta llega al marco de la foto
    # en un tramo largo, no en un pelo suelto). Abajo no cuenta si ya se cortó el
    # cuerpo: de ese lado se encarga la curva.
    H, W = m.shape
    lados = {
        'arriba': y0 == 0 and m[:3].any(axis=0).mean() > TOCA_MARCO,
        'abajo': (not cortar) and y1 == H and m[-3:].any(axis=0).mean() > TOCA_MARCO,
        'izquierda': x0 == 0 and m[y0:y0 + corte, :3].any(axis=1).mean() > TOCA_MARCO,
        'derecha': x1 == W and m[y0:y0 + corte, -3:].any(axis=1).mean() > TOCA_MARCO,
    }
    rec = img.crop((x0, y0, x1, y0 + corte))
    w, h = rec.size
    alfa = np.asarray(rec.getchannel('A')).astype(np.float32)
    alfa = borde_suave(alfa, max(w, h) * (BORDE_COMPLETO if completo else BORDE_CARITA))
    if cortar:
        # Corte curvo por debajo, como el del diseño: una elipse que redondea
        # las esquinas de abajo en vez de dejar una línea recta en el cuello.
        # Se desvanece en un tramo ancho (0,24): con 0,06 quedaba a tijera.
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        cx, cy = w / 2, h * 0.42
        d = ((xx - cx) / (w * 0.60)) ** 2 + ((yy - cy) / (h * 0.58)) ** 2
        suave = _escalon((1.0 - d) / 0.24)
        suave[yy <= cy] = 1.0
        alfa = alfa * suave
    alfa = fundir_marco(alfa, lados)
    rec.putalpha(Image.fromarray(np.clip(alfa, 0, 255).astype(np.uint8)))
    rec.thumbnail((LADO_SALIDA, LADO_SALIDA), Image.LANCZOS)
    return rec, ('carita' if cortar else 'completo')


def abrir_foto(datos: bytes):
    img = Image.open(io.BytesIO(datos))
    if img.width * img.height > 40_000_000:
        raise ValueError('Imagen demasiado grande')
    return ImageOps.exif_transpose(img).convert('RGB')


def foto_heic(datos: bytes):
    """Para Chromium. Mantener proporción y orientación sin exportar EXIF."""
    from pillow_heif import register_heif_opener
    register_heif_opener()
    img = abrir_foto(datos)
    img.thumbnail((3200, 3200), Image.LANCZOS)
    salida = io.BytesIO()
    img.save(salida, format='JPEG', quality=96, subsampling=0)
    return salida.getvalue()


def segmentar(datos: bytes):
    from rembg import remove
    img = abrir_foto(datos)
    img.thumbnail((LADO_ENTRADA, LADO_ENTRADA), Image.LANCZOS)
    with turno:
        sin_fondo = remove(img, session=sesion(), post_process_mask=True)
    return sin_fondo.convert('RGBA')


def medir_sujeto(img):
    """Studio conserva la foto. Solo necesita los límites del primer plano."""
    mascara = np.asarray(img.getchannel('A')) > 128
    cobertura = float(mascara.mean())
    if cobertura < .03 or cobertura > .97:
        return None
    y = np.flatnonzero(mascara.any(axis=1))
    # Si el cuerpo sigue fuera de la foto, centrar por la parte alta y no
    # por los hombros. Dejar la silueta entera cuando cabe en el original.
    fin = int(y[0] + .56 * (y[-1]-y[0])) + 1 if y[-1] == img.height-1 else img.height
    x = np.flatnonzero(mascara[:fin].any(axis=0))
    # Medir detalle dentro del sujeto sin contar el borde de la máscara.
    gris = np.asarray(img.convert('L'), dtype=np.float32)
    c = gris[1:-1, 1:-1]
    interior = mascara[1:-1, 1:-1] & mascara[2:, 1:-1] & mascara[:-2, 1:-1]
    interior &= mascara[1:-1, 2:] & mascara[1:-1, :-2]
    lap = gris[2:, 1:-1] + gris[:-2, 1:-1] + gris[1:-1, 2:] + gris[1:-1, :-2] - 4*c
    return dict(x0=int(x[0])/img.width, y0=int(y[0])/img.height,
                x1=(int(x[-1])+1)/img.width, y1=(int(y[-1])+1)/img.height,
                detalle=round(float(lap[interior].var()), 2) if interior.any() else 0)


def recortar(datos: bytes, completo: bool = False):
    """Bytes de una foto → (PNG con transparencia, tipo) o None."""
    r = carita(segmentar(datos), completo)
    if r is None:
        return None
    rec, tipo = r
    salida = io.BytesIO()
    rec.save(salida, format='PNG', optimize=True)
    return salida.getvalue(), tipo


class Handler(BaseHTTPRequestHandler):
    def _json(self, codigo: int, cuerpo: dict):
        crudo = json.dumps(cuerpo, ensure_ascii=False).encode('utf-8')
        self.send_response(codigo)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(crudo)))
        self.end_headers()
        self.wfile.write(crudo)

    def do_GET(self):
        if self.path == '/salud':
            return self._json(200, {'ok': True, 'modelo': MODELO, 'cargado': _sesion is not None})
        self._json(404, {'ok': False})

    def do_POST(self):
        # /recortar            → la carita (corta el cuerpo si lo hay)
        # /recortar?modo=completo → solo quita el fondo
        ruta, _, consulta = self.path.partition('?')
        if ruta not in ('/recortar', '/encuadre', '/foto-heic'):
            return self._json(404, {'ok': False})
        completo = 'modo=completo' in consulta.split('&')
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > (MAX_BYTES if ruta == '/recortar' else 25 * 1024 * 1024):
            return self._json(413, {'ok': False, 'error': 'tamano'})
        datos = self.rfile.read(n)
        try:
            if ruta == '/foto-heic':
                jpeg = foto_heic(datos)
                self.send_response(200)
                self.send_header('Content-Type', 'image/jpeg')
                self.send_header('Content-Length', str(len(jpeg)))
                self.end_headers()
                return self.wfile.write(jpeg)
            if ruta == '/encuadre':
                return self._json(200, {'sujeto': medir_sujeto(segmentar(datos))})
            r = recortar(datos, completo)
        except Exception as e:  # una foto dañada no puede tumbar el servicio
            print(f'[recorte] fallo: {type(e).__name__}: {e}', flush=True)
            return self._json(422, {'ok': False, 'error': 'imagen'})
        if r is None:
            return self._json(422, {'ok': False, 'error': 'sin_mascota'})
        png, tipo = r
        self.send_response(200)
        self.send_header('Content-Type', 'image/png')
        self.send_header('Content-Length', str(len(png)))
        self.send_header('X-Recorte', tipo)
        self.end_headers()
        self.wfile.write(png)

    def log_message(self, *_):  # el log por defecto ensucia; lo que importa ya se imprime
        pass


def calentar():
    """Carga el modelo y hace un recorte de mentira al arrancar.

    🪤 En el VPS el PRIMER recorte tardó 72 s (30-nov-2026) y los siguientes ~3 s:
    sin esto, tras cada reinicio a la primera familia se le vencía el tiempo
    (60 s) y su cédula entraba con la foto sin recortar.
    """
    try:
        from rembg import remove
        with turno:
            remove(Image.new('RGB', (320, 320), (200, 200, 200)), session=sesion())
        print('[recorte] modelo caliente', flush=True)
    except Exception as e:  # sin red para bajar el modelo, etc.: se intenta de nuevo al primer uso
        print(f'[recorte] no se pudo calentar: {type(e).__name__}: {e}', flush=True)


if __name__ == '__main__':
    print(f'[recorte] escuchando en {PUERTO} (modelo {MODELO}, calentando…)', flush=True)
    threading.Thread(target=calentar, daemon=True).start()
    ThreadingHTTPServer(('0.0.0.0', PUERTO), Handler).serve_forever()
