"""Geometría sin color en RAM. Solo para el consumidor de un único proceso."""
from collections import OrderedDict
import zlib


class Geometry:
    def __init__(self, limit):
        self.limit = limit
        self.items = OrderedDict()
        self.used = self.hits = self.misses = 0

    def get(self, key, expected):
        blob = self.items.pop(key, None)
        if blob is not None:
            self.used -= len(blob)
            try:
                raw = zlib.decompress(blob)
                if len(raw) == expected:
                    self.items[key] = blob
                    self.used += len(blob)
                    self.hits += 1
                    return raw
            except zlib.error:
                pass
        self.misses += 1
        return None

    def put(self, key, raw):
        blob = zlib.compress(raw, 1)
        if len(blob) > self.limit:
            return
        self.used -= len(self.items.pop(key, b''))
        while self.used + len(blob) > self.limit:
            self.used -= len(self.items.popitem(last=False)[1])
        self.items[key] = blob
        self.used += len(blob)


# Al reiniciar el motor la memoria se libera. No se persisten mapas ni imágenes.
geometry = Geometry(320 * 1024 * 1024)
