"""Diagnóstico local. Cada corrección vuelve a pedir turno al coordinador nocturno.
El estado se guarda en resultado.json, sin duplicar fotos ni crear otra cola.
"""
from pathlib import Path
import json

RETRATO = 'retrato'
SERIE = 'codificador'
ACCIONES = {
    RETRATO: 'No se pudo verificar el personaje 3D. Preparar un álbum fotográfico privado.',
    SERIE: 'Falló la compresión. Rehacer el montaje con un hilo sin cambiar la calidad.',
}

def anterior(folder):
    ruta = Path(folder)/'resultado.json'
    if not ruta.exists():
        return {}
    return json.loads(ruta.read_text('utf8'))

def accion(exc, tipo, usadas):
    if not isinstance(exc, (ValueError, BrokenPipeError, BlockingIOError)):
        return None
    motivo = str(exc)
    if tipo == 'VIDEO' and motivo.startswith(('No se ve la mascota en el plano ',
            'Falta el personaje en el video exportado', 'Falta el personaje del pedido.',
            'Sin personaje 3D fiable.')):
        codigo = RETRATO
    elif isinstance(exc, (BrokenPipeError, BlockingIOError)) or motivo in (
            'Error al comprimir la película.', 'Archivo incompleto o audio desincronizado.',
            'codificador', 'formato'):
        codigo = SERIE
    else:
        return None
    return codigo if codigo not in usadas else None

def plan(folder, tipo, exc, usadas):
    if any((folder/f).exists() for f in ('retirado','cancelar')):
        return None
    codigo = accion(exc, tipo, usadas)
    if codigo:
        return [*usadas, codigo]
    return None

def equipo(usadas):
    return [dict(role='Recuperación',decision=ACCIONES[c]) for c in usadas if c in ACCIONES]
