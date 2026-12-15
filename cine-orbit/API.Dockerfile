FROM orbit-backend-orbit-backend:latest
WORKDIR /app
COPY orbit-backend/src/cine-*.js orbit-backend/src/registro-video.js ./src/
USER 1000:1000
CMD ["node","src/cine-server.js"]
