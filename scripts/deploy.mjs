#!/usr/bin/env node
/**
 * Выкладка: собрать в стороне, обменять каталоги, перезапустить службу.
 *
 *   npm run deploy                 # полный цикл
 *   npm run deploy -- --dry-run    # проверить условия и показать план
 *   npm run deploy -- --rollback   # вернуть предыдущую сборку
 *
 * Зачем так. `next build` пишет в `.next` — тот самый каталог, из которого
 * работает запущенный сервер. Сборка поверх работающего сайта подменяет файлы
 * у него под ногами, поэтому раньше службу останавливали на всё время сборки,
 * и сайт был недоступен минуты. Здесь сборка идёт в `.next-build`, боевой
 * `.next` не трогается, а обмен каталогов занимает мгновение: простой
 * сводится к перезапуску службы (~1.5 с).
 *
 * `distDir` в next.config.ts читает NEXT_DIST_DIR только ради этого: без него
 * сборка всегда целится в `.next`. После обмена имя снова `.next`, поэтому
 * службе знать о переменной не нужно.
 *
 * Откат: предыдущая сборка лежит в `.next-prev` и перезаписывается следующей
 * успешной выкладкой, то есть всегда доступна ровно одна версия назад.
 *
 * Зависимости. `npm ci` стирает `node_modules`, из которого читает работающий
 * сервер, — во время установки сайт сломается сильнее, чем от перезапуска.
 * Поэтому при изменившемся наборе зависимостей скрипт отказывается работать и
 * просит обновить их вручную. Сверяется набор пакетов, а не весь
 * package-lock.json: смена его поля `version` на релизе — не повод для простоя
 * (`scripts/lib/deps-fingerprint.mjs`).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { depsFingerprint } from "./lib/deps-fingerprint.mjs";

const ROOT = process.cwd();
const SERVICE = process.env.FIBER_SERVICE ?? "fiber";
const HEALTH_URL = process.env.HEALTH_URL ?? defaultHealthUrl();
const BUILD_DIR = path.join(ROOT, ".next-build");
const LIVE_DIR = path.join(ROOT, ".next");
const PREV_DIR = path.join(ROOT, ".next-prev");
const STATE = path.join(ROOT, ".deploy-state.json");
const LOCK = path.join(ROOT, "package-lock.json");
const TSCONFIG = path.join(ROOT, "tsconfig.json");
const HEALTH_TIMEOUT_MS = Number(process.env.HEALTH_TIMEOUT_MS ?? 90_000);

const DRY_RUN = process.argv.includes("--dry-run");
const ROLLBACK = process.argv.includes("--rollback");

/**
 * Адрес проверки после перезапуска: порт берём из `APP_URL` в `.env`, чтобы
 * не держать боевой порт в репозитории. Схема — http: проверяем приложение
 * напрямую, мимо прокси. Нестандартная схема — задайте `HEALTH_URL`.
 */
function defaultHealthUrl() {
  try {
    const appUrl = readEnvValue("APP_URL");
    const port = appUrl ? new URL(appUrl).port : "";
    return `http://127.0.0.1:${port || 3000}/login`;
  } catch {
    return "http://127.0.0.1:3000/login";
  }
}

/** Значение переменной из `.env`: deploy читает его до загрузки окружения. */
function readEnvValue(name) {
  try {
    const text = readFileSync(path.join(ROOT, ".env"), "utf8");
    const match = new RegExp(`^${name}="?([^"\\n]*)"?`, "m").exec(text);
    return match?.[1] ?? "";
  } catch {
    return "";
  }
}

// .env не в git: DATABASE_URL нужен prisma для сверки схемы.
try {
  process.loadEnvFile(path.join(ROOT, ".env"));
} catch {
  // Нет .env — работаем на переменных окружения.
}

function fail(message, hint) {
  console.error(`\n✗ ${message}`);
  if (hint) console.error(`  ${hint}`);
  process.exit(1);
}

function step(message) {
  console.log(`\n→ ${message}`);
}

