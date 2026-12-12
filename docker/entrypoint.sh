#!/bin/sh
# Старт контейнера приложения.
#
# 1. AUTH_SECRET: если переменная не задана снаружи, секрет генерируется один
#    раз и лежит в томе /data/secret. Пересоздание контейнера секрет не меняет,
#    поэтому устройства не разлогиниваются.
# 2. Ждём базу (до ~60 с) и применяем миграции (scripts/db-migrate.mjs): чистая
#    база получает все миграции, установка без истории — baseline и деплой.
#    PRISMA_DB_PUSH=0 в прежних установках отключал db push; теперь значит
#    «не трогать схему» и поддерживается как синоним PRISMA_MIGRATE=0.
# 3. exec node server.js — SIGTERM от `docker stop` доходит до приложения.
set -eu

DATA_DIR="${DATA_DIR:-/data}"
SECRET_FILE="$DATA_DIR/secret"
WAIT_SECONDS="${DB_WAIT_SECONDS:-60}"

if [ -z "${AUTH_SECRET:-}" ]; then
  if [ ! -s "$SECRET_FILE" ]; then
    mkdir -p "$DATA_DIR"
    # openssl есть в образе (он же нужен движкам Prisma).
    openssl rand -hex 32 > "$SECRET_FILE"
    chmod 600 "$SECRET_FILE"
    echo "entrypoint: AUTH_SECRET не задан — сгенерирован $SECRET_FILE"
  fi
  AUTH_SECRET="$(cat "$SECRET_FILE")"
  export AUTH_SECRET
  echo "entrypoint: AUTH_SECRET взят из $SECRET_FILE"
else
  echo "entrypoint: AUTH_SECRET задан переменной окружения"
fi

mkdir -p "${UPLOAD_DIR:-$DATA_DIR/uploads}"

if [ -z "${DATABASE_URL:-}" ]; then
  echo "entrypoint: DATABASE_URL не задан" >&2
  exit 1
fi

# Ждём базу: migrate deploy на неготовой базе падает вместо ожидания.
waited=0
until node -e '
const url = new URL(process.env.DATABASE_URL);
const net = require("node:net");
const socket = net.connect(
  { host: url.hostname, port: Number(url.port || 5432) },
  () => { socket.end(); process.exit(0); },
);
socket.setTimeout(2000);
socket.on("timeout", () => { socket.destroy(); process.exit(1); });
socket.on("error", () => process.exit(1));
'; do
  if [ "$waited" -ge "$WAIT_SECONDS" ]; then
    echo "entrypoint: база не ответила за ${WAIT_SECONDS}с" >&2
    exit 1
  fi
  sleep 2
  waited=$((waited + 2))
done
echo "entrypoint: база доступна (${waited}с)"

MIGRATE="${PRISMA_MIGRATE:-${PRISMA_DB_PUSH:-1}}"
if [ "$MIGRATE" != "0" ]; then
  echo "entrypoint: prisma migrate deploy"
  node scripts/db-migrate.mjs
else
  echo "entrypoint: миграции пропущены (PRISMA_MIGRATE=0)"
fi

exec node server.js
