"""Pruebas del recorte de la cédula. Sin pesos ni red: los modelos se sustituyen."""
import io
import unittest
from unittest import mock

import numpy as np
from PIL import Image

import carita as cara
import server


def rasgos(ox=100, oy=80, u=40, seguro=(.9, .9, .9, .9)):
    p = np.array([[ox + u / 2, oy], [ox - u / 2, oy], [ox, oy + .7 * u], [ox, oy + 3 * u]], float)
    return cara.validar(p, np.array(seguro))


def foto(w=200, h=260):
    b = io.BytesIO()
    Image.effect_noise((w, h), 60).convert('RGB').save(b, 'JPEG')
    return b.getvalue()


def abrir(r):
    return np.asarray(Image.open(io.BytesIO(r[0])).getchannel('A'))


class Carita(unittest.TestCase):
    def con(self, alfa, r, caja=(40, 20, 160, 250), persona=False, **k):
        with mock.patch.object(cara, 'buscar_mascota', return_value=(caja, persona)), \
             mock.patch.object(cara, 'buscar_rasgos', return_value=r), \
             mock.patch.object(server, 'pose_altar'), \
             mock.patch.object(server, '_alfa', side_effect=lambda *_: alfa.copy()):
            return server.recortar(foto(), **k)

    def silueta(self):
        a = np.zeros((260, 200), np.float32)
        a[20:250, 40:160] = 255
        return a

    def test_ojos_como_huecos_se_devuelven(self):
        a = self.silueta()
        a[70:90, 110:130] = 0
        r = abrir(self.con(a, rasgos(), marco=True))
        self.assertGreater(r[80, 120], 250)
        self.assertGreater(r[108, 100], 250)

    def test_carita_corta_el_cuerpo_y_completo_no(self):
        self.assertLess(abrir(self.con(self.silueta(), rasgos(u=30), marco=True))[235, 100], 10)
        self.assertGreater(abrir(self.con(self.silueta(), rasgos(u=30), marco=True, completo=True))[235, 100], 240)

    def test_primer_plano_sale_en_ovalo(self):
        png, tipo = self.con(np.full((260, 200), 255, np.float32), rasgos(oy=120), marco=True)
        a = abrir((png,))
        self.assertEqual(tipo, 'ovalo')
        self.assertGreater(a[120, 120], 250)
        self.assertLess(a[2, 2], 5)

    def test_silueta_equivocada_no_borra_la_cara(self):
        a = np.zeros((260, 200), np.float32)
        a[180:250, 0:60] = 255
        png, tipo = self.con(a, rasgos(), marco=True)
        self.assertEqual(tipo, 'ovalo')
        self.assertGreater(abrir((png,))[80, 120], 250)

    def test_marco_conserva_el_tamano(self):
        self.assertEqual(abrir(self.con(self.silueta(), rasgos(), marco=True)).shape, (260, 200))
        self.assertNotEqual(abrir(self.con(self.silueta(), rasgos())).shape, (260, 200))

    def test_sin_cara_decide_el_contorno(self):
        self.assertEqual(self.con(self.silueta(), None, completo=True)[1], 'completo')
        self.assertEqual(self.con(self.silueta(), None)[1], 'revisar')
        self.assertIsNone(self.con(np.zeros((260, 200), np.float32), None))

    def test_si_solo_hay_gente_no_la_recorta(self):
        self.assertIsNone(self.con(self.silueta(), rasgos(), caja=None, persona=True))
        # La huella en la mano de alguien sí: solo se le quita el fondo.
        self.assertIsNotNone(self.con(self.silueta(), None, caja=None, persona=True, completo=True))

    def test_sin_modelos_sigue_funcionando(self):
        with mock.patch.object(cara, 'buscar_mascota', side_effect=FileNotFoundError), \
             mock.patch.object(server, 'pose_altar', side_effect=FileNotFoundError), \
             mock.patch.object(server, '_alfa', return_value=self.silueta()):
            self.assertIsNotNone(server.recortar(foto()))

    def test_rasgos_dudosos_no_valen(self):
        self.assertIsNone(rasgos(seguro=(.1, .1, .9, .9)))
        self.assertIsNone(rasgos(seguro=(.9, .9, .1, .9)))
        self.assertIsNotNone(rasgos(seguro=(.9, .1, .9, .1)))   # de perfil: un solo ojo


if __name__ == '__main__':
    unittest.main()
