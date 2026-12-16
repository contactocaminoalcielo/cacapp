import os, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from morfologia import base,adapt,recipe,DOGS,CATS

class TestBases(unittest.TestCase):
    def test_cache(self):
        with tempfile.TemporaryDirectory() as root,patch.dict(os.environ,CAMINO_MODELOS=root):
            a=base('canino','Buldog francés')
            a['shape'][0]=9
            recipe.cache_clear()
            b=base('canino','French bulldog')
            self.assertEqual(b['shape'][0],1)
            files=list(Path(root).glob('*.json'))
            self.assertEqual(len(files),1)
            self.assertEqual(set(b),{'version','base','role','shape','french'})
            self.assertIsNone(base('felino','Bulldog francés'))
            self.assertEqual(len(set(DOGS.values())),len(DOGS))
            self.assertEqual(len(set(CATS.values())),len(CATS))

    def test_aislamiento(self):
        def perfil(breed,color,bib,second='b'):
            p=dict(character='canino',breed=breed,photos=[dict(hash=x) for x in ['a',second]],
                   warnings=[],direction=dict(coat=color,evidence=[dict(rgb=color,bib=bib)]*2))
            adapt(p)
            return p
        a=perfil('Bulldog francés',[.41,.35,.26],1)
        b=perfil('Frenchie',[.13,.11,.12],0)
        for k in ['coat','bib']:self.assertNotEqual(a['direction'][k],b['direction'][k])
        for breed,h in [('desconocida','b'),('Cocker','a'),(None,'b')]:
            p=perfil(breed,[.3]*3,0,h)
            self.assertEqual(p['character'],'paisaje')
            self.assertTrue(p['privateOnly'])

    def test_medidas(self):
        from rostro import measure,variant
        import numpy as np
        pts=np.array([[[100.,100.],[150.,100.],[125.,114.]]]*2)
        img=np.full((256,256,3),150,np.uint8)
        self.assertAlmostEqual(measure(pts,np.ones((2,3)),img)[0],.28)
        pts[1,2]+=30
        self.assertIsNone(measure(pts,np.ones((2,3)),img))
        with tempfile.TemporaryDirectory() as root,patch.dict(os.environ,CAMINO_MODELOS=root):
            import json
            dog=base('canino','buldog frances')
            spec,cached=variant('canino',dog,-1,1,0)
            self.assertFalse(cached)
            self.assertLess(spec['shape'][1],dog['shape'][1])
            folder=Path(root)/'perfiles'
            folder.mkdir()
            (folder/(spec['code']+'.json')).write_text(json.dumps(spec))
            self.assertTrue(variant('canino',dog,-1,1,0)[1])
            self.assertFalse(variant('canino',dog,1,1,0)[1])

    def test_ortografia(self):
        import equipo
        p=dict(name='Milly',qualities=['Alegré'],phrases=[dict(text='Sienpre en mi corazon')])
        equipo.proofread(p)
        self.assertIn('corazón',p['team'][0]['decision'])
        self.assertIn('siempre',p['team'][0]['decision'])
        self.assertEqual(p['phrases'][0]['text'],'Sienpre en mi corazon')

    def test_minimo(self):
        from direccion import plan,verify
        for n in (1,3,5):
            p=dict(name='Sol',photos=[{}]*n,qualities=['Sol']*n,
                   phrases=[dict(after=n,text='Amor'),dict(after=n,text='Paz')])
            p['scenes']=plan(p)
            p['seconds']=sum(s['seconds'] for s in p['scenes'])
            verify(p)
            self.assertGreaterEqual(p['seconds'],60)
            self.assertEqual(p['scenes'][-1]['style'],'end')
            self.assertEqual([s['image'] for s in p['scenes'] if s.get('mount')=='album'],list(range(n)))

if __name__=='__main__':unittest.main()
