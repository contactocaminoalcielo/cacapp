FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libegl1 libgl1-mesa-dri libegl-mesa0 fonts-symbola ca-certificates && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir --only-binary=:all: numpy==2.2.6 Pillow==12.2.0 opencv-python-headless==4.12.0.88 moderngl==5.12.0 glcontext==3.0.0 onnxruntime==1.23.2
ENV CAMINO_RUNTIME=/model LP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOME=/tmp LIBGL_ALWAYS_SOFTWARE=1
WORKDIR /app/estudio_video
COPY orbit-backend/memorial/public/ /app/orbit-backend/memorial/public/
COPY estudio_video/ ./
COPY cine-orbit/render.py cine-orbit/turnos.py ./
USER 1000:1000
CMD ["python","render.py"]
