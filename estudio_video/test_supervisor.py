import unittest
from unittest.mock import patch
from pathlib import Path
from PIL import Image
import numpy as np
from recuperar import medir_rostro
from retrato_privado import preparar_retrato
from morfologia import base,adapt
from direccion import Film,plan
from control_cine import presence


class SupervisorTest(unittest.TestCase):
    def test_reencuadre_doble(self):
        face=(None,np.array([.8]),None)
        rasgos=(.77,np.array([96,80,78]),.65)
        for otra,acepta in [(rasgos,True),((1.2,rasgos[1],.65),False),(None,False)]:
            with patch('recuperar.landmarks',return_value=face) as medir,patch('recuperar.measure',side_effect=[None,rasgos,otra]):
                t,recuperado=medir_rostro(None,[.1,.1,.9,.9])
                self.assertEqual(recuperado,acepta)
                self.assertEqual(t is not None,acepta)
                self.assertEqual(medir.call_count,3)

    def test_base_curl(self):
        label='American curl pelo corto'
        self.assertIsNone(base('canino',label))
        model=base('felino',label)
        self.assertEqual(model['base'],'American Curl')
        p=dict(character='felino',breed=label,photos=[{'hash':i} for i in range(3)],
               warnings=[],direction=dict(evidence=[dict(rgb=[200,150,100])]*3))
        adapt(p)
        self.assertTrue(p['privateOnly'])
        self.assertEqual(p['direction']['model'],'American Curl')

    def test_composicion_solo_retratos_validos(self):
        e=dict(match=True,confidence=.9,people=False,animals=1)
        for fail in [dict(e,people=True),dict(e,animals=2),dict(e,portrait=True),dict(e,match=False)]:
            with self.assertRaises(ValueError):preparar_retrato(dict(direction={'evidence':[fail]}))
        p=dict(name='Sol',qualities=list('ABCDE'),photos=[dict(gain=1)]*5,privateOnly=False,team=[],warnings=[],
               phrases=[dict(after=i,text='Te recordamos') for i in (2,5)],direction={'evidence':[dict(e,people=True),e],'model':'otro'})
        preparar_retrato(p)
        self.assertTrue(p['privateOnly'])
        self.assertNotIn('model',p['direction'])
        self.assertEqual(p['direction']['retratos'],[1])
        film=Film(p)
        self.assertIsNone(film.camera)
        im=Image.fromarray(np.random.default_rng(32).integers(40,225,(650,420,3),dtype=np.uint8))
        with patch('retrato_privado.photo',return_value=im) as foto:
            for s in plan(p):
                if s['style']=='photo':continue
                shot=film.shot(Path('.'),p,s,0)
                t=1 if s['style']=='end' else s['seconds']/2
                img=shot(t)
                self.assertEqual(img.shape,(720,1280,3))
                foto.assert_called_with(Path('1.img'))
                check=shot.testigo(img,t)
                ok=presence([s],{int(t*2):check[0]},{int(t*2):check})
                self.assertEqual(len(ok),1)

if __name__=='__main__':unittest.main()
