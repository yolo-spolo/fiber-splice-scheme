#!/usr/bin/env bash
# Смоук готового образа: проверяется установка, а не сборка.
#
#   ./scripts/smoke-image.sh ghcr.io/yolo-spolo/fiber-splice-scheme@sha256:…
#   SMOKE_PORT=18080 ./scripts/smoke-image.sh fiber-smoke:pr-123
#
# Образ запускается так, как его запустит пользователь: DATABASE_URL, APP_URL и
# том на /data. AUTH_SECRET намеренно не задаётся — entrypoint должен
# сгенерировать его сам и положить в том.
#
# Что проверяется:
#   1. /login отвечает 200 — то же, что опрашивает HEALTHCHECK образа (на
#      чистой базе /login уводит на /setup, поэтому запрос идёт с -L, как fetch
#      в HEALTHCHECK);
#   2. docker inspect показывает healthy;
#   3. процесс приложения не root;
#   4. мастер первого запуска POST /api/auth/setup и вход POST /api/auth/login
#      (неверный пароль отвергается, верный выдаёт сессию);
#   5. файл в томе /data отдаётся приложением через UPLOAD_DIR, а после
#      docker restart на месте и файл, и сгенерированный секрет, и сессия.
#
# Порт по умолчанию 18080: 3100 занят сценариями, 4325 и 5433 — боевым сайтом
# и dev-базой на машине разработчика.
set -euo pipefail

IMAGE="${1:?укажите образ: ./scripts/smoke-image.sh <образ>}"
PORT="${SMOKE_PORT:-18080}"
BASE="http://127.0.0.1:$PORT"
PASSWORD="smoke-password-123"

APP="fiber-smoke-app"
DB="fiber-smoke-db"
VOLUME="fiber-smoke-data"
NETWORK="fiber-smoke-net"
WORK="$(mktemp -d)"
COOKIES="$WORK/cookies.txt"

step() { printf '\n→ %s\n' "$*"; }

fail() {
  printf '\n✗ %s\n' "$*" >&2
  printf '\n— журнал приложения —\n' >&2
  docker logs "$APP" 2>&1 | tail -40 >&2 || true
  exit 1
}

remove_containers() {
  docker rm -f "$APP" "$DB" >/dev/null 2>&1 || true
  docker network rm "$NETWORK" >/dev/null 2>&1 || true
  docker volume rm "$VOLUME" >/dev/null 2>&1 || true
}

cleanup() {
  remove_containers
  rm -rf "$WORK"
}
trap cleanup EXIT

# Прошлый упавший прогон мог оставить контейнеры: убираем их до старта.
# Каталог $WORK здесь не трогаем — он создан выше и нужен дальше.
remove_containers

# wait_for <секунд> <функция>: команда без аргументов, иначе она посчиталась бы
# один раз до цикла.
wait_for() {
  local seconds=$1
  shift
  local waited=0
  until "$@" >/dev/null 2>&1; do
    if [ "$waited" -ge "$seconds" ]; then return 1; fi
    sleep 2
    waited=$((waited + 2))
  done
}

# Повтор HTTP-запроса: curl на нагруженной машине изредка падает, не дойдя до
# ответа, и тогда провалился бы весь смоук. Повторяем только когда ответа не
# было вовсе (код возврата curl), а не когда сервер ответил ошибкой.
fetch() { # fetch <файл-заголовков|-> <аргументы curl…>
  local attempt
  for attempt in 1 2 3; do
    if curl -s --max-time 20 "$@"; then return 0; fi
    echo "  curl не ответил, попытка $attempt из 3" >&2
    sleep 2
  done
  return 1
}

db_ready() { docker exec "$DB" pg_isready -U fiber -d fiber; }

# -L: на чистой базе /login уводит на /setup, и настоящий код — у /setup.
login_ok() {
  [ "$(curl -sL -o /dev/null -w '%{http_code}' "$BASE/login")" = 200 ]
}

health_ok() {
  [ "$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$APP")" = healthy ]
}

# Файл из тома, отданный приложением: «код тип».
file_response() {
  curl -s -o /dev/null -w '%{http_code} %{content_type}' -b "$COOKIES" \
    "$BASE/api/files/smoke/pixel.jpg"
}

# --- база -------------------------------------------------------------------

step "PostgreSQL"
docker network create "$NETWORK" >/dev/null
docker run -d --name "$DB" --network "$NETWORK" \
  -e POSTGRES_USER=fiber -e POSTGRES_PASSWORD=fiber -e POSTGRES_DB=fiber \
  postgres:16-alpine >/dev/null
wait_for 60 db_ready || fail "база не ответила за 60 с"
echo "  готова"

# --- приложение -------------------------------------------------------------

step "Запуск образа $IMAGE"
echo "  DATABASE_URL, APP_URL, том $VOLUME на /data — больше ничего"
docker run -d --name "$APP" --network "$NETWORK" \
  -p "127.0.0.1:$PORT:3000" \
  -e "DATABASE_URL=postgresql://fiber:fiber@$DB:5432/fiber?schema=public" \
  -e "APP_URL=$BASE" \
  -v "$VOLUME:/data" \
  "$IMAGE" >/dev/null

step "Ожидание /login"
wait_for 180 login_ok || fail "/login не ответил 200"
echo "  /login (с переходом на мастер): 200"

step "HEALTHCHECK"
wait_for 180 health_ok || fail "docker inspect не показал healthy"
echo "  docker inspect: healthy"

