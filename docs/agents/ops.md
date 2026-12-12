# Эксплуатация: compose-установка и оповещения

Боевой сайт с 2026-12-12 — compose-установка из готового образа в `/root/fiber`
на **http://fiber.quota.ovh:4325**. Контейнеры: `fiber-splice-scheme-app-1`
(приложение), `fiber-splice-scheme-db-1` (PostgreSQL), `fiber-splice-scheme-init-1`
(разово создаёт пароль базы и выходит).

## Остановить, запустить, посмотреть

```bash
cd /root/fiber
docker compose ps                 # app и db должны быть healthy
docker compose stop               # остановить, данные в томах остаются
docker compose up -d              # поднять обратно
docker compose logs -f app        # логи приложения
docker compose logs -f db         # логи базы
```

База и фото живут в томах `fiber-splice-scheme_pgdata` и
`fiber-splice-scheme_appdata`; `docker compose down` их не трогает, а
`docker compose down -v` — стирает. Пароль базы — том `fiber-splice-scheme_dbsecret`,
`AUTH_SECRET` — `/data/secret` в `appdata`.

База наружу публикуется только на `127.0.0.1:5433` машинным
`docker-compose.override.yml` (не в git): с этого порта работает `DATABASE_URL`
в `.env`, им пользуются `e2e:seed`, `e2e:clean`, `prisma` и прочие скрипты
хоста. Файл лежит только на этой машине: при пересоздании каталога с нуля его
надо сделать заново, иначе `DATABASE_URL` перестанет отвечать.

## Откат на прежнюю установку (systemd)

Старый юнит `fiber` и контейнер `fiber-db` остановлены и **не удалены** — это
путь отката, данные в них на момент переезда. Порядок:

```bash
cd /root/fiber
docker compose down                       # освободить 4325 и 5433
cp /root/backup-migration/env.pre-fix .env # прежний .env (DATABASE_URL → 5433)
docker start fiber-db                     # старая база
systemctl enable --now fiber              # старое приложение на 4325
curl -s -o /dev/null -w '%{http_code}\n' http://fiber.quota.ovh:4325/login   # 200
```

Обратно на compose: `systemctl stop fiber && systemctl disable fiber`,
`docker stop fiber-db`, `cp /root/backup-migration/env.compose .env`,
`docker compose up -d`. Порядок важен: сначала остановить одно, потом поднимать
другое — порты 4325 и 5433 у них общие.

## Резервные копии

Таймер `fiber-backup.timer` в 03:40 запускает `fiber-backup.service`
(`scripts/backup.mjs --no-build`). Контейнер базы скрипт определяет сам:
запущенный сервис `db` из `docker compose ps`, иначе
`fiber-splice-scheme-db-1`, и только если нет и его — падает с объяснением.
Поэтому `npm run backup` руками запускается без переменных. Юнит задаёт только
`UPLOAD_DIR=/var/lib/docker/volumes/fiber-splice-scheme_appdata/_data/uploads`
и по-прежнему может переопределить `BACKUP_DB_CONTAINER`. Наборы — в
`/root/backups/fiber`, каждый прогон проверяется восстановлением.

Дамп проверяется до архивации: он непустой, целый (есть заголовок и отметка о
завершении `pg_dump`) и содержит таблицы приложения. При любом сбое файлы этой
метки удаляются — неполного набора не остаётся.

```bash
systemctl start fiber-backup.service && tail -n 20 /var/log/fiber-backup.log
```

## Переход боевой установки на миграции

С версии, где в образе есть `prisma/migrations/`, схема применяется
`prisma migrate deploy`, а не `db push`. Существующая база таблицы уже имеет, но
истории миграций в ней нет; контейнер сам пометит базовую миграцию `0_init`
применённой (`scripts/db-migrate.mjs`) и дальше будет применять только новые.
Отдельного шага вручную **не нужно** — но переход всё равно делается осознанно,
и порядок ниже выполняется владельцем в отдельном окне.

### Точка отката

Откат — это прежний образ и бэкап, снятый непосредственно перед переходом:

