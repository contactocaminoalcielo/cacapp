import unittest
from copy import deepcopy
from PIL import Image,ImageDraw
from direccion import inscription,plan,verify
from semblanza import sentence

def case(items):
    p=dict(name='Luna',qualities=items,photos=[{}]*5,phrases=[dict(after=2,text='Mi amor'),dict(after=5,text='Te queremos siempre.')])
    p['scenes']=plan(p)
    p['seconds']=sum(s['seconds'] for s in p['scenes'])
    verify(p)
    return p

class Semblanza(unittest.TestCase):
    def test_adjetivos(self):
        raw=['Amorosa ','Fiel','Tierna ','Alegré','Noble']
        before=deepcopy(raw)
        p=case(raw)
        self.assertEqual(sentence(p),'Luna, siempre recordaremos lo amorosa, fiel, tierna, alegre y noble que eras.')
        self.assertEqual(raw,before)
        copies=[' '.join(s['copy'].split()) for s in p['scenes'] if s['style']=='photo']
        self.assertEqual(copies,['Siempre recordaremos lo amorosa, fiel, tierna, alegre y noble que eras.']*5)
        self.assertEqual([s['copy'] for s in p['scenes'] if s['style']=='quote'],['Mi amor','Te queremos siempre.'])

    def test_sustantivos(self):
        p=case(['Inteligencia','Lealtad','Amor','Alegria','Compañia'])
        self.assertEqual(sentence(p),'Luna, gracias por tu inteligencia, tu lealtad, tu amor, tu alegría y tu compañía.')

    def test_conjuncion(self):
        p=case(['Fiel','Noble','Tierna','Alegre','Inolvidable'])
        self.assertIn('alegre e inolvidable',sentence(p))

    def test_mixta(self):
        p=case(['Ternura','Belleza','Amorosa','Elegante','Cariñosa'])
        self.assertIn('tu ternura y tu belleza y lo amorosa, elegante y cariñosa que eras',sentence(p))

    def test_otros(self):
        items=['Nacho','Paz','Inés','Amor','María']
        p=case(items)
        for item in items:self.assertIn(item,sentence(p))
        self.assertNotIn('que eras',sentence(p))

    def test_texto_extenso(self):
        p=case(['El amor que tenías por los paseos de la tarde junto al parque']*5)
        pages=list({s['stanza']:s for s in p['scenes'] if s['style']=='photo'}.values())
        self.assertGreater(len(pages),1)
        transcript=' '.join(' '.join(s['copy'] for s in pages).split())
        self.assertEqual('Luna, '+transcript[0].lower()+transcript[1:],sentence(p))
        for s in pages:
            im=Image.new('RGBA',(1280,720))
            inscription(ImageDraw.Draw(im),s['copy'],'amor')
            x,y,r,b=im.getbbox()
            self.assertTrue(x>=100 and r<=660 and y>=241 and b<600)
        pages[0]['copy']='Incompleto'
        with self.assertRaises(ValueError):verify(p)

if __name__=='__main__':unittest.main()
