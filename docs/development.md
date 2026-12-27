# Разработка и устройство проекта

Эта справка описывает установку из исходников, локальную базу, проверки, образ и CI.

## Установка из исходников

Нужны **Node.js 20+** и **PostgreSQL 14+**. Базу проще поднять Docker'ом:

```bash
git clone https://github.com/yolo-spolo/fiber-splice-scheme.git
cd fiber-splice-scheme
cp .env.example .env
npm ci
```

### `.env`

В репозитории есть только `.env.example`; сам `.env` перечислен в `.gitignore`.

| Переменная | Обязательна | Что указать |
|---|:---:|---|
| `DATABASE_URL` | ✅ | строка подключения PostgreSQL |
| `AUTH_SECRET` | ✅ | ключ подписи сессионной куки |
| `APP_URL` | ✅ | внешний адрес приложения |
| `UPLOAD_DIR` | — | каталог фото, по умолчанию `./data/uploads` |
| `AUTH_PASSWORD` | — | пароль уже работающей установки либо E2E |

Секрет создайте случайно и проверьте заполнение:

```bash
openssl rand -hex 32
npm run setup:check
```

Без `AUTH_SECRET` приложение отвечает 503 на всех страницах. `AUTH_PASSWORD` больше не нужна при
обычной установке: пароль задаётся в браузере и хранится в базе как scrypt-хеш. `APP_URL` определяет
внешний адрес и флаг `Secure` у куки.

### База и первый запуск

```bash
docker compose -f docker-compose.dev.yml up -d   # PostgreSQL на localhost:5433
npm run db:migrate
npm run db:seed               # демо-объект и муфта, необязательно
npm run dev
```

Откройте `http://localhost:3000`: мастер первого запуска попросит пароль минимум из 8 символов.
Сид можно запускать повторно — если объекты уже есть, он пропускается.

### Демо-данные и скриншоты

```bash
npm run demo:data
AUTH_PASSWORD='ваш-пароль' npm run screenshots
```

`demo:data` идемпотентна. Скриншоты складываются в `docs/screenshots`, адрес берётся из `BASE_URL`.

## Проверки и сценарии

```bash
npx tsc --noEmit
npm test
npm run site:check
npm run build
npm run e2e:seed
node e2e/flow.mjs
```

`npm run site:check` собирает статический сайт проекта в `site-dist` и проверяет
все внутренние ссылки и якоря — битая ссылка роняет сборку с ненулевым кодом.
С `SITE_BASE=/fiber-splice-scheme` та же проверка идёт для подкаталога GitHub
Pages. Предпросмотр сайта на 3101 — `npm run site`.

Сценарии берут адрес из `BASE_URL` (по умолчанию `http://127.0.0.1:3100`), пароль из
`AUTH_PASSWORD`, снимки — из `SHOTS_DIR`. Полный список и порядок — в
[`e2e/README.md`](../e2e/README.md). В сценариях записи создаются с префиксом `ТЕСТ`.

## Структура каталогов

```text
src/app/                 маршруты App Router
  closures/[id]/         карточка муфты: кабели, сварки, фото, проверка, ссылка
  closures/[id]/print    документ A4
  projects/[id]/print    документ всего объекта
  s/[token]              публичная схема и файлы
src/app/api/auth/        вход, мастер первого запуска, смена пароля
src/lib/actions/         серверные действия с валидацией Zod
src/lib/password.ts      scrypt и ревизия сессий
src/lib/validate.ts      правила схемы
src/components/document  шаблон документа для экрана и печати
prisma/schema.prisma     модель данных
site/                    страницы, части и стили статического сайта проекта
scripts/site/            сборка сайта, разбор README/CHANGELOG, тесты сборки
site-dist/               результат сборки сайта, в git не попадает
scripts/                 env, демо-данные, скриншоты, бэкап
compose.yaml             установка из готового образа и PostgreSQL
docker-compose.dev.yml   только dev-база на 5433
Dockerfile               тонкий standalone-образ
deploy/                  Caddy и systemd-комплекты
docs/screenshots/        снимки экранов README
```

## Готовый образ

Образ публикуют GitHub Actions в GHCR: `ghcr.io/yolo-spolo/fiber-splice-scheme`.

| Тег | Когда появляется | Зачем |
|---|---|---|
| `latest` | релиз с тегом `v*` | обычная установка |
| `X.Y.Z`, `X.Y` | тот же релиз | закрепить версию |
| `edge` | push в `main` | последняя разработка |
| `sha-<short>` | прогон, публикующий образ | конкретный коммит |

Платформы — `linux/amd64` и `linux/arm64` в одном манифесте. Перед публикацией образ проверяется:
`/login` отвечает, `HEALTHCHECK` healthy, процесс не root, мастер первого запуска и вход работают,
файл в `/data` переживает `docker restart`. Упал smoke-тест — `latest` и `edge` остаются на прежней
версии.

Пакет GHCR по умолчанию может быть приватным. Публичность включается для пакета, а не репозитория:

```bash
gh api --method PATCH /user/packages/container/fiber-splice-scheme -f visibility=public
```

Fine-grained токен так не умеет — тогда шаг руками: **GitHub → Packages → fiber-splice-scheme →
Package settings → Danger Zone → Change visibility → Public**.

## Образ приложения и `HEALTHCHECK`

`Dockerfile` собирает тонкий образ на `node:22-alpine` в режиме Next `standalone`: в рантайм входят
прослеженные зависимости, Prisma CLI для `migrate deploy` и `sharp`, без devDependencies. Приложение
работает от пользователя `node` (uid 1000), фото и сгенерированный секрет лежат в `/data`.

При старте `docker/entrypoint.sh` берёт `AUTH_SECRET` из окружения или создаёт его в `/data/secret`
с правами 600, ждёт базу до `DB_WAIT_SECONDS` (по умолчанию 60 секунд), запускает
`scripts/db-migrate.mjs` (`PRISMA_MIGRATE=0` отключает шаг) и передаёт управление `node server.js`
через `exec`.

`HEALTHCHECK` опрашивает `/login` и ждёт 200. До мастера `/login` делает редирект 307 на `/setup`,
после мастера отдаёт 200; `fetch` в healthcheck следует редиректу. Без `AUTH_SECRET` middleware
отвечает 503.

## Модель данных

Волокно адресуется триадой **кабель → модуль → позиция**, а не сквозным номером: так перекладка
модулей не ломает 48- и 96-волоконные кабели. **Сварка — ребро между двумя волокнами**, а не
отдельная запись журнала; транзит, пигтейлы, переварки и сплиттеры получают данные из этой модели.

## CI

`.github/workflows/ci.yml` запускается на push в `main` и на каждый PR. Required checks — две джобы:

- **`check`** — зависимости, миграции, сверка схемы и миграций, проверка `.env.example`, `npm test`,
  сборка сайта с проверкой ссылок (`npm run site:check`), линт и сборка приложения;
- **`e2e`** — PostgreSQL, сборка, Chromium, cold start, seed и одиннадцать последовательных
  браузерных сценариев, включая PDF, ссылки, координаты, трассу и мобильный интерфейс.

Сценарии нельзя параллелить: у них одна база. При падении артефакты `e2e-failure` содержат снимки и
лог сервера. Бэкапы и прогоны на живых данных в CI не уезжают.

[← README](../README.md)
