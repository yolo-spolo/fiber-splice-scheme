#!/usr/bin/env node
// Применение схемы через Prisma Migrate — один вход для контейнера и хоста.
//
//   node scripts/db-migrate.mjs      (в образе: node scripts/db-migrate.mjs)
//   npm run db:migrate               (на хосте, читает .env)
//
// Зачем отдельный скрипт, а не `prisma migrate deploy` напрямую: у установок,
// сделанных до появления миграций, база уже содержит все таблицы, но истории
// миграций в ней нет. `migrate deploy` на такой базе упал бы на первом же
// `CREATE TABLE ... already exists`. Поэтому скрипт сначала смотрит на базу:
//
//   таблиц приложения нет            → чистая установка, деплой с нуля;
//   таблицы есть, истории нет        → помечаем базовую миграцию применённой
//                                      и только потом деплоим (baseline);
//   история есть                     → обычный деплой.
//
// Baseline — это первая (по имени) миграция в prisma/migrations, то есть снимок
// схемы на момент перехода. Она не выполняется: её результат в базе уже есть.
// Всё, что добавлено позже, применяется обычным порядком.
import { spawnSync } from "node:child_process";
import { readdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = join(root, "prisma", "migrations");

function log(message) {
  console.log(`db-migrate: ${message}`);
}

function fail(message) {
  console.error(`db-migrate: ${message}`);
  process.exit(1);
}

if (!process.env.DATABASE_URL) fail("DATABASE_URL не задан");

if (!existsSync(migrationsDir)) {
  fail(`нет каталога ${migrationsDir} — миграции должны лежать в образе`);
}

// Первая миграция по алфавиту: имя вида 0_init ставится раньше датированных.
const migrations = readdirSync(migrationsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

if (migrations.length === 0) fail("в prisma/migrations нет ни одной миграции");
const baseline = migrations[0];

// prisma CLI вызывается напрямую: node_modules/.bin в образ не копируется,
// а npx в standalone-образе нет.
function prisma(args) {
  const result = spawnSync(
    process.execPath,
    [join(root, "node_modules", "prisma", "build", "index.js"), ...args],
    { stdio: "inherit", env: process.env },
  );
  return result.status ?? 1;
}

// Состояние базы: есть ли история миграций и похожа ли она на нашу схему.
// Читаем сгенерированным клиентом Prisma — он уже лежит в образе, а psql в
// node:alpine нет.
async function inspect() {
  const { PrismaClient } = await import("@prisma/client");
  const prismaClient = new PrismaClient({ log: [] });
  try {
    // Без public.: Prisma выставляет search_path из schema в DATABASE_URL, и
    // установка с другим schema должна видеть свои таблицы, а не чужие.
    const [row] = await prismaClient.$queryRaw`
      SELECT
        to_regclass('"_prisma_migrations"') IS NOT NULL AS "hasHistory",
        to_regclass('"Project"') IS NOT NULL AS "hasAppTables"
    `;
    return row;
  } finally {
    await prismaClient.$disconnect();
  }
}

let state;
try {
  state = await inspect();
} catch (error) {
  fail(`не удалось прочитать состояние базы: ${error.message}`);
}

if (!state.hasHistory && state.hasAppTables) {
  log(`схема уже есть, истории миграций нет — помечаю ${baseline} применённой`);
  const code = prisma(["migrate", "resolve", "--applied", baseline]);
  if (code !== 0) {
    fail(
      `не удалось пометить ${baseline} применённой. Если схема базы не совпадает ` +
        "с baseline, нужен ручной разбор: prisma migrate diff --from-url ... --to-schema-datamodel prisma/schema.prisma",
    );
  }
} else if (!state.hasHistory) {
  log("база пустая — применяю миграции с нуля");
} else {
  log("история миграций есть — применяю недостающие");
}

const code = prisma(["migrate", "deploy"]);
if (code !== 0) fail("prisma migrate deploy завершился ошибкой");

log("схема применена");