| Что | Где |
|---|---|
| Дамп базы | `/root/backups/fiber/db-<дата>.sql.gz` (таймер 03:40) или свежий `npm run backup` |
| Фото и `AUTH_SECRET` | тот же набор `scripts/backup.mjs` архивирует том `appdata` |
| Прежний образ | `IMAGE_TAG=0.8.0` (или другой прежний тег) в `.env` |

Таблицу `_prisma_migrations` создаёт сам Prisma — это единственное изменение
схемы при переходе. Старому образу (`db push`) она не мешает: `db push`
добавляет недостающее и не трогает лишние таблицы. Поэтому откат на 0.8.0
работает и после того, как база побывала под `migrate deploy`.

### Порядок

```bash
cd /root/fiber

# 1. Бэкап: дамп + том appdata. Без него дальше не идти.
npm run backup
ls -lt /root/backups/fiber | head -5

# 2. Записать прежний тег: это откат.
grep '^IMAGE_TAG=' .env || echo 'IMAGE_TAG=0.8.0' >> .env
cp .env /root/backup-migration/env.pre-migrations

# 3. Подтянуть образ с миграциями и пересоздать приложение.
IMAGE_TAG=<новая версия> docker compose pull
IMAGE_TAG=<новая версия> docker compose up -d

# 4. Убедиться, что миграции применились, а не упали.
docker compose logs app | grep -E 'db-migrate|migrate|entrypoint'
docker compose exec -T db sh -c \
  'PGPASSWORD=$(cat /secret/password) psql -U fiber -d fiber' \
  -c 'select migration_name, finished_at is not null as done from _prisma_migrations;'

# 5. Сайт отвечает, счётчики на месте.
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4325/login   # 200
docker compose exec -T db sh -c \
  'PGPASSWORD=$(cat /secret/password) psql -U fiber -d fiber' -c "
  select (select count(*) from \"Project\") as projects,
         (select count(*) from \"Closure\") as closures,
         (select count(*) from \"Cable\")   as cables,
         (select count(*) from \"Fiber\")   as fibers,
         (select count(*) from \"Splice\")  as splices,
         (select count(*) from \"Photo\")   as photos;"
```

Ожидаемо: в логе `db-migrate: схема уже есть, истории миграций нет — помечаю
0_init применённой` (один раз), в `_prisma_migrations` строка `0_init` с
`done = t`, `/login` → 200, счётчики 6 / 23 / 55 / 464 / 125 / 28.

### Откат

```bash
cd /root/fiber
IMAGE_TAG=0.8.0 docker compose up -d            # прежний образ на прежнюю базу
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4325/login   # 200
```

Если базу успела испортить неудачная миграция (данные пропали, схема не та),
восстанавливается дамп из шага 1 — так же, как в README «Бэкап и
восстановление»: `docker compose stop app`, `psql < dump.sql`, `up -d`.

### Чего при переходе не делать

- **`prisma migrate dev`** — он сбрасывает базу, если история разошлась, и
  спрашивает подтверждение в терминале. На боевой базе ему места нет.
- **`prisma migrate reset`** — стирает базу целиком.
- **`PRISMA_MIGRATE=0` надолго** — приложение поднимется, но схема останется
  прежней, и новый код упадёт на несуществующем столбце. Эта переменная — для
  разовой диагностики, не для постоянной работы.

## Прежняя установка без Docker

`deploy/fiber.service` — образец установки по README
(`/opt/fiber-splice-scheme`, порт 3000, пользователь `fiber`). На этой машине он
жил в `/root/fiber` под root на 4325; сейчас юнит остановлен и выключен и служит
откатом (см. выше). Правила ниже относятся к нему.

## Лимит перезапусков

2026-12-03 в боевом каталоге запустили `next dev`: он затёр `.next` артефактами
разработки, `next start` падал на каждом старте, и служба перезапустилась 2300
раз за четыре часа. В `Restart=always` нет предела — это и был молчаливый цикл.

```ini
[Unit]
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
Restart=always
RestartSec=5
OnFailure=fiber-alert.service
```

