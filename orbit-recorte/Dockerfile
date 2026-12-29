# Recorte de la foto de la cédula (quita el fondo y deja la carita).
# Mismo patrón que orbit-whisper: imagen pequeña y el modelo en un volumen.
FROM python:3.11-slim

# U2NET_HOME: donde rembg guarda el modelo. Va al volumen para que un rebuild
# no vuelva a bajar ~170 MB.
# OMP_NUM_THREADS=2: el servidor comparte núcleos con Postgres; una foto tarda
# segundos y nadie gana nada con que use todos.
ENV U2NET_HOME=/models \
    PYTHONUNBUFFERED=1 \
    OMP_NUM_THREADS=2

WORKDIR /app

# Versión fija: un cambio de rembg puede cambiar el borde del recorte, y eso
# sale impreso.
RUN pip install --no-cache-dir "rembg[cpu]==2.0.88" "pillow-heif==1.9.0"

COPY server.py carita.py ./

EXPOSE 8789
CMD ["python", "server.py"]
