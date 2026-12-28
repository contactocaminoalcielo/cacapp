FROM orbit-cine-render:rapido1
WORKDIR /app/galeria
COPY --from=orbit-cine-render:rapido1 /app/estudio_video/turnos.py /app/estudio_video/rescate.py /app/estudio_video/montaje_youtube.py ./
COPY galeria.py frases_galeria.py cola.py Playfair.ttf Nunito.ttf logo.png galeria.flac sala.mp4 ./
USER 1000:1000
CMD ["python","cola.py"]
