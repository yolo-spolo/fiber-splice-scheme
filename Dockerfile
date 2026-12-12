# Тонкий рабочий образ: приложение собирается в standalone-режиме Next и
# запускается из .next/standalone без devDependencies. prisma CLI остаётся в
# рантайме, потому что старт применяет миграции (`prisma migrate deploy`).
#
# NEXT_OUTPUT=standalone передаётся только здесь: боевая выкладка
# (scripts/deploy.mjs) собирает обычный .next и обменивает каталоги.

FROM node:22-alpine AS deps
WORKDIR /app
# libc6-compat и openssl нужны движкам Prisma и sharp.
RUN apk add --no-cache libc6-compat openssl
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
RUN apk add --no-cache libc6-compat openssl
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Секреты в сборку не попадают: AUTH_SECRET читается в рантайме.
RUN npx prisma generate && NEXT_OUTPUT=standalone npm run build
# Чистим до COPY: удаление в более позднем слое оставляет файлы в образе.
#   • sharp под alpine — только musl-сборки, glibc-сборка тянет 16 МБ libvips;
#   • миграциям нужен только schema-engine, query-engine CLI не нужен.
#     Query-engine самого приложения лежит в .prisma/client и остаётся.
RUN rm -rf .next/standalone/node_modules/@img/sharp-linux-x64 \
      .next/standalone/node_modules/@img/sharp-libvips-linux-x64 \
  && rm -f node_modules/@prisma/engines/libquery_engine-* node_modules/prisma/libquery_engine-*

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    UPLOAD_DIR=/data/uploads
# openssl нужен движкам Prisma.
RUN apk add --no-cache openssl && mkdir -p /data/uploads

# Приложение: standalone уже содержит прослеженные node_modules — сервер Next,
# React, сгенерированный клиент Prisma и sharp с @img. Копируем только его,
# иначе те же файлы лежат в образе дважды.
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public

# Prisma CLI нужен для `migrate deploy`: копируем сам CLI и только те пакеты, от
# которых он зависит. Трассировка Next их в standalone не кладёт.
COPY --from=builder --chown=node:node /app/node_modules/prisma ./node_modules/prisma
COPY --from=builder --chown=node:node /app/node_modules/@prisma/engines ./node_modules/@prisma/engines
COPY --from=builder --chown=node:node /app/node_modules/@prisma/engines-version ./node_modules/@prisma/engines-version
COPY --from=builder --chown=node:node /app/node_modules/@prisma/debug ./node_modules/@prisma/debug
COPY --from=builder --chown=node:node /app/node_modules/@prisma/fetch-engine ./node_modules/@prisma/fetch-engine
COPY --from=builder --chown=node:node /app/node_modules/@prisma/get-platform ./node_modules/@prisma/get-platform
# prisma/ несёт и схему, и prisma/migrations: без каталога миграций старт
# контейнера не сможет обновить схему.
COPY --from=builder --chown=node:node /app/prisma ./prisma

# Сброс пароля и применение миграций работают и в контейнере.
COPY --from=builder --chown=node:node /app/scripts/reset-password.mjs /app/scripts/db-migrate.mjs ./scripts/

COPY --chown=node:node docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 755 /usr/local/bin/entrypoint.sh && chown node:node /data /data/uploads

# Запуск не от root: /data/uploads принадлежит node уже в образе, чтобы том
# получил правильного владельца при первом создании.
USER node

EXPOSE 3000
# VOLUME здесь не объявляем: тома задаёт compose, а анонимный том из образа
# прятал бы содержимое /data и мешал переносу.

# /login отдаёт 200, когда AUTH_SECRET задан (иначе middleware отвечает 503).
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/login').then(r=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
