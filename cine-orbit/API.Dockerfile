FROM orbit-backend-orbit-backend:latest
WORKDIR /app
COPY orbit-backend/src/cine-*.js orbit-backend/src/registro-video.js orbit-backend/src/difusion-digital.js orbit-backend/src/supervisor-digital.js ./src/
USER 1000:1000
CMD ["node","src/cine-server.js"]
