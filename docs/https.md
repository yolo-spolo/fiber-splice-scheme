# Docker Compose + HTTPS

Свой домен с автоматическим сертификатом: та же compose-установка, только образ собирается на
месте из исходников, а перед приложением стоит Caddy.

## Что это даёт

Caddy сам получает и продлевает TLS-сертификат, база и фото лежат в томах и переживают пересборку.
Отдельным путём это не считается: приложение по-прежнему живёт в compose и обновляется так же —
[Обновление комплекта `deploy/`](#обновление-комплекта-deploy).

## Запуск

```bash
cd deploy
cp .env.example .env    # DOMAIN, APP_URL, DB_PASSWORD, AUTH_SECRET
docker compose up -d --build
```

`deploy/.env` в репозиторий не попадает. Переменные с `:?` в `deploy/docker-compose.yml`
обязательны: без них контейнер не запустится, так что забыть домен или секрет не получится.
Пароль задаётся при первом открытии приложения. Миграции применяются автоматически при старте
контейнера (`prisma migrate deploy`).

`AUTH_SECRET` — случайный ключ, не придуманный вручную:

```bash
openssl rand -hex 32
```

## Что внутри комплекта

| Файл | Зачем |
|---|---|
| `deploy/docker-compose.yml` | база, приложение из исходников и Caddy на портах 80 и 443 |
| `deploy/Caddyfile` | домен, сжатие, ограничение размера загрузки 15 МБ, прокси на `app:3000` |
| `deploy/.env.example` | шаблон переменных: `DOMAIN`, `APP_URL`, `DB_PASSWORD`, `AUTH_SECRET` |

Caddyfile задаёт и заголовки безопасности: `X-Content-Type-Options`, `Referrer-Policy` и скрытие
`Server`.

## Обновление комплекта `deploy/`

Комплект собирает образ сам, поэтому обновляется из исходников. Установка из корневого
`compose.yaml` обновляется иначе — `docker compose pull`, см. [Установку](../README.md#-установка).

```bash
git pull && cd deploy && docker compose up -d --build
```

Для резервной копии достаточно двух томов:

```bash
docker run --rm -v deploy_pgdata:/data -v "$PWD":/backup alpine \
  tar czf /backup/pg-$(date +%F).tgz -C /data .
docker run --rm -v deploy_uploads:/data -v "$PWD":/backup alpine \
  tar czf /backup/uploads-$(date +%F).tgz -C /data .
```

Копия по таймеру и проверка копий — [backup.md](backup.md).

[← README](../README.md)