Пять падений за пять минут — и служба останавливается в `failed`, а не висит в
`activating (auto-restart)`. Видно сразу:

```bash
systemctl status fiber            # Active: failed
systemctl reset-failed fiber      # снять счётчик перед новой попыткой
```

`OnFailure` срабатывает один раз, на окончательный отказ, поэтому оповещение не
превращается в поток.

## Оповещение

О падении сайта на этой машине сообщает **таймер** `fiber-watch.timer`:
каждые пять минут он запускает `fiber-watch.service` → `scripts/watch.mjs`,
а тот проверяет `docker compose ps -a` (сервисы `app` и `db` должны быть
`running`/`healthy`) и `GET http://127.0.0.1:4325/login` (2xx/3xx — на случай,
если healthcheck врёт).

- Провал проверки → `scripts/alert.mjs` открывает задачу GitHub с меткой
  `fiber-down` (или дописывает комментарий в уже открытую).
- Восстановление → `scripts/alert.mjs --resolve` закрывает задачу.

В задаче: время и причина проверки, коммит, `docker compose ps -a`, последние
40 строк логов `app` и `db`. Канал — GitHub Issues: в проекте нет ни SMTP, ни
бота (`docs/agents/issue-tracker.md`). Токен — `/root/.github-token`
(chmod 600), он же нужен `scripts/release.mjs`.

`scripts/alert.mjs` понимает оба вида установки и выбирает сам: есть рядом
`compose.yaml` и отвечает `docker` → compose-вид (в задаче состояние
контейнеров и их логи), иначе — systemd (в задаче `systemctl show fiber` и
`/var/log/fiber.log`). Явно задаётся `ALERT_MODE=compose|systemd`.

`deploy/fiber-alert.service` остался образцом для установки **без Docker**, где
его зовёт `OnFailure=fiber-alert.service` в `deploy/fiber.service`. На этой
машине юнит `fiber` остановлен, `OnFailure` не срабатывает, и его никто не
вызывает: здесь работает только таймер.

### Что таймер проверяет и как убедиться, что он жив

```bash
systemctl list-timers fiber-watch          # NEXT / LAST: последняя и следующая проверка
systemctl status fiber-watch.timer         # Active: active (waiting)
tail -n 20 /var/log/fiber-watch.log        # «✓ сайт жив» раз в пять минут
```

Пропуск после перезагрузки не оставляет сайт без проверки: `OnBootSec=2min`
даёт первый прогон через две минуты после старта, дальше `OnUnitActiveSec=5min`.
`Persistent` у монотонного таймера не работает и не нужен.

Ручной прогон и ручное оповещение:

```bash
cd /root/fiber
systemctl start fiber-watch.service         # одна проверка сейчас, в лог
node scripts/watch.mjs --dry-run            # что было бы отправлено
node scripts/alert.mjs --dry-run            # то же без проверки состояния
node scripts/alert.mjs                      # открыть задачу сейчас
node scripts/alert.mjs --resolve            # закрыть открытую задачу
```

Отключить оповещение (например, на время работ):

```bash
systemctl disable --now fiber-watch.timer
```

После правки `scripts/watch.mjs` или `alert.mjs` скопируйте их в `/root/fiber`
(таймер работает в боевом каталоге, а не в рабочей ветке).

## Установка и правка юнита

```bash
sudo cp deploy/fiber-watch.service deploy/fiber-watch.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now fiber-watch.timer
```

`deploy/fiber-alert.service` ставится только на установке без Docker (его
зовёт `OnFailure` юнита `fiber`).

Для `fiber.service` правьте живой файл и переносите те же строки в
`deploy/fiber.service`, чтобы образец не разошёлся с машиной. Проверка после
правки:

```bash
sudo systemctl daemon-reload
systemctl show fiber -p StartLimitIntervalUSec -p StartLimitBurst -p OnFailureUnits
```

Ожидаемо: `StartLimitIntervalUSec=5min`, `StartLimitBurst=5`,
`OnFailureUnits=fiber-alert.service`.
