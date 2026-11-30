# VyaparVoice production image: builds the client and server, then runs the API that also serves the app.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci
COPY . .
# The wake word models are not in git. Fetch them from the official openWakeWord package in a throwaway
# Python environment, so the image has them without anyone running the script by hand.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-venv \
  && python3 -m venv /opt/fetch \
  && /opt/fetch/bin/python scripts/fetch_wake_models.py \
  && rm -rf /opt/fetch \
  && apt-get purge -y python3-venv python3 && apt-get autoremove -y \
  && rm -rf /var/lib/apt/lists/*
RUN npx prisma generate --schema server/prisma/schema.prisma && npm run build

FROM node:22-bookworm-slim
WORKDIR /app
# Prisma's query engine needs OpenSSL at runtime; without it the database check fails.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
ENV PORT=3000
COPY --from=build /app /app
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Apply database migrations, then start. The embedding model is downloaded on first use into a volume.
CMD ["sh", "-c", "npx prisma migrate deploy --schema server/prisma/schema.prisma && node server/dist/index.js"]
