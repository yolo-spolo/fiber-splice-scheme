# Проверки и CI

Шаги и их порядок — в `.github/workflows/ci.yml`. Здесь то, чего в нём не видно.

## GitHub Actions (`.github/workflows/ci.yml`)

Запускается на push в `main` и на каждый PR. Ветки задач проверяются через
`pull_request`: если запускать ещё и `push` по `feat/**` и `fix/**`, на каждый
PR идут два одинаковых прогона.

Две джобы, обе — required checks защиты `main`. Перед мержем PR обновляется до
`main` (`strict: true`), прямой push владельца проверки не блокируют
(`enforce_admins: false`).

### `check` — типы, тесты, сайт, линт, сборка

Порядок шагов в джобе: зависимости → `npx prisma migrate deploy` → сверка
схемы и миграций → проверка `.env.example` → `npm test` → **«Сборка сайта и
проверка ссылок»** (`npm run site:check`) → линт → `npm run build`.

Шаг сайта стоит между юнит-тестами и линтом: он собирает статический сайт из
`README.md`, `CHANGELOG.md`, `docs/` и `site/`; `checkLinks` в
`scripts/site/build.mjs` роняет сборку при битой внутренней ссылке или якоре.
Ошибку разбора CHANGELOG ловят тесты `scripts/site/content.test.mjs` — они
входят в `npm test` того же `check`. Шаг занимает секунды, поэтому стоит до
долгих линта и сборки приложения: сломанная страница видна до выкладки.

Одна неочевидная ступень: `.env.example` копируется в `.env`, и `npm run
setup:check` **обязан** на нём упасть. Прошёл — значит, в шаблоне лежат рабочие
значения вместо заведомо нерабочих.

Схему база получает `npx prisma migrate deploy` — те же миграции и та же
команда, что в образе. После этого два шага стерегут её от расхождений:

| Шаг | Что ловит |
|---|---|
| `Миграции описывают схему` | `prisma migrate diff --from-migrations --to-schema-datamodel --exit-code` возвращает 2: миграции в сумме дают не ту схему, что `schema.prisma` (забыли миграцию или она написана руками) |
| `Схема меняется вместе с миграцией` | `scripts/check-migrations.mjs`: `prisma/schema.prisma` изменён, а нового `migration.sql` в diff нет |

Второму шагу нужна история: у `check` checkout идёт с `fetch-depth: 0`, а база
сравнения — `origin/<ветка назначения>` у PR и `github.event.before` при push в
`main`.

### `e2e` — одиннадцать сценариев

Обязательная: сценарий `coordinates` уже находил дефект, доехавший до `main`
именно потому, что эта джоба не блокировала мерж.

`needs: check` — без зелёного `check` не стартует. `poppler-utils` нужен ради
`pdftotext`: два сценария проверяют текст готового PDF, а не снимок.

Порядок сценариев — не случайный:

1. `cold-start` — на пустой базе, проходит мастер первого запуска;
2. `npm run db:seed` — данные для остальных;
3. `npm run e2e:seed` — объект с префиксом `ТЕСТ`, в который пишут сценарии;
4. `flow`, `share`, `coordinates`, `copy-link`, `share-scope`, `guest-edit`,
   `fiber-label`, `pdf-coordinates`, `trace`, `mobile-ui`.

Сценарии идут последовательно: у них одна база, и каждый следующий видит
работу предыдущего. Параллелить нельзя.

При падении в артефакты `e2e-failure` попадают снимки (`/tmp/shots`) и лог
сервера (`/tmp/server.log`); на зелёном прогоне их нет.

```bash
gh run list --limit 3
gh run view <id> --log-failed
```

## Сайт проекта (`.github/workflows/pages.yml`)

Статический сайт собирается из `site/`, `scripts/site/`, `README.md`,
`CHANGELOG.md` и `docs/` (кадры — `docs/screenshots`) и публикуется на GitHub
Pages в подкаталог `/fiber-splice-scheme/`
(`https://yolo-spolo.github.io/fiber-splice-scheme/`).

- **Когда запускается:** push в `main`, если затронуты `site/**`,
  `scripts/site/**`, `docs/**`, `README.md`, `CHANGELOG.md`, `package.json`,
  `package-lock.json` или сам `pages.yml`; плюс вручную
  (`workflow_dispatch`). Пуш в код сайт не пересобирает.
- **Job `build`:** `npm ci`, `npm run site:check` с
  `SITE_BASE=/${{ github.event.repository.name }}` (префикс подкаталога, без
  него стили и страницы уехали бы в корень github.io), `npx vitest run
  scripts/site`, затем артефакт `site-dist` через `actions/upload-pages-artifact`.
- **Job `deploy`:** `needs: build`, `actions/deploy-pages` в окружение
  `github-pages`. Выкладки не пересекаются (`concurrency: pages`, идущая не
  отменяется).

Автовыкладка при пуше в `main` — принятый порядок, не ошибка: после мержа в
main сайт обновляется сам, без ручного запуска.

```bash
gh run list --workflow pages.yml --limit 3
gh run view <id> --log-failed
```

## Что остаётся локально

| Проверка | Почему локально |
|---|---|
| `npx tsc --noEmit` | секунды, ловит ошибки типов до пуша |
| `npx vitest run <файл>` | секунды на изменённый модуль |
| Сценарий на живых данных (`BASE_URL=...`) | только то, чего нет на сиде: HTTP без TLS, гостевые ссылки |

`npm run build` и сценарии — работа CI. На сервере 4 ГБ ОЗУ, сборка рядом с
боевым приложением упирается в OOM, а `.next` перезаписывается под работающим
сайтом.

## Что в CI не уезжает

- **Бэкапы базы.** Репозиторий публичный, в дампе адреса и заказчики.
- **Прогоны на живых данных.** Именно они нашли дыру доступа по ссылке на
  объект и расхождение подписей концов кабеля в трассе — на синтетическом сиде
  такого нет.
