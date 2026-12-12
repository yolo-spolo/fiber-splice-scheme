# Тонкий образ: standalone только в Docker

Статус: принято

## Что решали

Старый `Dockerfile` копировал в рантайм весь `node_modules` (755 МБ вместе с
devDependencies) и запускал приложение от root под `sh -c "prisma db push &&
next start"`. Образ занимал около 1 ГБ, `sh -c` не пробрасывал SIGTERM — и
`docker stop` ждал таймаут, а не завершал контейнер.

## Решение

1. `output: "standalone"` включается переменной сборки `NEXT_OUTPUT=standalone`,
   которую выставляет только `Dockerfile`. Обычный `npm run build` и
   `scripts/deploy.mjs` (сборка в `.next-build` через `NEXT_DIST_DIR`) собирают
   ровно как раньше.
2. Стадии `deps → builder → runner` на `node:22-alpine`; в `runner` попадают
   `.next/standalone`, `.next/static`, `public`, схема, CLI Prisma с
   schema-engine и musl-сборки sharp. devDependencies в образ не входят.
3. Запуск от `node` (uid 1000), фото и сгенерированный `AUTH_SECRET` — в томе
   `/data`, `exec node server.js` в конце entrypoint.

## Почему не общая сборка для всех

Standalone кладёт рядом с `.next` ещё и `.next/standalone` с собственной копией
прослеженных зависимостей. Для боевой выкладки это лишние ~90 МБ и лишний шаг
при обмене каталогов; выкладке standalone не нужен вовсе, поэтому режим
включается только там, где он нужен.

## Почему схема применяется в entrypoint

Установка из готового образа не имеет шага «применить схему» снаружи, поэтому
им занимается старт контейнера. Сначала это был `prisma db push` без миграций —
он подходит одноразовой установке, но при обновлении мог удалить столбец молча.
Теперь там `scripts/db-migrate.mjs`: на пустой базе применяет все миграции, на
базе без истории миграций сначала помечает базовую (`0_init`) применённой, а
затем делает `migrate deploy`. Шаг управляется `PRISMA_MIGRATE=0` (старое имя
`PRISMA_DB_PUSH=0` понимается как синоним).

## Следствия

- `scripts/reset-password.ts` переписан в `.mjs` без `tsx`: devDependencies в
  образе нет, а сбрасывать пароль нужно и в контейнере. Хеш и правила пароля
  продублированы — при изменении править оба места (`src/lib/password-hash.ts`,
  `src/lib/password-policy.ts` и `scripts/reset-password.mjs`).
- Корневой `docker-compose.yml` переименован в `docker-compose.dev.yml`, чтобы
  имя без `-f` осталось за пользовательским комплектом из готового образа.
