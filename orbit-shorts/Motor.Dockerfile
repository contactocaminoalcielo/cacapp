FROM orbit-cine-render:rapido1
WORKDIR /app/galeria
COPY galeria.py frases_galeria.py cola.py Playfair.ttf Nunito.ttf logo.png galeria.flac sala.mp4 ./
USER 1000:1000
CMD ["python","cola.py"]
