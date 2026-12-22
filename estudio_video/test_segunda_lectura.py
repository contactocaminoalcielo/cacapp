import unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image
import numpy as np
from vision_local import segunda_lectura
from recuperar import recuperar

PET=dict(people=False,portrait=False,animals=1,match=True,confidence=.94,box=[.1,.1,.9,.9])
MISS=dict(people=False,portrait=False,animals=0,match=False)

class SegundaLectura(unittest.TestCase):
    def test_indicios_sensibles_y_dos_animales(self):
        for r in [dict(MISS,people=True),dict(MISS,portrait=True),dict(MISS,animals=2),
                  dict(MISS,animals=1),PET]:
            with patch('vision_local.detect') as detect:
                self.assertIs(segunda_lectura(None,16,r),r)
                detect.assert_not_called()

    def test_dos_vistas_y_misma_zona(self):
        def leer(otra):
            with patch('vision_local.detect',side_effect=[PET,otra]):
                return segunda_lectura(Image.new('RGB',(400,400)),16,MISS)
        self.assertTrue(leer(PET)['second'])
        self.assertNotIn('rgb',leer(dict(PET,rgb=[1,2,3])))
        self.assertTrue(leer(dict(PET,people=True))['people'])
        for otra in [dict(PET,box=[.1,.1,.3,.3]),dict(PET,confidence=.6),MISS]:
            self.assertFalse(leer(otra)['match'])

    def test_sin_raza_tres_rostros_y_siempre_privado(self):
        def ensayo(ids,ratios,breed=None):
            e=dict(PET,rgb=[159,132,100])
            p=dict(character='paisaje',species='Perro',breed=breed,photos=[dict(hash=h) for h in ids],
                   direction=dict(evidence=[e]*len(ids)),team=[],warnings=[])
            with patch('recuperar.photo',return_value=Image.new('RGB',(300,300))),\
                 patch('recuperar.detect',return_value=e),\
                 patch('recuperar.landmarks',return_value=(None,np.array([.85]),None)),\
                 patch('recuperar.measure',side_effect=[(r,e['rgb'],.5) for r in ratios]):
                recuperar(Path('.'),p)
            return p
        a=ensayo('abc',[.82,.81,.79])
        b=ensayo('xyz',[.39,.42,.37])
        for p in [a,b]:
            self.assertEqual(p['character'],'canino')
            self.assertTrue(p['privateOnly'])
            self.assertIsNone(p['breed'])
            self.assertNotIn('variant',p['direction'])
        self.assertNotEqual(a['direction']['shape'],b['direction']['shape'])
        for p in [ensayo('aba',[.75]*2),ensayo('abc',[.3,.9,.86]),ensayo('abc',[.7]*3,'Persa')]:
            self.assertEqual(p['character'],'paisaje')

if __name__=='__main__':unittest.main()
