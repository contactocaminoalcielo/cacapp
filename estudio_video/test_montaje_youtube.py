import itertools,sys,unittest,tempfile
from pathlib import Path
from unittest.mock import patch
from PIL import Image
from montaje_youtube import seleccion_youtube,sello_montaje
from vision_local import profile
from direccion import plan,verify,imagen_album,retrato_album
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'orbit-backend'/'calidad'))
import control

def lecturas(*personas):
    return [dict(people=x,portrait=False,match=True,animals=1,confidence=.95,rgb=[5,10,20]) for x in personas]

class MontajeYoutube(unittest.TestCase):
    def test_combinaciones(self):
        for tipo,n,minimo in [('VIDEO',5,3),('SHORT',3,2)]:
            for flags in itertools.product((False,True),repeat=n):
                orden=seleccion_youtube(tipo,lecturas(*flags))
                aptas={i for i,v in enumerate(flags,1) if not v}
                if len(aptas)<minimo or len(aptas)==n:
                    self.assertIsNone(orden)
                    continue
                self.assertEqual(len(orden),n)
                self.assertEqual({i for cuadro in orden for i in cuadro},aptas)
                self.assertTrue(all(a!=b for a,b in zip(orden,orden[1:])))
                if tipo=='SHORT':self.assertEqual(orden[2],sorted(aptas))
        for datos in ([],[{}]*5,[dict(people=None)]*5):
            self.assertIsNone(seleccion_youtube('VIDEO',datos))

    def pelicula(self,**kw):
        p=dict(photos=[{}]*5,warnings=[],species='perro',automatic=True,seleccionarYoutube=True,team=[],
               phrases=[dict(after=2,text='Uno.'),dict(after=5,text='Dos.')],name='Sol',
               qualities=['Fiel','Noble','Alegre','Tierno','Amor'])
        p.update(kw)
        fotos=lecturas(True,True,False,False,False)
        fotos[0].update(rgb=[245]*3)
        fotos[1].update(match=False)
        with patch('vision_local.inspect',side_effect=fotos):profile(Path('.'),p)
        return p

    def test_album_conserva_paginas_y_dedicatorias(self):
        p=self.pelicula()
        self.assertFalse(p['privateOnly'])
        self.assertFalse(p['warnings'])
        self.assertEqual(p['direction']['matches'],3)
        self.assertTrue(all('rgb' not in x for x in p['direction']['evidence'][:2]))
        p['scenes']=plan(p)
        p['seconds']=sum(s['seconds'] for s in p['scenes'])
        verify(p)
        album=[s for s in p['scenes'] if s['style']=='photo']
        self.assertEqual([s['image'] for s in album],[2,3,4,3,2])
        self.assertEqual([s['pagina'] for s in album],list(range(5)))
        self.assertGreaterEqual(p['seconds'],60)
        album[0]['image']=0
        with self.assertRaises(ValueError):verify(p)

    def test_encuadre_con_margen_solo_en_album_adaptado_y_automatico(self):
        p=self.pelicula(policy=dict(photos='auto'))
        e=p['direction']['evidence'][3]
        e.update(box=[.37,.40,.55,.75])
        im=Image.new('RGB',(1200,900))
        self.assertIs(retrato_album(im,dict(e,people=True)),im)
        self.assertIs(retrato_album(im,dict(e,confidence=.49)),im)
        self.assertIs(imagen_album(im,dict(p,policy=dict(photos='full')),3),im)
        self.assertIs(imagen_album(im,dict(p,albumSeguro=None),3),im)
        with patch('vision_local.detect',return_value=e) as detector:
            for _ in range(2):self.assertEqual(imagen_album(im,p,3).size,(660,660))
            detector.assert_called_once()
        self.assertFalse(p['privateOnly'])
        p['direction'].pop('encuadresAlbum')
        with patch('vision_local.detect',return_value=dict(e,people=True)):
            self.assertIs(imagen_album(im,p,3),im)
        self.assertTrue(p['personas'])
        self.assertFalse(p['privateOnly'])

    def test_sin_interferir_con_otros_cortes(self):
        for flags in [dict(automatic=False),dict(privateOnly=True),dict(rescateAnterior=True),dict(seleccionarYoutube=False)]:
            p=self.pelicula(**flags)
            self.assertNotIn('albumSeguro',p)
            self.assertTrue(p['privateOnly'])

    def test_calidad_recalcula_y_no_acepta_un_mapa_distinto(self):
        with tempfile.TemporaryDirectory() as tmp:
            ruta=Path(tmp)/'prueba.png'
            Image.effect_noise((550,550),64).convert('RGB').save(ruta)
            fotos=lecturas(True,False,False)
            hashes=['a','b','c']
            def revisar(mapa,lect=fotos,**kw):
                d=dict(kind='SHORT',species='gato',file='video',photos=[str(ruta)]*3,
                       montaje=mapa,hashes=hashes,digest='mp4')
                d.update(kw)
                with patch('control.media',return_value=None),patch('control.inspect',side_effect=lect):
                    return control.check(d)
            s=sello_montaje('SHORT',[[2],[3],[2,3]],hashes,'mp4')
            self.assertIsNone(revisar(s))
            self.assertIn('persona',revisar(None))
            # Solo un permiso que ya cubre personas levanta la retención.
            self.assertIsNone(revisar(None,personas=True))
            self.assertIn('persona',revisar(None,personas='true'))
            sin_mascota=lecturas(True,False,False)
            sin_mascota[0]['match']=False
            self.assertIn('especie',revisar(None,sin_mascota,personas=True))
            self.assertTrue(revisar(s,lecturas(False,True,False)))
            self.assertTrue(revisar(s,lecturas(True,True,False)))
            self.assertTrue(revisar(s,digest='otro'))
            self.assertTrue(revisar(s,hashes=hashes[::-1]))
            self.assertTrue(revisar(s,kind='MEMORIAL'))
            self.assertTrue(revisar(dict(s,plan=[[1],[3],[1,3]])))
            fotos[1]['portrait']=True
            self.assertTrue(revisar(s))
            fotos[1].update(portrait=False,match=False,animals=2)
            self.assertTrue(revisar(s))
