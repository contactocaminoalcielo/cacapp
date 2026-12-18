FROM orbit-cine-api:rasgos1 AS api
USER root
RUN mkdir /pg-deps && cp -R /app/node_modules/pg* /app/node_modules/postgres-* /app/node_modules/split2 /app/node_modules/xtend /pg-deps/
FROM orbit-cine-render:rapido1
USER root
COPY --from=api /usr/local/bin/node /usr/local/bin/node
COPY --from=api /pg-deps /app/node_modules
COPY --from=api /app/package.json /app/package.json
WORKDIR /app
COPY src/ /app/src/
COPY memorial/datos.mjs /app/memorial/datos.mjs
COPY calidad/ /app/calidad/
COPY orbit-shorts/rules.mjs /app/calidad/rules.mjs
USER 1000:1000
CMD ["node","calidad/agente.mjs"]
