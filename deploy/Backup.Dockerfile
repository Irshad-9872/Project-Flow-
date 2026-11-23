# Prefer: docker build --target backup -t projectflow-backup .
FROM projectflow:3.0.0-rc.2
USER root
RUN apk add --no-cache postgresql17-client
COPY deploy/backup.mjs /app/deploy/backup.mjs
ENTRYPOINT ["node","/app/deploy/backup.mjs"]
