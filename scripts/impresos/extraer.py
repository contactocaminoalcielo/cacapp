"""Extrae fondos y geometría de impresión sin copiar fotos, nombres ni fuentes.

Uso: python scripts/impresos/extraer.py POSTALES.pdf AFICHE.pdf
Requiere PyMuPDF (probado con 1.28.2). La aplicación usa los recursos generados.
"""
import argparse
import hashlib
import json
from pathlib import Path

import pymupdf as pdf


DESTINO = Path(__file__).resolve().parents[2] / "orbit-backend" / "pdf" / "impresos"

# Solo estos tres objetos son fondos verificados. Evita publicar una foto de
# cliente si Canva reasigna los números de objeto al exportar otro documento.
FONDOS = {
    "dorado.jpg": (94, "39e32b54d4c4e9c511ed1e261b13e56c5cbe12c7d5f432555e6819c9c6e8ad94"),
    "marmol.jpg": (85, "c2038fb3a8e5dd604c9329fc5788d930f276c6fdc6c9108f4b744c0fa4cfbf52"),
    "reverso.jpg": (463, "51c57b3940ca3e83837918b01055f901869f8da410a3ecd1a27f368601c260e2"),
}


def fondos(doc):
    salida = {}
    for nombre, (xref, esperado) in FONDOS.items():
        if hashlib.sha256(doc.xref_stream_raw(xref)).hexdigest() != esperado:
            raise ValueError(f"El fondo de {nombre} no corresponde a la plantilla verificada")
        imagen = pdf.Pixmap(pdf.csRGB, pdf.Pixmap(doc, xref))
        salida[nombre] = imagen.tobytes("jpeg", jpg_quality=98)
    return salida


def texto(x, y, size):
    # Centro horizontal y línea base en puntos, desde la esquina superior izquierda.
    return {"x": x, "y": y, "size": size}


def postales(pagina):
    centro = pagina.rect.width / 4
    # El original de Canva varía unos puntos entre celdas. Normalizamos las
    # parejas sobre la cuadrícula y separamos descendentes y segunda línea.
    def postal(fondo, y, w, h, nombre, frase):
        return {
            "fondo": fondo, "x": round(centro - w / 2, 3), "y": y,
            "w": w, "h": h, "radio": round(h / 6, 3),
            "nombre": texto(centro, *nombre), "frase": texto(centro, *frase),
        }

    return {
        "w": pagina.rect.width, "h": pagina.rect.height, "columnas": 2, "filas": 4,
        "color": "#a88654", "fuente": "Allura", "reverso": "reverso.jpg",
        "mensajes": [
            "Tu amor vive por siempre en nuestro corazón",
            "No importa el tiempo, tu huella permanece.",
        ],
        "plantillas": [
            postal("dorado.jpg", 38.61, 311.09, 195.98, (258.5, 37), (285.5, 19)),
            # El fondo independiente lleva el corazón 4 puntos más abajo.
            postal("marmol.jpg", 37.5, 311.08, 203.39, (262.5, 34), (288, 18)),
        ],
    }


def trazado(segmentos):
    def punto(p):
        return f"{p.x:.2f} {p.y:.2f}"

    inicio = "M" + punto(segmentos[0][1])
    curvas = [tipo.upper() + " ".join(map(punto, resto)) for tipo, _, *resto in segmentos]
    return inicio + "".join(curvas) + "Z"


def caja(segmentos):
    # Los controles de una curva pueden quedar fuera del óvalo. Aproximar los
    # extremos sobre la curva limita el recorte extra, con 0,25 pt de margen.
    puntos = []
    for tipo, inicio, *resto in segmentos:
        puntos.extend((inicio, resto[-1]))
        if tipo == "c":
            a, b, fin = resto
            for i in range(1, 64):
                t = i / 64
                u = 1 - t
                puntos.append(inicio * u**3 + a * (3*u*u*t) + b * (3*u*t*t) + fin * t**3)
    xs, ys = zip(*puntos)
    return {
        "x": round(min(xs) - .25, 2), "y": round(min(ys) - .25, 2),
        "w": round(max(xs) - min(xs) + .5, 2), "h": round(max(ys) - min(ys) + .5, 2),
    }


def afiche(pagina):
    formas = [
        obj["items"] for obj in pagina.get_drawings(extended=True)
        if obj["type"] == "clip" and obj["level"] == 5 and len(obj["items"]) > 1
    ]
    if list(map(len, formas)) != [4, 4, 4, 4, 8, 18, 8, 18, 4, 4, 4, 4, 10, 41]:
        raise ValueError("No se reconocen los seis marcos del afiche")

    def foto(id_foto, clip, borde, color="#878074"):
        return {
            "id": id_foto, **caja(clip), "clip": trazado(clip),
            "borde": trazado(borde), "color": color,
        }

    return {
        "w": pagina.rect.width, "h": pagina.rect.height,
        "marco": {"x": 42.66, "y": 49.84, "w": 758.27, "h": 1121.3, "grosor": 10.12},
        "color": "#231f20", "fuente": "Chewy",
        "nombre": texto(pagina.rect.width / 2, 210, 125.01),
        "frase": {**texto(pagina.rect.width / 2, 912.9, 45.3), "texto": "Te amaré por siempre"},
        "fotos": [
            # La almohadilla usa dos trazados compuestos con nueve segmentos por anillo.
            foto("principal", formas[7][9:], formas[5][:9]),
            foto("superiorIzquierda", formas[8], formas[0]),
            foto("superiorDerecha", formas[9], formas[1]),
            foto("lateralIzquierda", formas[10], formas[3]),
            foto("lateralDerecha", formas[11], formas[2]),
            foto("corazon", formas[12], formas[13], "#231f20"),
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("postales", type=Path)
    parser.add_argument("afiche", type=Path)
    args = parser.parse_args()
    with pdf.open(args.postales) as tarjetas, pdf.open(args.afiche) as cartel:
        plantillas = {"postales": postales(tarjetas[0]), "afiche": afiche(cartel[0])}
        imagenes = fondos(tarjetas)
    DESTINO.mkdir(parents=True, exist_ok=True)
    for nombre, contenido in imagenes.items():
        (DESTINO / nombre).write_bytes(contenido)
    datos = json.dumps(plantillas, ensure_ascii=False, indent=2) + "\n"
    (DESTINO / "plantillas.json").write_bytes(datos.encode("utf-8"))


if __name__ == "__main__":
    main()
