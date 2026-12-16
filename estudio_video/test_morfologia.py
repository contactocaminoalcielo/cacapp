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
        for breed,h in [('mestiza','b'),('Cocker','a'),(None,'b')]:
            p=perfil(breed,[.3]*3,0,h)
            self.assertEqual(p['character'],'paisaje')
            self.assertTrue(p['privateOnly'])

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
