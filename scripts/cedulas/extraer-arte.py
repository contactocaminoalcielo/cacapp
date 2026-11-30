# Saca el ARTE FIJO de la cédula de los archivos de Illustrator (.ai) de David.
#
# Los .ai son hojas de trabajo: traen cédulas de clientes reales encima. Este
# script le quita a cada diseño lo que cambia (datos y fotos), recorta UNA
# tarjeta y la deja lista como plantilla para la vista previa del formulario.
# Las posiciones de cada dato están en `src/lib/cedulaArte.js`.
#
# Uso (necesita PyMuPDF y Pillow):
#   python -I scripts/cedulas/extraer-arte.py <carpeta con los .ai> src/assets/cedulas orbit-backend/pdf/cedulas
# (el tercer argumento es opcional: las plantillas a 600 dpi para el PDF de impresión)
#
# ⚠️ Los .ai NO van al repositorio: tienen datos personales de clientes.
# ⚠️ Si llega un diseño nuevo (p. ej. la mini raza grande), agregarlo a CARAS
#    con su recorte (en puntos, medido sobre la hoja) y revisar la imagen que
#    sale: un rótulo fijo pegado a un dato puede perder una letra.
import sys, os, io
import pymupdf
from PIL import Image

# cara: (archivo .ai, recorte en pt, giro para que el texto quede derecho, quitar imágenes, ancho web)
CARAS = {
    'grande-frente':  ('CEDULA_GRANDE_FRONTAL.ai',  (87.5, 25.0, 335.5, 190.0),   0, True,  1400),
    # La huella del reverso se quita del fondo y se guarda aparte (`huella.png`,
    # ver HUELLA): es la que sale por defecto, y encima puede ir la de cada
    # mascota (David, 30-nov: «falta la foto … de la huella o patica»).
    'grande-reverso': ('CEDULA_POSTERIOR copia.ai', (85.5, 26.5, 339.5, 191.0),   0, True, 1400),
    # 🪤 Las minis se identifican por su TAMAÑO, no por el nombre del archivo
    # (David, 30-nov): los dos juegos dicen «RPeq». La de 45 × 59 mm es la de
    # raza GRANDE; la de 34 × 48 mm, la de raza PEQUEÑA.
    'mini-grande-frente':   ('MINIRAZAPEQ FRONTAL.ai',   (83.0, 198.5, 211.0, 366.5),  90, True, 1100),
    'mini-grande-reverso':  ('MINIRAZAPEQ POSTERIOR.ai', (84.5, 198.0, 212.5, 367.0), 270, True, 1100),
    'mini-pequena-frente':  ('MC_RPeq_Frontal.ai',       (87.2, 224.2, 183.4, 360.2),  90, True, 1000),
    'mini-pequena-reverso': ('MC_RPeq_Posterior.ai',     (146.0, 223.8, 240.0, 359.3), 270, True, 1000),
}
# Textos que son del diseño y se quedan; todo lo demás es dato de un cliente.
FIJOS = {
    'NOMBRE', 'RAZA', 'ESPECIE', 'GENERO', 'ADULTO RESPONSABLE', 'IDENTIFICACIÓN DE MASCOTA',
    'IDENTIFICACIÓN DE  MASCOTA', 'CEDULA FELINA Y CANINA', 'Nº_ID',
    'Documento de identiﬁcación complementaria de propiedad', 'FECHA DE NACIMIENTO',
    'FECHA DE EXPEDICIÓN', 'FECHA DE EXPEDICION', 'CIUDAD', 'COLOR', 'AMIGOS DE LOS PELUDITOS',
    'DOCUMENTO CREADO POR EMPRESA PRIVADA Y NO', 'EXPEDIDO POR ENTIDAD ESTATAL',
}

def limpiar(pagina, quitar_imagenes):
    for b in pagina.get_text('dict')['blocks']:
        if b['type'] != 0:
            continue
        for l in b['lines']:
            for s in l['spans']:
                t = s['text'].strip()
                # SourceSerif = «REPUBLICA DE COLOMBIA»; Myriad = restos ocultos del archivo.
                if not t or t in FIJOS or s['font'].startswith(('SourceSerif', 'Myriad')):
                    continue
                # Caja reducida al centro del renglón: la caja completa se monta
                # sobre el rótulo de arriba y le borra letras.
                r = pymupdf.Rect(s['bbox'])
                gy = r.height * 0.3 if r.height < r.width else 0
                gx = r.width * 0.3 if r.width <= r.height else 0
                pagina.add_redact_annot(pymupdf.Rect(r.x0 + gx, r.y0 + gy, r.x1 - gx, r.y1 - gy), fill=False)
    pagina.apply_redactions(images=0, graphics=0, text=0)
    if quitar_imagenes:
        for im in pagina.get_images(full=True):
            pagina.delete_image(im[0])

# La huella genérica del diseño: la única imagen del reverso grande. Su sitio en
# la tarjeta (x 12,2 % · y 24,56 % · ancho 33,45 % · alto 68,86 %) está en
# `cedulaArte.js` (`ARTE['grande-reverso'].huella`).
HUELLA = 'CEDULA_POSTERIOR copia.ai'

def huella(origen, carpetas):
    doc = pymupdf.open(os.path.join(origen, HUELLA), filetype='pdf')
    xref, smask = doc[0].get_images(full=True)[0][:2]
    pix = pymupdf.Pixmap(doc, xref)
    if pix.colorspace and pix.colorspace.n != 3:
        pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
    if smask:
        pix = pymupdf.Pixmap(pix, pymupdf.Pixmap(doc, smask))
    im = Image.open(io.BytesIO(pix.tobytes('png')))
    for c in carpetas:
        im.save(os.path.join(c, 'huella.png'), optimize=True)
        print('huella', im.size, im.mode, os.path.getsize(os.path.join(c, 'huella.png')) // 1024, 'KB', '->', c)

def main(origen, destino, imprenta=None, dpi=600):
    os.makedirs(destino, exist_ok=True)
    if imprenta:
        os.makedirs(imprenta, exist_ok=True)
    huella(origen, [c for c in (destino, imprenta) if c])
    for cara, (archivo, recorte, giro, quitar, ancho) in CARAS.items():
        pagina = pymupdf.open(os.path.join(origen, archivo), filetype='pdf')[0]
        limpiar(pagina, quitar)
        m = pymupdf.Matrix(dpi / 72, dpi / 72).prerotate(giro)
        pix = pagina.get_pixmap(matrix=m, clip=pymupdf.Rect(recorte), alpha=True)
        im = Image.open(io.BytesIO(pix.tobytes('png')))  # por PNG: `samples` trae el alfa premultiplicado
        if imprenta:
            # Para el PDF de impresión: a los 600 dpi completos, sin reducir.
            salida = os.path.join(imprenta, f'{cara}.webp')
            im.save(salida, quality=93, method=6)
            print(cara, 'imprenta', im.size, os.path.getsize(salida) // 1024, 'KB')
        im = im.resize((ancho, round(im.height * ancho / im.width)), Image.LANCZOS)
        salida = os.path.join(destino, f'{cara}.webp')
        im.save(salida, quality=88, method=6)
        print(cara, f'{pix.width}x{pix.height} a {dpi} dpi ->', im.size, os.path.getsize(salida) // 1024, 'KB')

if __name__ == '__main__':
    if len(sys.argv) < 3:
        sys.exit('uso: extraer-arte.py <carpeta con los .ai> <carpeta de salida>')
    main(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)
