import itertools,sys,unittest,tempfile
from pathlib import Path
from unittest.mock import patch
from PIL import Image
from montaje_youtube import seleccion_youtube,sello_montaje,evaluar_foto,problema_imagen,toma_retrato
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
        with patch('vision_local.inspect',side_effect=fotos),patch('montaje_youtube.problema_imagen',return_value=None):
            profile(Path('.'),p)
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

    def test_separar_fotos_sin_aportar_rasgos(self):
        datos=lecturas(False,False,True,False,False)
        datos[0].update(match=False,animals=2,rgb=[200,200,200])
        p=dict(photos=[{}]*5,warnings=[],species='perro',automatic=True,seleccionarYoutube=True,team=[])
        with patch('vision_local.inspect',side_effect=datos),patch('montaje_youtube.problema_imagen',return_value=None):
            profile(Path('.'),p)
        self.assertEqual(p['albumSeguro'],[[2],[4],[5],[4],[2]])
        for i in (0,2):
            self.assertNotIn('rgb',p['direction']['evidence'][i])
            self.assertNotIn('box',p['direction']['evidence'][i])
        self.assertEqual(p['direction']['matches'],3)

    def test_un_retrato_solo_en_short_autorizado(self):
        for pos in range(3):
            fotos=lecturas(*(i!=pos for i in range(3)))
            self.assertIsNone(seleccion_youtube('SHORT',fotos))
            self.assertIsNone(seleccion_youtube('SHORT',fotos,retrato_unico='true'))
            self.assertEqual(seleccion_youtube('SHORT',fotos,retrato_unico=True),[[pos+1]]*3)
        self.assertIsNone(seleccion_youtube('VIDEO',lecturas(False,False,True,True,True),retrato_unico=True))
        self.assertIsNone(seleccion_youtube('SHORT',lecturas(True,True,True),retrato_unico=True))
        camara=[toma_retrato(i/24-6) for i in range(576)]
        self.assertEqual({i for i,t in camara},{0,1,2})
        self.assertTrue(all(-6<=t<18 for _,t in camara))
        self.assertTrue(all(b[1]>a[1] for a,b in zip(camara,camara[1:])))

    def test_controles_compartidos_y_minimos(self):
        with tempfile.TemporaryDirectory() as tmp:
            foto=Path(tmp)/'foto.png'
            Image.new('RGB',(660,660),'gray').save(foto)
            self.assertIn('nitidez',problema_imagen(foto))
            regs=lecturas(False,False,False)
            regs[0]=evaluar_foto(foto,16,regs[0],'SHORT')
            self.assertEqual(seleccion_youtube('SHORT',regs),[[2],[3],[2,3]])
            regs[2]=evaluar_foto(foto,16,dict(regs[2],portrait=True),'SHORT')
            self.assertIsNone(seleccion_youtube('SHORT',regs))
            Image.effect_noise((520,520),64).convert('RGB').save(foto)
            self.assertIsNone(problema_imagen(foto))
            self.assertIn('Resolución',problema_imagen(foto,600))

    def test_calidad_detecta_si_el_montaje_omite_la_foto_equivocada(self):
        with tempfile.TemporaryDirectory() as tmp:
            fotos=[Path(tmp)/f'{i}.png' for i in range(3)]
            for f in fotos:Image.effect_noise((610,610),60).convert('RGB').save(f)
            Image.new('RGB',(610,610),'white').save(fotos[1])
            def evaluar(plan):
                datos=dict(kind='SHORT',species='perro',file='video',photos=[str(f) for f in fotos],
                           montaje=sello_montaje('SHORT',plan,['x','y','z'],'mp4'),hashes=['x','y','z'],digest='mp4')
                with patch('control.media',return_value=None),patch('control.inspect',side_effect=lecturas(False,False,False)):
                    return control.check(datos)
            self.assertIsNone(evaluar([[1],[3],[1,3]]))
            self.assertTrue(evaluar([[1],[2],[1,2]]))
            Image.new('RGB',(610,610),'gray').save(fotos[0])
            self.assertTrue(evaluar([[1],[3],[1,3]]))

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
            uno=sello_montaje('SHORT',[[3],[3],[3]],hashes,'mp4')
            self.assertTrue(revisar(uno,lecturas(True,True,False)))
            self.assertIsNone(revisar(uno,lecturas(True,True,False),retratoUnico=True))
            self.assertTrue(revisar(uno,lecturas(True,False,True),retratoUnico=True))
            self.assertTrue(revisar(uno,lecturas(True,True,True),retratoUnico=True))
            self.assertTrue(revisar(s,digest='otro'))
            self.assertTrue(revisar(s,hashes=hashes[::-1]))
            self.assertTrue(revisar(s,kind='MEMORIAL'))
            self.assertTrue(revisar(dict(s,plan=[[1],[3],[1,3]])))
            fotos[1]['portrait']=True
            self.assertTrue(revisar(s))
            fotos[1].update(portrait=False,match=False,animals=2)
            self.assertTrue(revisar(s))
