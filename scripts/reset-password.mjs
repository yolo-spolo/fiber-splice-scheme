#!/usr/bin/env node
/**
 * Сброс пароля из терминала — на случай, если пароль забыт.
 * Запуск: npm run auth:reset            (спросит пароль скрыто)
 *         npm run auth:reset -- "новый" (пароль аргументом, попадёт в историю)
 *
 * Требует DATABASE_URL. AUTH_SECRET не нужен: скрипт не выпускает сессии,
 * но поднимает их ревизию — все устройства потребуют вход заново.
 *
 * Обычный .mjs без tsx: в тонком Docker-образе devDependencies (и tsx) нет,
 * а сбрасывать пароль нужно и в контейнере. Формат хеша и правила пароля
 * повторяют src/lib/password-hash.ts и src/lib/password-policy.ts — при
 * изменении правьте оба места.
 */
import { createInterface } from "node:readline";
import { randomBytes, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";

const scrypt = promisify(scryptCallback);
const KEY_LENGTH = 64;
const SALT_BYTES = 16;

const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 200;

/** scrypt:<соль>:<хеш> — тот же формат, что пишет приложение. */
async function hashPassword(password) {
  const salt = randomBytes(SALT_BYTES).toString("hex");
  const derived = await scrypt(password.normalize("NFKC"), salt, KEY_LENGTH);
  return `scrypt:${salt}:${derived.toString("hex")}`;
}

function validatePassword(password) {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return { ok: false, error: `Пароль короче ${PASSWORD_MIN_LENGTH} символов` };
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return { ok: false, error: `Пароль длиннее ${PASSWORD_MAX_LENGTH} символов` };
  }
  if (password.trim().length === 0) {
    return { ok: false, error: "Пароль не может состоять из одних пробелов" };
  }
  return { ok: true };
}

/**
 * .env читается здесь же, чтобы скрипт работал и без флага Node
 * --env-file-if-exists (он появился в 22.9, а package.json пускает Node 20).
 * Уже заданные переменные окружения не перетираются.
 */
function loadDotEnv(file = ".env") {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return;
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function readHidden(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const original = rl._writeToOutput;
  rl._writeToOutput = function (chunk) {
    if (chunk.includes(question)) original?.call(rl, chunk);
    else original?.call(rl, "*");
  };

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl._writeToOutput = original;
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

async function main() {
  loadDotEnv();
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient();

  try {
    const fromArgs = process.argv[2];
    const password =
      fromArgs ?? (await readHidden(`Новый пароль (минимум ${PASSWORD_MIN_LENGTH} символов): `));

    const check = validatePassword(password);
    if (!check.ok) {
      console.error(`✗ ${check.error}`);
      process.exitCode = 1;
      return;
    }

    if (!fromArgs) {
      const repeat = await readHidden("Повторите пароль: ");
      if (repeat !== password) {
        console.error("✗ Пароли не совпадают");
        process.exitCode = 1;
        return;
      }
    }

    const value = { hash: await hashPassword(password), updatedAt: new Date().toISOString() };

    await prisma.setting.upsert({
      where: { key: "auth.password" },
      create: { key: "auth.password", value },
      update: { value },
    });

    const revRow = await prisma.setting.findUnique({ where: { key: "auth.sessionRev" } });
    const current = revRow?.value?.rev ?? 0;
    const nextRev = { rev: current + 1 };
    await prisma.setting.upsert({
      where: { key: "auth.sessionRev" },
      create: { key: "auth.sessionRev", value: nextRev },
      update: { value: nextRev },
    });

    console.log("✓ Пароль обновлён. Все устройства потребуют вход заново.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("✗ Не удалось сменить пароль:", error instanceof Error ? error.message : error);
  process.exit(1);
});
