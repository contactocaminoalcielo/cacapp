"""Prueba Linux sin montajes reales, red, fotos ni codificadores."""
import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch
import turnos


class Reloj(datetime):
    @classmethod
    def now(cls, tz=None):
        return cls.fromtimestamp(ahora/1000, tz)


ahora = int(datetime(2026, 12, 21, 22, 0, tzinfo=turnos.BOGOTA).timestamp()*1000)


class TestTurnos(unittest.TestCase):
    def test_aislamiento(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(turnos, 'TURNOS', Path(tmp)), \
                patch.object(turnos, 'datetime', Reloj), patch('time.time', return_value=ahora/1000):
            root = Path(tmp)
            job = dict(id='a'*36, lote='b'*64, fecha=123)
            d = root/job['id']
            d.mkdir()
            (d/'entrada.json').write_text(json.dumps(job))
            grant = root/'turno.json'
            orden = dict(**job, tipo='VIDEO', at=ahora, hasta=ahora+30000)
            ejecutar = lambda cb: turnos.atender(root, 'VIDEO', [d], cb)
            self.assertFalse(ejecutar(self.fail))
            for cambio in [dict(id='x'), dict(tipo='SHORT'), dict(lote='c'*64), dict(hasta=ahora)]:
                grant.write_text(json.dumps({**orden, **cambio}))
                self.assertFalse(ejecutar(self.fail))
            grant.write_text(json.dumps(orden))
            (d/'retirado').touch()
            self.assertFalse(ejecutar(self.fail))
            (d/'retirado').unlink()
            def simular(folder):
                self.assertEqual(folder, d)
                self.assertFalse(ejecutar(self.fail))
                (d/'resultado.json').write_text('{"state":"revisar"}')
            self.assertTrue(ejecutar(simular))
            self.assertFalse(ejecutar(self.fail))
            dia = ahora-3600000
            self.assertFalse(turnos.permitido(dict(**job, tipo='VIDEO', at=dia, hasta=dia+30000),'VIDEO', job, dia))


if __name__ == '__main__':
    unittest.main()