function capture(command, args) {
  return execFileSync(command, args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function run(command, args, env = {}) {
  execFileSync(command, args, {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
}

function systemctl(args) {
  return execFileSync("systemctl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function readState() {
  if (!existsSync(STATE)) return null;
  try {
    return JSON.parse(readFileSync(STATE, "utf8"));
  } catch {
    return null;
  }
}

/** Отпечаток зависимостей: что стоит в node_modules, без поля version проекта. */
function depsHash(lockText = readFileSync(LOCK, "utf8")) {
  return depsFingerprint(lockText);
}

/** package-lock.json из коммита, который сейчас выложен: нужен для старых записей. */
function deployedLock(commit) {
  try {
    return capture("git", ["show", `${commit}:package-lock.json`]);
  } catch {
    return null;
  }
}

/** Ждём, пока сайт ответит 200. Возвращает { ok, status }. */
async function waitForHealth() {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  let last = "нет ответа";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(5000) });
      if (response.ok) return { ok: true, status: response.status };
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error.name === "TimeoutError" ? "таймаут" : String(error.cause?.code ?? error.message);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return { ok: false, status: last };
}

function restartService() {
  systemctl(["restart", SERVICE]);
  console.log(`  ${SERVICE} перезапущена`);
}

/** Обмен каталогов: боевой .next уходит в .next-prev, собранный встаёт на его место. */
function swapIn() {
  if (existsSync(PREV_DIR)) rmSync(PREV_DIR, { recursive: true, force: true });
  if (existsSync(LIVE_DIR)) {
    // Откат имеет смысл только на боевую сборку. Если в .next артефакты
    // разработки (BUILD_ID нет), класть их в .next-prev — значит обещать
    // откат, который не запустится: ровно так 2026-12-12 аварийный слот
    // оказался занят dev-каталогом.
    if (existsSync(path.join(LIVE_DIR, "BUILD_ID"))) {
      renameSync(LIVE_DIR, PREV_DIR);
    } else {
      rmSync(LIVE_DIR, { recursive: true, force: true });
      console.log("  боевой .next без BUILD_ID (артефакты разработки) — в .next-prev не сохранён");
    }
  }
  renameSync(BUILD_DIR, LIVE_DIR);
}

/**
 * Обратный обмен: предыдущую сборку возвращаем на место, а неудачную оставляем
 * в `.next-build` — по ней видно, что именно не поднялось.
 */
function swapBack() {
  if (existsSync(LIVE_DIR)) {
    if (existsSync(BUILD_DIR)) rmSync(BUILD_DIR, { recursive: true, force: true });
    renameSync(LIVE_DIR, BUILD_DIR);
  }
  renameSync(PREV_DIR, LIVE_DIR);
}

// --- условия ---------------------------------------------------------------

function checkPreconditions() {
  step("Условия");

  const branch = capture("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch !== "main") {
    fail(`Выкладывать можно только из main, сейчас «${branch}»`, "git switch main");
  }

  const dirty = capture("git", ["status", "--porcelain"]);
  if (dirty) {
    const files = dirty.split("\n").filter(Boolean).slice(0, 10);
    fail(
      "В рабочем дереве есть изменения — на сайт уедет не то, что в git",
      `${files.join("\n  ")}\n  Закоммитьте или уберите их.`,
    );
  }

  // origin/main в локальном репозитории мог устареть: без fetch сравнение
  // ниже ругалось бы на «расхождение», которого нет.
  try {
    capture("git", ["fetch", "--quiet", "origin", "main"]);
  } catch {
    console.log("  origin недоступен — сравниваю с известным origin/main");
  }

  const head = capture("git", ["rev-parse", "HEAD"]);
  const remote = capture("git", ["rev-parse", "origin/main"]);
  if (head !== remote) {
    fail(
      "main не совпадает с origin/main — выкладывать нечего или нечем откатываться",
      "git pull --ff-only",
    );
  }
  console.log(`  коммит ${head.slice(0, 7)}`);

  const previous = readState();
  const deps = depsHash();
  if (!deps) {
    fail("Не удалось прочитать package-lock.json", "Файл повреждён: git checkout -- package-lock.json");
  }
  if (previous) {
    const deployed = deployedDepsHash(previous);
    if (deployed && deployed !== deps) {
      fail(
        "Изменились зависимости — сначала обновите node_modules",
        `systemctl stop ${SERVICE}\n  npm ci\n  systemctl start ${SERVICE}\n  Затем повторите выкладку.`,
      );
    }
    if (!deployed) {
      fail(
        "Не с чем сравнить зависимости: в .deploy-state.json нет отпечатка, а сборка того коммита недоступна",
        "Сверьте зависимости вручную (npm ci при простое), затем повторите выкладку.",
      );
    }
  }
  console.log("  зависимости не менялись");
  return { head, previous, deps };
}

/**
 * Отпечаток зависимостей для уже выложенной сборки.
 *
 * Новые записи хранят `depsHash` — его и берём. Старые (`lockHash`, sha256
 * всего файла) отпечатка не содержат, поэтому он считается заново по
 * `package-lock.json` из коммита этой выкладки: так проверка работает и на
 * переходе через границу формата, а не только после первой новой выкладки.
 */
function deployedDepsHash(state) {
  if (state?.depsHash) return state.depsHash;
  if (!state?.commit) return null;
  const lock = deployedLock(state.commit);
  return lock ? depsHash(lock) : null;
}

/**
 * Сверка схемы. `db push` умеет удалять столбцы, поэтому в выкладку его не
 * ставим: расхождение — повод остановиться и применить схему осознанно.
 * Код 2 у `migrate diff --exit-code` значит «есть отличия».
 */
function checkSchema() {
  step("Схема БД");
  if (!process.env.DATABASE_URL) {
    fail("Нет DATABASE_URL", "Схему сверить нечем. Проверьте .env.");
  }
  try {
    capture("npx", [
      "prisma",
      "migrate",
      "diff",
      "--from-url",
      process.env.DATABASE_URL,
      "--to-schema-datamodel",
      "prisma/schema.prisma",
      "--exit-code",
    ]);
    console.log("  схема в репозитории совпадает с базой");
  } catch (error) {
    if (error.status === 2) {
      fail(
        "Схема в репозитории расходится с базой",
        "Примените её осознанно: npm run db:push (он может удалить данные),\n  либо откатите изменение схемы. Выкладка остановлена, сайт работает.",
      );
    }
    fail("Не удалось сверить схему", String(error.stderr ?? error.message).split("\n").slice(0, 5).join("\n  "));
  }
}

// --- команды ---------------------------------------------------------------

async function deploy() {
  const { head, previous, deps } = checkPreconditions();
  checkSchema();

  step("Сборка в .next-build");
  if (existsSync(BUILD_DIR)) rmSync(BUILD_DIR, { recursive: true, force: true });

  // `next build` дописывает в tsconfig.json путь к типам сборки — при сборке в
  // .next-build там появляется `.next-build/types/**/*.ts`. Файл в git, и после
  // выкладки дерево стало бы грязным, а следующая выкладка отказалась бы
  // работать. Поэтому возвращаем tsconfig.json к тому, что было.
  // Предел памяти: на сервере 4 ГБ, и рядом с боевым сервером сборка иначе
  // упирается в OOM и роняет соседей.
  const tsconfigBefore = readFileSync(TSCONFIG, "utf8");
  try {
    run("npm", ["run", "build"], { NEXT_DIST_DIR: ".next-build", NODE_OPTIONS: "--max-old-space-size=1536" });
  } finally {
    // И при упавшей сборке тоже: иначе дерево останется грязным и следующая
    // попытка упрётся в проверку условий.
    if (readFileSync(TSCONFIG, "utf8") !== tsconfigBefore) {
      writeFileSync(TSCONFIG, tsconfigBefore);
      console.log("  tsconfig.json возвращён к версии из git (сборка дописала путь к типам)");
    }
  }
  if (!existsSync(path.join(BUILD_DIR, "BUILD_ID"))) {
    fail("Сборка не оставила BUILD_ID", "Смотрите вывод выше. Боевой .next не тронут.");
  }

  if (DRY_RUN) {
    console.log("\n— dry-run: собрал в .next-build, обмен не делаю —");
    return;
  }

  step("Обмен каталогов и перезапуск");
  swapIn();
  restartService();

  const health = await waitForHealth();
  if (!health.ok) {
    step("Откат");
    swapBack();
    restartService();
    const retry = await waitForHealth();
    if (retry.ok) {
      fail(
        `Новая сборка не поднялась (${health.status}) — вернул предыдущую, сайт отвечает`,
        "Смотрите /var/log/fiber.log. Неудачная сборка оставлена в .next-build для разбора.",
      );
    }
    fail(
      `Сайт не отвечает и на предыдущей сборке (${retry.status})`,
      `Служба ${SERVICE} в аварийном состоянии: journalctl -u ${SERVICE} -n 50`,
    );
  }

  writeFileSync(
    STATE,
    `${JSON.stringify(
      {
        commit: head,
        deployedAt: new Date().toISOString(),
        depsHash: deps,
        previousCommit: previous?.commit ?? null,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`\n✓ Выложено: ${head.slice(0, 7)} — ${HEALTH_URL} отвечает 200`);
  console.log(`  откат: npm run deploy -- --rollback`);

  // Сайт поднялся — закрываем задачу «сайт лежит», если её открыло падение
  // (deploy/fiber-alert.service). Ошибка оповещения выкладку не отменяет:
  // сайт уже отвечает, и это важнее.
  try {
    run("node", ["scripts/alert.mjs", "--resolve"]);
  } catch {
    console.log("  (оповещение о падении закрыть не удалось — не критично)");
  }
}

async function rollback() {
  step("Откат на предыдущую сборку");
  if (!existsSync(PREV_DIR)) {
    fail("Нет .next-prev — откатываться некуда", "Первая выкладка этим скриптом ещё не сделана.");
  }
  if (!existsSync(path.join(PREV_DIR, "BUILD_ID"))) {
    fail(
      "В .next-prev нет боевой сборки (BUILD_ID отсутствует) — откат не поднимется",
      "Это артефакты next dev. Соберите и выложите заново: npm run deploy.",
    );
  }
  swapBack();
  restartService();
  const health = await waitForHealth();
  if (!health.ok) {
    fail(`После отката сайт не отвечает (${health.status})`, `journalctl -u ${SERVICE} -n 50`);
  }
  const state = readState();
  if (state?.previousCommit) {
    writeFileSync(STATE, `${JSON.stringify({ ...state, commit: state.previousCommit, previousCommit: null }, null, 2)}\n`);
  }
  console.log("\n✓ Откат выполнен, сайт отвечает 200");
}

if (ROLLBACK) {
  await rollback();
} else {
  await deploy();
}
