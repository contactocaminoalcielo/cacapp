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
        self.assertEqual(self.p['seconds'],75)
        with patch('direccion.Prado') as camera,patch('direccion.photo',return_value=Image.new('RGB',(420,600),'white')),patch('direccion.pollen'):
            film=Film(self.p)
            film.camera.frame.side_effect=lambda *a,**kw:np.full((564,1280,3),80,np.uint8)
            run=[]
            for shot in self.p['scenes']:
                if shot['style']!='photo':continue
                frame=film.shot(Path('.'),self.p,shot,0)(3)
                run.append(film.camera.frame.call_args.kwargs['run'])
                self.assertEqual(frame[80:640,:500].min(),80)
                self.assertEqual(frame[80:640,960:].min(),255)
            self.assertEqual(run,[0,1,0,1,0])
            end=film.shot(Path('.'),self.p,self.p['scenes'][-1],68)
            end(5)
            self.assertEqual(film.camera.frame.call_args.kwargs['run'],1)

    def test_quotes(self):
        for role in ('canino','felino'):
            self.p['character']=role
            with patch('direccion.Prado'):
                film=Film(self.p)
                film.camera.frame.side_effect=lambda *a,**kw:np.zeros((564,1280,3),np.uint8)
                for shot in self.p['scenes']:
                    if shot['style']!='quote':continue
                    frame=film.shot(Path('.'),self.p,shot,0)
                    frame(2)
                    frame(13)
                    actions=film.camera.frame.call_args_list[-2:]
                    self.assertEqual(sum(c.kwargs.get('run',0) for c in actions),1)

if __name__=='__main__':unittest.main()
