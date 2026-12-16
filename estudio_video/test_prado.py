import unittest
from unittest.mock import patch
from pathlib import Path
import numpy as np
from PIL import Image
from direccion import Film,plan,verify

class PradoTest(unittest.TestCase):
    def setUp(self):
        self.p=dict(name='Sol',qualities=list('ABCDE'),photos=[dict(gain=1)]*5,
                    phrases=[dict(after=i,text='Gracias') for i in (2,5)],
                    direction=dict(coat=[.5,.4,.3]),character='canino')
        self.p['scenes']=plan(self.p)
        self.p['seconds']=sum(s['seconds'] for s in self.p['scenes'])
        verify(self.p)

    def test_prado(self):
        self.assertEqual(self.p['seconds'],60)
        self.p['direction'].update(shape=[1.04,.94,.91,-1],model='Cocker')
        self.p['breed']='Cocker'
        with patch('direccion.Prado') as camera,patch('direccion.photo',return_value=Image.new('RGB',(420,600),'white')),patch('direccion.flight') as butterfly:
            film=Film(self.p)
            self.assertEqual(camera.call_args.kwargs['shape'],self.p['direction']['shape'])
            film.camera.frame.side_effect=lambda *a,**kw:np.full((720,1280,3),80,np.uint8)
            for shot in self.p['scenes']:
                if shot['style']!='photo':continue
                frame=film.shot(Path('.'),self.p,shot,0)(3)
                self.assertGreater(frame[300:420,820:980].mean(),200)
                self.assertGreater(frame[185:530,160:550].std(),10)
            film.camera.frame.assert_not_called()
            end=film.shot(Path('.'),self.p,self.p['scenes'][-1],50)
            end(1)
            end(5)
            self.assertEqual(film.camera.frame.call_args.kwargs['run'],1)
            self.assertGreater(butterfly.call_args.args[2],butterfly.call_args_list[0].args[2])

    def test_quotes(self):
        for role in ('canino','felino'):
            self.p['character']=role
            with patch('direccion.Prado') as camera:
                film=Film(self.p)
                self.assertEqual(camera.call_args.kwargs['felino'],role=='felino')
                film.camera.frame.side_effect=lambda *a,**kw:np.zeros((720,1280,3),np.uint8)
                for shot in self.p['scenes']:
                    if shot['style']!='quote':continue
                    for page in (0,1):
                        film.shot(Path('.'),self.p,dict(shot,page=page),0)(2)
                        self.assertEqual(film.camera.frame.call_args.kwargs.get('run',0),page)

if __name__=='__main__':unittest.main()
