"""Pruebas locales del análisis de altar. No descargan pesos ni usan red."""
import io
import unittest

import numpy as np
from PIL import Image

from server import foto_heic, medir_sujeto


class Altar(unittest.TestCase):
    def test_sin_primer_plano_o_sin_fondo(self):
        for opacidad in (0, 255):
            self.assertIsNone(medir_sujeto(Image.new('RGBA', (80, 70), (0, 0, 0, opacidad))))

    def test_limites_y_detalle_sin_contar_el_borde(self):
        plano = np.zeros((100, 100, 4), dtype=np.uint8)
        plano[20:95, 15:85] = 255
        sujeto = medir_sujeto(Image.fromarray(plano))
        self.assertEqual(sujeto, dict(x0=.15, x1=.85, y0=.2, y1=.95, detalle=0))
        plano[22:90:3, 25:75, :3] = 0
        self.assertGreater(medir_sujeto(Image.fromarray(plano))['detalle'], 40)

    def test_centrar_por_arriba_si_el_cuerpo_sale_del_marco(self):
        plano = np.zeros((100, 100, 4), dtype=np.uint8)
        plano[20:90, 30:70] = 255
        plano[90:, 0:80] = 255
        sujeto = medir_sujeto(Image.fromarray(plano))
        self.assertEqual((sujeto['x0'], sujeto['x1'], sujeto['y1']), (.3, .7, 1))

    def test_heic_a_jpeg(self):
        from pillow_heif import register_heif_opener
        register_heif_opener()
        buffer = io.BytesIO()
        Image.new('RGB', (210, 300)).save(buffer, format='HEIF')
        foto = Image.open(io.BytesIO(foto_heic(buffer.getvalue())))
        self.assertEqual((foto.format, foto.size), ('JPEG', (210, 300)))


if __name__ == '__main__':
    unittest.main()