# Схему ставит entrypoint миграциями, а не db push. Пустая база в этом смоуке —
# чистый прогон `prisma migrate deploy`: если миграции в образ не попали или
# сломаны, здесь будет пусто.
step "Миграции применены"
migrations=$(docker exec "$APP" node -e '
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();
prisma.$queryRaw`SELECT count(*)::int AS n FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`
  .then(([row]) => { console.log(row.n); return prisma.$disconnect(); })
  .catch((error) => { console.error(error.message); process.exit(1); });
')
echo "  применённых миграций: $migrations"
[ "${migrations:-0}" -ge 1 ] || fail "в базе нет применённых миграций"

step "Процесс не root"
configured_user=$(docker inspect --format '{{.Config.User}}' "$APP")
# /proc/1 — сам node server.js: entrypoint заканчивается на exec.
pid1_uid=$(docker exec "$APP" sh -c 'grep ^Uid /proc/1/status' | awk '{print $2}')
echo "  Config.User: ${configured_user:-<пусто>}, uid процесса: $pid1_uid"
if [ "$pid1_uid" = "0" ]; then fail "процесс приложения работает от root"; fi

step "Сгенерированный секрет"
docker exec "$APP" test -s /data/secret || fail "нет /data/secret"
secret_before=$(docker exec "$APP" sha256sum /data/secret | cut -d' ' -f1)
echo "  /data/secret: ${secret_before:0:16}…"

# --- мастер первого запуска и вход ------------------------------------------

# Статус последнего POST: код ответа и заголовок Location.
location_of() { grep -i '^location:' "$1" | tr -d '\r' | cut -d' ' -f2-; }

step "Мастер первого запуска: POST /api/auth/setup"
fetch -o /dev/null -D "$WORK/setup.txt" -w '%{http_code}' -c "$COOKIES" \
  -X POST "$BASE/api/auth/setup" \
  --data-urlencode "password=$PASSWORD" --data-urlencode "repeat=$PASSWORD" \
  > "$WORK/setup.code" || fail "мастер не ответил"
setup_code=$(cat "$WORK/setup.code")
echo "  статус $setup_code → $(location_of "$WORK/setup.txt")"
[ "$setup_code" = 303 ] || fail "мастер вернул $setup_code вместо 303"
grep -qi '^set-cookie: fiber_session=' "$WORK/setup.txt" || fail "мастер не выдал сессию"

step "Главная с сессией мастера"
status=$(curl -s -o /dev/null -w '%{http_code}' -b "$COOKIES" "$BASE/")
echo "  / : $status"
[ "$status" = 200 ] || fail "главная ответила $status вместо 200"

step "Вход: POST /api/auth/login"
fetch -o /dev/null -D "$WORK/bad.txt" -X POST "$BASE/api/auth/login" \
  --data-urlencode "password=not-the-password" || fail "вход не ответил"
echo "  неверный пароль → $(location_of "$WORK/bad.txt")"
location_of "$WORK/bad.txt" | grep -q '^/login?error=bad' || fail "неверный пароль не отвергнут"

fetch -o /dev/null -D "$WORK/login.txt" -w '%{http_code}' -c "$COOKIES" \
  -X POST "$BASE/api/auth/login" --data-urlencode "password=$PASSWORD" \
  > "$WORK/login.code" || fail "вход не ответил"
login_code=$(cat "$WORK/login.code")
echo "  верный пароль: $login_code → $(location_of "$WORK/login.txt")"
[ "$login_code" = 303 ] || fail "вход вернул $login_code вместо 303"
status=$(curl -s -o /dev/null -w '%{http_code}' -b "$COOKIES" "$BASE/")
[ "$status" = 200 ] || fail "после входа главная ответила $status"

# --- том --------------------------------------------------------------------

# Загрузка фото идёт серверным экшеном из браузера, поэтому файл кладём в
# UPLOAD_DIR (/data/uploads) от того же пользователя node, что и приложение, а
# читаем его приложением через /api/files — тем же кодом, что отдаёт фото муфт.
# Так проверяется, что том смонтирован туда, куда пишет приложение.
step "Файл в томе /data"
docker exec -u node "$APP" node -e '
const { mkdir } = require("node:fs/promises");
const sharp = require("/app/node_modules/sharp");
mkdir("/data/uploads/smoke", { recursive: true })
  .then(() => sharp({ create: { width: 320, height: 240, channels: 3, background: "#2b3a4a" } })
    .jpeg()
    .toFile("/data/uploads/smoke/pixel.jpg"))
  .then(() => console.log("  файл создан"))
  .catch((error) => { console.error(error); process.exit(1); });
' || fail "не удалось создать файл в томе"
response=$(file_response)
echo "  /api/files/smoke/pixel.jpg: $response"
[ "$response" = "200 image/jpeg" ] || fail "приложение не отдало файл из тома"

# --- перезапуск -------------------------------------------------------------

step "docker restart"
docker restart "$APP" >/dev/null
wait_for 180 login_ok || fail "после перезапуска /login не ответил 200"

secret_after=$(docker exec "$APP" sha256sum /data/secret | cut -d' ' -f1)
[ "$secret_before" = "$secret_after" ] || fail "AUTH_SECRET сменился после перезапуска"
echo "  секрет: тот же"

response=$(file_response)
echo "  файл: $response"
[ "$response" = "200 image/jpeg" ] || fail "файл не пережил перезапуск"

status=$(curl -s -o /dev/null -w '%{http_code}' -b "$COOKIES" "$BASE/")
echo "  сессия, выданная до перезапуска: $status"
[ "$status" = 200 ] || fail "сессия не пережила перезапуск"

printf '\n✓ Смоук пройден: %s\n' "$IMAGE"
