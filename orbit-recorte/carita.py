"""Dónde está la cara de la mascota, y cómo recortarla sin dañarla.

David, 29-dic-2026: «está fallando el recorte… que no quite ojos, que no recorte
cara, y hay unas que incluso deja sin recortar».

Por qué fallaba: la carita se deducía SOLO del contorno (el ancho del 30 % de
arriba × 1,6). Con una oreja parada, la mascota acostada o alguien cargándola,
ese ancho no es el de la cabeza y el corte caía sobre la cara. Los ojos oscuros
quedaban como huecos del modelo de fondo. Y si la foto era un primer plano, no
había contorno que separar y se quedaba sin recortar.

Ahora, en orden:
  1. `buscar_mascota`: la caja del perro o gato (YOLOX). Así no se recorta a quien la carga.
  2. `buscar_rasgos`: ojos, nariz y cuello (AP-10K, leída también en espejo).
  3. El corte se mide desde los ojos y la nariz, y `proteger` los vuelve intocables.
Los dos modelos son archivos del volumen. Si falta alguno, se sigue sin él.
"""
import hashlib
import math
import os
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

DETECTOR_SHA = 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063'
CONF_RASGO = 0.42       # menos que esto, el punto no se cree
ANCHO_CABEZA = 2.35     # medio ancho del corte, en «unidades de cara» (ver `medida`)
BAJO_CABEZA = 2.55      # hasta dónde baja: barbilla y collar
FUNDIDO = 0.24


