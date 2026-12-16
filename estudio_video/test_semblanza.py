import unittest
from copy import deepcopy
from PIL import Image,ImageDraw
from direccion import inscription,plan,verify,pages,wrap
from semblanza import sentence

def case(items):
    p=dict(name='Luna',qualities=items,photos=[{}]*5,phrases=[dict(after=2,text='Mi amor'),dict(after=5,text='Te queremos siempre.')])
    p['scenes']=plan(p)
    p['seconds']=sum(s['seconds'] for s in p['scenes'])
    verify(p)
    return p

class Semblanza(unittest.TestCase):
    def test_pausas(self):
        a='Siempre que llegaba del colegio, pasábamos horas jugando hasta que nos cansábamos y llegaba la tarde.'
        b='Después, nos arrunchábamos juntitas en la camita para dormir.'
        self.assertEqual(list(pages(a+' '+b)),[a,b])
        first='Tus pasos nos acompañaban cada mañana por el sendero que tanto querías,'
        last='y al volver a casa siempre nos esperabas junto a la puerta del jardín.'
        self.assertEqual(list(pages(first+' '+last)),[first,last])
        self.assertEqual(list(pages('Gracias, mi amor. Siempre juntos.')),['Gracias, mi amor. Siempre juntos.'])

    def test_sin_pausas(self):
        for text in ['Nuestra querida amiga nos acompañó durante tantos años '*6,
                     'La Dra. Elena te cuidó durante 12,5 años. '+('Te recordamos cada día, '*8)+'«Siempre juntos.»']:
            cuts=list(pages(text))
            self.assertGreater(len(cuts),1)
            self.assertEqual(' '.join(cuts),' '.join(text.split()))
            for cut in cuts:
                self.assertLessEqual(len(wrap(cut,35,496)),5)
                self.assertFalse(cut.endswith(('Dra.','12,')))

    def test_adjetivos(self):
        raw=['Amorosa ','Fiel','Tierna ','Alegré','Noble']
        before=deepcopy(raw)
        p=case(raw)
        self.assertEqual(sentence(p),'Luna, siempre recordaremos lo amorosa, fiel, tierna, alegre y noble que eras.')
        self.assertEqual(raw,before)
        copies=[' '.join(s['copy'].split()) for s in p['scenes'] if s['style']=='photo']
        self.assertEqual(len(set(copies)),5)
        for word,line in zip(['amorosa','fiel','tierna','alegre','noble'],copies):
            self.assertIn(word,line)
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
        pages=[s for s in p['scenes'] if s['style']=='photo']
        self.assertEqual(len(set(s['copy'] for s in pages)),5)
        for s in pages:self.assertIn(p['qualities'][0],s['copy'])
        for s in pages:
            im=Image.new('RGBA',(1280,720))
            inscription(ImageDraw.Draw(im),s['copy'],'amor')
            x,y,r,b=im.getbbox()
            self.assertTrue(x>=100 and r<=660 and y>=241 and b<600)
        pages[0]['copy']='Incompleto'
        with self.assertRaises(ValueError):verify(p)

if __name__=='__main__':unittest.main()
