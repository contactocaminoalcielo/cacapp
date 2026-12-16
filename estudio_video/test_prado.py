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
        self.assertEqual(self.p['seconds'],63)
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
            import direccion
            with patch('direccion.fit',wraps=direccion.fit) as lettering:
                film.shot(Path('.'),self.p,self.p['scenes'][1],0)(3)
                labels=[call.args[1] for call in lettering.call_args_list]
                self.assertIn('Sol',labels)
                self.assertNotIn('Cocker',labels)
            end=film.shot(Path('.'),self.p,self.p['scenes'][-1],50)
            end(1)
            end(5)
            self.assertEqual(film.camera.frame.call_args.kwargs['run'],1)
            self.assertGreater(butterfly.call_args.args[2],butterfly.call_args_list[0].args[2])

    def test_giro(self):
        from direccion import turn
        a=np.full((838,1440,3),45,np.uint8)
        b=np.full_like(a,225)
        self.assertIs(turn(a,b,0),a)
        self.assertIs(turn(a,b,1),b)
        middle=turn(a,b,.5)
        self.assertLess(middle[410,240].mean(),60)
        self.assertGreater(middle[410,1200].mean(),200)
        self.assertLess(middle[410,850].mean(),middle[410,1200].mean())

    def test_cierre(self):
        with patch('direccion.Prado'),patch('direccion.flight') as wings:
            film=Film(self.p)
            film.camera.frame.side_effect=lambda *a,**kw:np.full((720,1280,3),110,np.uint8)
            scene=self.p['scenes'][-1]
            shot=film.shot(Path('.'),self.p,scene,50)
            self.assertEqual(scene['seconds'],7)
            opening,name,mark=[shot(t) for t in (.5,3,5.7)]
            self.assertFalse(mark[:90].any())
            self.assertGreater(opening.mean(),mark.mean())
            self.assertGreater(name[245:378,530:750].max(),190)
            self.assertGreater(mark[295:418,520:760].max(),190)
            self.assertEqual(film.camera.frame.call_args.kwargs['run'],1)
            self.assertEqual(wings.call_count,3)
            self.assertLess(wings.call_args.args[4],wings.call_args_list[0].args[4])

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
