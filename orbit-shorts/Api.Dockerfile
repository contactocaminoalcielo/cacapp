FROM orbit-cine-api:rasgos1
WORKDIR /app/shorts
COPY rules.mjs snapshot.mjs server.mjs app.js index.html style.css ./
USER 1000:1000
CMD ["node","server.mjs"]
