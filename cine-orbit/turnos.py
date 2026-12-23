"""Turno exclusivo entre cine, galería y memorial. Ambos motores siguen sin red."""
import fcntl
import json
import os
import re
import time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

BOGOTA = ZoneInfo('America/Bogota')
TURNOS = Path('/turnos')


def permitido(orden, tipo, job, now):
    hora = datetime.fromtimestamp(now / 1000, BOGOTA).hour
    return (hora >= 22 or hora < 6) and (
        orden.get('tipo') == tipo and orden.get('id') == job['id']
        and orden.get('lote') == job['lote'] and orden['at'] <= now < orden['hasta']
        and orden['hasta'] - orden['at'] <= 30000)


def informar(root, tipo, carpetas):
    jobs = []
    for folder in carpetas:
        try:
            data = json.loads((folder / 'entrada.json').read_text('utf8'))
            if not re.fullmatch('[a-f0-9]{64}', data['lote']) or not isinstance(data['fecha'], int):
                raise ValueError('lote')
            jobs.append(dict(id=folder.name, lote=data['lote'], fecha=data['fecha']))
        except FileNotFoundError:
            continue
        except (KeyError, TypeError, ValueError):
            print('Revisar entrada sin lote válido', tipo, folder.name, flush=True)
    avisos = root / '.turnos'
    avisos.mkdir(exist_ok=True)
    tmp = avisos / 'lista.tmp'
    tmp.write_text(json.dumps(dict(at=int(time.time()*1000), jobs=jobs)))
    tmp.replace(avisos / 'lista.json')
    return jobs


def atender(root, tipo, carpetas, procesar):
    jobs = informar(root, tipo, carpetas)
    if not jobs or 6 <= datetime.now(BOGOTA).hour < 22:
        return False
    fd = os.open(TURNOS, os.O_RDONLY | os.O_DIRECTORY)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return False
        try:
            orden = json.loads((TURNOS / 'turno.json').read_text())
            now = int(time.time()*1000)
            job = next((j for j in jobs if permitido(orden, tipo, j, now)), None)
        except (FileNotFoundError, KeyError, ValueError, TypeError, AttributeError):
            return False
        if not job:
            return False
        d = root / job['id']
        if (d / 'retirado').exists() or (d / 'cancelar').exists() or not (d / 'entrada.json').is_file():
            return False
        result = d / 'resultado.json'
        if result.exists() and json.loads(result.read_text()).get('state') not in ('generando','cola'):
            return False
        print('Inicio nocturno', tipo, job['lote'][:12], flush=True)
        procesar(d)
        informar(root, tipo, [p for p in carpetas if p != d])
        return True
    finally:
        os.close(fd)
