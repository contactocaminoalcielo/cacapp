import unittest
from geometria import Geometry


class CacheTest(unittest.TestCase):
    def test_integridad_y_desalojo(self):
        from zlib import compress
        plane = bytes(range(255))
        n = len(compress(plane, 1))
        store = Geometry(2*n)
        for key in ['a','b']:
            store.put(key, plane)
        self.assertEqual(store.get('a', len(plane)), plane)
        store.put('c', plane)
        self.assertIsNone(store.get('b', len(plane)))
        self.assertEqual(store.get('a', len(plane)), plane)
        store.put('c', plane)
        self.assertEqual(store.used, 2*n)
        self.assertIsNone(store.get('c', 77))
        self.assertEqual(store.used, n)

    def test_mapa_invalido(self):
        store = Geometry(80)
        store.put(1, bytes(range(255)))
        self.assertEqual(store.used,0)
        store.put(1, b'depth')
        store.items[1]=bytes(store.used)
        self.assertIsNone(store.get(1,5))
        self.assertEqual(store.used,0)
