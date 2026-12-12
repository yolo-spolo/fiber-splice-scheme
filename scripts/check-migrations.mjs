#!/usr/bin/env node
// Проверка «схема изменилась — миграция добавлена».
//
//   node scripts/check-migrations.mjs origin/main
//   node scripts/check-migrations.mjs            (база по умолчанию: origin/main)
//
// Смысл: `prisma/schema.prisma` — это то, что приложение ждёт от базы. Если PR
// правит схему, но не добавляет миграцию, приложение после выкладки упадёт на
// несуществующем столбце — и заметит это пользователь, а не CI. Поэтому шаг
// падает, когда схема изменилась, а в prisma/migrations не появилось файла.
//
// Проверяются только добавленные и изменённые миграции: удаление миграции из
// уже выпущенной истории — отдельная авария, её ловит `prisma migrate deploy`
// на базе с историей.
import { execFileSync } from "node:child_process";

const base = process.argv[2] || "origin/main";

function git(args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

let changed;
try {
  // Три точки: изменения считаются от точки ветвления, а не от текущего main.
  changed = git(["diff", "--name-only", `${base}...HEAD`]).split("\n").filter(Boolean);
} catch (error) {
  console.error(`check-migrations: не удалось сравнить с ${base}: ${error.message}`);
  console.error("check-migrations: нужен git-история базы (git fetch origin)");
  process.exit(2);
}

const schemaChanged = changed.includes("prisma/schema.prisma");
const migrations = changed.filter((path) =>
  path.startsWith("prisma/migrations/") && path.endsWith("/migration.sql"),
);

if (!schemaChanged) {
  console.log("check-migrations: схема не менялась — проверять нечего");
  process.exit(0);
}

if (migrations.length === 0) {
  console.error(
    [
      "check-migrations: prisma/schema.prisma изменён, но миграции нет.",
      "",
      "Добавьте миграцию на своей базе разработки:",
      "  npx prisma migrate dev --name что_изменилось",
      "",
      "Она создаст prisma/migrations/<время>_что_изменилось/migration.sql.",
      "Удаление столбца или таблицы в такой миграции — осознанное решение:",
      "данные исчезнут у всех, кто обновится. Если это не задумано, правьте",
      "схему, а не базу.",
    ].join("\n"),
  );
  process.exit(1);
}

console.log(`check-migrations: схема и миграции вместе (${migrations.join(", ")})`);
