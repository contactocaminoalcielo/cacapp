"""Regresiones de identidad y del control visual de la película final."""
import unittest
from pathlib import Path
from unittest.mock import patch
import numpy as np
from control_cine import presence
from recuperar import recuperar,coincide
from morfologia import base
from PIL import Image

class Presencia(unittest.TestCase):
    def test_visible_y_ausente(self):
        fondo=np.ones((90,160),dtype=np.uint8)*89
        figura=fondo.copy()
        figura[32:72,87:106]=165
        escenas=[dict(style='title',seconds=6),dict(style='photo',seconds=7),
                 dict(style='quote',seconds=7),dict(style='end',seconds=7)]
        checks={i:(figura,fondo) for i in (6,33,42)}
        mp4={i:figura.copy()+1 for i in checks}
        self.assertEqual(len(presence(escenas,mp4,checks)),3)
        for index in checks:
            with self.assertRaises(ValueError):presence(escenas,{**mp4,index:fondo},checks)
            with self.assertRaises(ValueError):presence(escenas,mp4,{**checks,index:(fondo,fondo)})
            with self.assertRaises(ValueError):presence(escenas,mp4,{i:v for i,v in checks.items() if i!=index})

    def test_proporciones_independientes(self):
        from campanita import snout_drop
        dog=base('canino','Schnauzer')
        self.assertEqual(snout_drop('Schnauzer',dog['shape'],.80),.197)
        self.assertEqual(snout_drop('Criollo',None,.95),.22)
        self.assertEqual(snout_drop('Criollo',None,None),0.)
        self.assertLess(snout_drop('Criollo',None,.60),snout_drop('Criollo',None,.95))
        self.assertEqual(snout_drop('Bulldog inglés',None,.95),0.)

    def test_revisar_tambien_las_recuperaciones(self):
        from rostro import compare_render
        p=dict(direction=dict(provisional=True,ratio=.9),warnings=[],privateOnly=True)
        with patch('PIL.Image.open') as source,patch('rostro.landmarks',return_value=None):
            frame=source.return_value.__enter__.return_value
            frame.width,frame.height=960,540
            self.assertIn('ojos y nariz',compare_render(p,Path('.')))
        self.assertTrue(p['privateOnly'])
        self.assertTrue(p['warnings'])

    def test_bases(self):
        self.assertEqual(base('canino','BULDOG INGLES')['base'],'Bulldog inglés')
        self.assertNotEqual(base('canino','Bulldog francés')['shape'],base('canino','English Bulldog')['shape'])
        self.assertIsNone(base('felino','Buldog ingles'))
        self.assertFalse(coincide([0,0,.3,1],[0,0,.3,1]))
        self.assertTrue(coincide([.04,.15,.83,1],[.286,.457,.955,.993],True))
        self.assertFalse(coincide([.04,.15,.83,1],[.286,.457,.955,.993]))
        self.assertFalse(coincide([0,0,.3,1],[0,0,.3,1],True))

    def test_referencia_solo_del_pedido(self):
        e=dict(animals=1,match=True,people=False,confidence=.91,box=[.1,.1,.9,.9],rgb=[150,120,60])
        def pedir(segundo,otro='b',minimo=2):
            p=dict(character='paisaje',species='Perro',breed='Criolla',direction=dict(evidence=[e,segundo]),
                  photos=[{'hash':'a'},{'hash':otro}],policy={'refs':minimo},team=[],warnings=[])
            with patch('recuperar.photo',return_value=Image.new('RGB',(300,300))),patch('recuperar.detect',return_value=e),\
                    patch('recuperar.landmarks',return_value=(None,np.array([.91]),None)),\
                    patch('recuperar.measure',return_value=(.88,[148,115,56],.6)):
                recuperar(Path('.'),p)
            return p
        for bad in [pedir(e,'a'),pedir(dict(e,animals=2)),pedir(dict(e,match=False)),pedir(e,minimo=3)]:
            self.assertEqual(bad['character'],'paisaje')
        p=pedir(dict(e,people=True))
        self.assertTrue(p['privateOnly'])
        self.assertEqual(p['character'],'canino')
        self.assertEqual(p['direction']['reference'],1)
        self.assertNotIn('variant',p['direction'])

if __name__=='__main__':unittest.main()
