import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from rescate import accion, plan, equipo, RETRATO, SERIE

class Rescate(unittest.TestCase):
    def test_correccion_acotada(self):
        fallo = ValueError('No se ve la mascota en el plano 3. Revisar el modelo y las fotos.')
        self.assertEqual(accion(fallo, 'VIDEO', []), RETRATO)
        self.assertIsNone(accion(fallo, 'SHORT', []))
        self.assertIsNone(accion(fallo, 'VIDEO', [RETRATO]))
        self.assertEqual(accion(BrokenPipeError(), 'VIDEO', [RETRATO]), SERIE)
        self.assertIsNone(accion(BrokenPipeError(), 'VIDEO', [RETRATO,SERIE]))
        self.assertIn('privado', equipo([RETRATO])[0]['decision'])

    def test_seguridad(self):
        with TemporaryDirectory() as d:
            p = Path(d)
            for e in [MemoryError(),ValueError('Cambió un original.'),ValueError('Sin personaje 3D ni retrato despejado.'),
                      OSError('Espacio insuficiente.'),ValueError('retirado')]:
                self.assertIsNone(plan(p,'VIDEO',e,[]))
            self.assertEqual(plan(p,'SHORT',ValueError('codificador'),[]),[SERIE])
            (p/'cancelar').touch()
            self.assertIsNone(plan(p,'SHORT',ValueError('codificador'),[]))

if __name__=='__main__':unittest.main()
