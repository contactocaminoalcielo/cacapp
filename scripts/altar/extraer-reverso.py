"""Exporta únicamente las dos caras visibles y el papel de Altar.ai (PDF).

Uso: python scripts/altar/extraer-reverso.py RUTA_AL_AI
Requiere PyMuPDF. No se distribuye el .ai ni su capa de datos oculta.
"""
import sys
from pathlib import Path

import pymupdf as pdf


destino = Path(__file__).resolve().parents[2] / 'orbit-backend' / 'pdf' / 'altar'
destino.mkdir(parents=True, exist_ok=True)
doc = pdf.open(sys.argv[1], filetype='pdf')
pagina = doc[0]
assert len(doc) == 1 and abs(pagina.rect.width - 595.276) < .01
puestos = [(88.060, 24.597, 337.211, 188.094), (86.726, 198.261, 335.516, 359.927)]
# La plantilla tiene objetos de una cédula DEBAJO de los reversos. Dibujar
# solamente los dos formularios del arte, sin esos objetos ni sus metadatos.
assert [obj[0] for obj in pagina.get_xobjects()[:3]] == [31, 41, 42]
doc.update_stream(31, b'q /Fm0 Do Q q /Fm1 Do Q')
for i, rect in enumerate(puestos):
    pagina.get_pixmap(clip=rect, dpi=600).save(destino / f'reverso-{i}.png')

# La acuarela es un formulario independiente del logo.
doc.update_stream(41, b'q /Fm0 Do Q')
pagina = doc.reload_page(pagina)
pagina.get_pixmap(clip=puestos[0], dpi=400).save(destino / 'papel.png')
