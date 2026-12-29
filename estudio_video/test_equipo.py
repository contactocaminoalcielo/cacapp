import unittest, tempfile, wave
from pathlib import Path
from unittest.mock import patch
import numpy as np
import equipo

class Team(unittest.TestCase):
    def test_edit(self):
        for auto,n,votes,expected in [(True,4,4,'normal'),(True,5,4,'lectura'),(True,10,7,'normal'),(False,6,6,'normal')]:
            p=dict(choice='normal',automatic=auto,preference=dict(count=n,votes=votes,style='lectura'))
            equipo.editor(p)
            self.assertEqual(p['styleChoice'],expected)

    def test_crop(self):
        evidence=dict(box=[.7,.2,.94,.5],confidence=.9,people=False)
        zoom,x,y=equipo.camera(evidence,1800,900)
        self.assertGreater(zoom,1)
        self.assertLess(x,0)
        for e in [{},dict(evidence,people=True),dict(evidence,confidence=.5)]:
            self.assertEqual(equipo.camera(e,1800,900),(1.,0.,0.))
        class Film:
            def shot(self,*args):return lambda t:np.zeros((720,1280,3),np.uint8)
        p=dict(species='Perro',photos=[dict(width=1800,height=900)],warnings=[],privateOnly=False,
               scenes=[dict(style='photo',image=0)],direction=dict(evidence=[evidence]))
        with patch.object(equipo,'detect',return_value=dict(people=True,match=False)):
            equipo.photography(None,p,Film())
        # Una persona no retiene el corte: queda anotada y Calidad decide.
        self.assertFalse(p['privateOnly'])
        self.assertFalse(p['warnings'])
        self.assertTrue(p['personas'])
        self.assertEqual(p['direction']['moves'][0],(1.,0.,0.))

    def test_sound(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'audio.wav'
            for level in [31000,0]:
                with wave.open(str(path),'wb') as w:
                    w.setparams((2,2,8000,0,'NONE',''))
                    w.writeframes(np.full(16000,level,dtype='<i2').tobytes())
                if level:
                    equipo.mix({},path)
                    with wave.open(str(path),'rb') as w:
                        self.assertEqual(w.getnframes(),8000)
                        self.assertLessEqual(np.frombuffer(w.readframes(8000),'<i2').max(),30000)
                else:
                    with self.assertRaises(ValueError):equipo.mix({},path)

    def test_final_review(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder=Path(tmp)
            equipo.Image.new('RGB',(12,12)).save(folder/'0.jpg')
            p=dict(qualityReport=dict(shots=1,samples=120),scenes=[dict(style='photo',image=0)],
                   species='Gato',direction=dict(evidence=[dict(people=False,match=True)]),
                   seconds=60,privateOnly=False,warnings=[])
            with patch.object(equipo,'detect',return_value=dict(people=True,match=False)):
                equipo.quality(p,folder)
            self.assertTrue(p['privateOnly'])
            self.assertEqual(len(p['warnings']),1)
            self.assertTrue(p['personas'])

    def test_policy(self):
        p=dict(policy=dict(pace='lectura',review='strict'),automatic=True,choice='normal',
               qualityReport=dict(shots=1,samples=120),scenes=[{}],seconds=60,warnings=[],privateOnly=False)
        equipo.editor(p)
        self.assertEqual(p['styleChoice'],'lectura')
        equipo.quality(p)
        self.assertTrue(p['privateOnly'])
        p['automatic']=False
        equipo.editor(p)
        self.assertEqual(p['styleChoice'],'normal')

    def test_restore(self):
        data=np.full((100,100,3),60,np.uint8)
        data[:,50:]=160
        image=equipo.Image.fromarray(data)
        output=np.array(equipo.restore(image))
        self.assertTrue(np.array_equal(data,np.array(image)))
        self.assertEqual(data.shape,output.shape)
        self.assertLessEqual(np.abs(output.astype(float)-data).max(),10)
        self.assertGreater(output[35,50,0],data[35,50,0])

    def test_integrity(self):
        with self.assertRaises(ValueError):
            equipo.quality(dict(qualityReport=dict(shots=1,samples=3),scenes=[{}],seconds=60))

if __name__=='__main__':unittest.main()