def escalon(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


# ── 1. La mascota ───────────────────────────────────────────────────────────
@lru_cache(maxsize=1)
def _detector():
    import onnxruntime as ort
    ruta = Path(os.getenv('RECORTE_DETECTOR', '/models/yolox.onnx'))
    with ruta.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != DETECTOR_SHA:
            raise ValueError('Modelo detector incorrecto')
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    red = ort.InferenceSession(str(ruta), opts, providers=['CPUExecutionProvider'])
    mallas = []
    for paso in (8, 16, 32):
        y, x = np.mgrid[:640 // paso, :640 // paso]
        mallas.append(np.stack([x, y, np.full_like(y, paso)], -1).reshape(-1, 3))
    return red, np.concatenate(mallas)


def _cajas(img, donde=(0, 0)):
    """([(puntaje, x0, y0, x1, y1)] de perros y gatos, ¿hay una persona?). Píxeles de la foto entera."""
    red, malla = _detector()
    escala = 640 / max(img.size)
    w, h = (max(1, round(n * escala)) for n in img.size)
    datos = np.full((640, 640, 3), 114, np.float32)
    datos[:h, :w] = np.asarray(img.resize((w, h)))
    salida = red.run(None, {red.get_inputs()[0].name: datos.transpose(2, 0, 1)[None]})[0][0]
    puntaje = salida[:, 4] * salida[:, 5 + 15:5 + 17].max(axis=1)      # 15 gato, 16 perro
    idx = np.flatnonzero(puntaje > .30)
    paso = malla[idx, 2:3]
    centro = (salida[idx, :2] + malla[idx, :2]) * paso
    medio = np.exp(salida[idx, 2:4]) * paso / 2
    c = np.hstack([np.maximum(centro - medio, 0), np.minimum(centro + medio, [w, h])]) / escala
    cajas = [(float(p), float(x0) + donde[0], float(y0) + donde[1], float(x1) + donde[0], float(y1) + donde[1])
            for p, (x0, y0, x1, y1) in zip(puntaje[idx], c)]
    return cajas, bool((salida[:, 4] * salida[:, 5]).max() > .50)


def buscar_mascota(img):
    """((x0, y0, x1, y1) de la mascota principal o None, ¿hay una persona?)."""
    cajas, persona = _cajas(img)
    if not cajas:
        # Pequeña dentro de la foto (cargada, en familia): se mira por partes.
        w, h = img.size
        aw, ah = int(w * .62), int(h * .62)
        for x in (0, w - aw):
            for y in (0, h - ah):
                cajas += _cajas(img.crop((x, y, x + aw, y + ah)), (x, y))[0]
    if not cajas:
        return None, persona
    # La más grande de las seguras: en una foto con dos, la del primer plano.
    return max(cajas, key=lambda c: c[0] * math.sqrt(max(0., (c[3] - c[1]) * (c[4] - c[2]))))[1:], persona


# ── 2. Los rasgos ───────────────────────────────────────────────────────────
def buscar_rasgos(img, caja, red):
    """Ojos, nariz y cuello dentro de `caja`. None si no hay una cara creíble."""
    x0, y0, x1, y1 = caja
    cx, cy, lado = (x0 + x1) / 2, (y0 + y1) / 2, max(x1 - x0, y1 - y0) * 1.25
    if lado < 60:
        return None
    vista = np.asarray(img.transform((256, 256), Image.Transform.AFFINE,
                                     (lado / 256, 0, cx - lado / 2, 0, lado / 256, cy - lado / 2),
                                     Image.Resampling.BILINEAR))
    lote = np.stack([vista, vista[:, ::-1]]).astype(np.float32)
    lote = (lote - np.float32([123.675, 116.28, 103.53])) / np.float32([58.395, 57.12, 57.375])
    xx, yy = red.run(None, {'input': np.ascontiguousarray(lote.transpose(0, 3, 1, 2))})
    pts = np.stack([xx.argmax(2), yy.argmax(2)], 2)[:, :4] / 2.
    conf = np.minimum(xx.max(2), yy.max(2))[:, :4]
    pts[1, :, 0] = 255 - pts[1, :, 0]
    pts[1], conf[1] = pts[1, [1, 0, 2, 3]], conf[1, [1, 0, 2, 3]]
    # Las dos lecturas (derecha y en espejo) tienen que decir lo mismo.
    difieren = np.linalg.norm(pts[0] - pts[1], axis=1)
    seguro = conf.mean(axis=0) * (difieren < 14)
    puntos = (pts.mean(axis=0) - 128) * (lado / 256) + [cx, cy]
    return validar(puntos, seguro)


def validar(puntos, seguro):
    ojos = [puntos[i] for i in (0, 1) if seguro[i] >= CONF_RASGO]
    if not ojos or seguro[2] < CONF_RASGO:
        return None
    nariz = puntos[2]
    centro = np.mean(ojos, axis=0)
    hocico = float(np.linalg.norm(nariz - centro))
    entre = float(np.linalg.norm(ojos[0] - ojos[1])) if len(ojos) == 2 else 0.
    if max(hocico, entre) < 6:
        return None
    return dict(ojos=ojos, nariz=nariz, centro=centro, medida=max(entre, .85 * hocico),
                cuello=puntos[3] if seguro[3] >= CONF_RASGO else None)


# ── 3. El recorte ───────────────────────────────────────────────────────────
def hacia_abajo(r):
    """Hacia dónde queda el cuerpo visto desde la cara (vector unitario)."""
    abajo = np.array([0., 1.])
    if r['cuello'] is not None:
        v = r['cuello'] - (r['centro'] + r['nariz']) / 2
        n = float(np.linalg.norm(v))
        if n > .5 * r['medida']:
            abajo = abajo * .8 + v / n
    return abajo / max(1e-6, float(np.linalg.norm(abajo)))


def zona_cabeza(forma, r):
    """0-1: la cabeza con sus orejas y su collar. Curva por debajo, sin rectas."""
    h, w = forma
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    c, u = (r['centro'] + r['nariz']) / 2, r['medida']
    v = hacia_abajo(r)
    t = (xx - c[0]) * v[0] + (yy - c[1]) * v[1]
    s = (xx - c[0]) * v[1] - (yy - c[1]) * v[0]
    # De los ojos para arriba se abre: ahí están las orejas.
    alto = np.where(t > 0, BAJO_CABEZA, 3.9) * u
    ancho = np.where(t > 0, ANCHO_CABEZA, ANCHO_CABEZA + .25 * np.clip(-t / u, 0, 2)) * u
    return escalon((1.0 - (s / ancho) ** 2 - (t / alto) ** 2) / FUNDIDO)


def ovalo_cara(forma, r):
    """Para un primer plano sin fondo que separar: un óvalo de bordes fundidos."""
    h, w = forma
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    c, u = (r['centro'] * .6 + r['nariz'] * .4), r['medida']
    return escalon((1.0 - ((xx - c[0]) / (2.3 * u)) ** 2 - ((yy - c[1]) / (2.5 * u)) ** 2) / .30)


def proteger(forma, r):
    """0-1: ojos, nariz y lo que hay entre ellos. Nunca se quita."""
    h, w = forma
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    puntos = [*r['ojos'], r['nariz']]
    radio = .40 * r['medida']
    lejos = np.full(forma, np.inf, np.float32)
    for i, a in enumerate(puntos):
        for b in puntos[i + 1:]:
            ab = b - a
            k = np.clip(((xx - a[0]) * ab[0] + (yy - a[1]) * ab[1]) / max(1e-6, float(ab @ ab)), 0, 1)
            lejos = np.minimum(lejos, np.hypot(xx - a[0] - k * ab[0], yy - a[1] - k * ab[1]))
    # El triángulo ojos-nariz por dentro.
    if len(puntos) == 3:
        a, b, c = puntos
        def lado(p, q):
            return (xx - p[0]) * (q[1] - p[1]) - (yy - p[1]) * (q[0] - p[0])
        d1, d2, d3 = lado(a, b), lado(b, c), lado(c, a)
        dentro = ((d1 >= 0) & (d2 >= 0) & (d3 >= 0)) | ((d1 <= 0) & (d2 <= 0) & (d3 <= 0))
        lejos[dentro] = 0
    return escalon((radio * 1.35 - lejos) / (radio * .7))


def limpiar(alfa, r=None):
    """Rellena los huecos de la silueta (ojos, nariz) y quita pedazos sueltos.

    Un hueco se rellena si es pequeño o si queda en la cara; el espacio grande
    entre el brazo y el cuerpo sigue siendo fondo.
    """
    m = alfa > 128
    if not m.any():
        return alfa
    huecos, n = ndimage.label(ndimage.binary_fill_holes(m) & ~m)
    if n:
        areas = np.bincount(huecos.ravel())
        rellenar = areas < .015 * m.sum()
        if r is not None:
            cara = zona_cabeza(alfa.shape, r) > .9
            en_cara = np.bincount(huecos.ravel(), weights=cara.ravel())
            rellenar |= en_cara > .6 * areas
        rellenar[0] = False
        relleno = ndimage.binary_dilation(rellenar[huecos], iterations=2)
        alfa = np.where(relleno, 255., alfa)
        m = alfa > 128
    partes, n = ndimage.label(m)
    if n > 1:
        areas = np.bincount(partes.ravel())
        areas[0] = 0
        principal = int(areas.argmax())
        if r is not None:
            x, y = r['centro'].round().astype(int)
            if 0 <= y < m.shape[0] and 0 <= x < m.shape[1] and partes[y, x]:
                principal = int(partes[y, x])
        cerca = ndimage.binary_dilation(partes == principal, iterations=3)
        alfa = np.where(cerca, alfa, 0.)
    return alfa


def ve_la_cara(alfa, r):
    """¿La silueta del modelo contiene los ojos y la nariz?"""
    h, w = alfa.shape
    for x, y in (*r['ojos'], r['nariz']):
        if not (0 <= x < w and 0 <= y < h):
            return False
        d = max(2, int(.12 * r['medida']))
        zona = alfa[max(0, int(y) - d):int(y) + d + 1, max(0, int(x) - d):int(x) + d + 1]
        if not zona.size or (zona > 128).mean() < .5:
            return False
    return True


def ampliar(caja, img, margen):
    x0, y0, x1, y1 = caja
    mx, my = (x1 - x0) * margen, (y1 - y0) * margen
    return (max(0, math.floor(x0 - mx)), max(0, math.floor(y0 - my)),
            min(img.width, math.ceil(x1 + mx)), min(img.height, math.ceil(y1 + my)))
