#!/usr/bin/env python3
"""Conecta por tuberías privadas los dos procesos. Las credenciales se quedan en su contenedor."""
from pathlib import Path
import argparse
import os
import subprocess
import sys

parser = argparse.ArgumentParser()
parser.add_argument('modo', choices=['simular', 'inicializar', 'ejecutar', 'prueba', 'recuperar'])
parser.add_argument('trabajo', nargs='?', default='')
args = parser.parse_args()
if (args.modo == 'recuperar') != bool(args.trabajo):
    parser.error('Solo recuperar requiere el identificador del trabajo')
base = Path(__file__).resolve().parent

def command(container, source, *args):
    return ['docker', 'exec', '-i', container, 'node', '--input-type=module',
            '-e', (base / source).read_text(encoding='utf-8'), '--', *args]

if args.modo in ('inicializar', 'prueba'):
    sys.exit(subprocess.call(command('supabase-storage', 'almacen.mjs', args.modo), stdin=subprocess.DEVNULL))

read_fd, write_fd = os.pipe()
with subprocess.Popen(command('supabase-storage', 'almacen.mjs', args.modo),
                      stdin=read_fd, stdout=subprocess.PIPE) as storage:
    os.close(read_fd)
    try:
        with subprocess.Popen(command('orbit-backend', 'retencion.mjs', args.modo, args.trabajo),
                              stdin=storage.stdout, stdout=write_fd) as worker:
            os.close(write_fd)
            storage.stdout.close()
            code = worker.wait()
    finally:
        storage.wait(timeout=60)
    sys.exit(code or storage.returncode)
