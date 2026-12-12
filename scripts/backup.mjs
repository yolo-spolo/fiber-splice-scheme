#!/usr/bin/env node
/**
 * Резервная копия данных и текущей сборки.
 *
 *   npm run backup                     # дамп БД + фото + сборка, проверка и ротация
 *   npm run backup -- --keep 30        # сколько последних наборов хранить (по умолчанию 14)
 *   npm run backup -- --no-build       # без архива .next (так работает таймер)
 *   npm run backup -- --keep-build 3   # сколько архивов сборки хранить (по умолчанию 2)
 *
 * Куда: /root/backups/fiber (или BACKUP_DIR). Каждый запуск создаёт набор
 * с одной меткой времени: db-*.sql.gz, uploads-*.tar.gz, next-build-*.tar.gz.
 * Дамп сразу восстанавливается в одноразовую базу и сверяется по счётчикам —
 * «бэкап, который не проверяли» бэкапом не считается.
 *
 * Контейнер базы по умолчанию — запущенный сервис `db` из `docker compose ps`,
 * поэтому и ручной запуск без переменных попадает в боевую базу. `pg_dump`
 * пишет во временный файл, результат проверяется (непустой, целый, с таблицами
 * приложения), и только потом упаковывается в набор. При любом сбое файлы этой
 * метки удаляются: «валидного на вид» набора без базы остаться не должно.
 *
 * Ежедневный таймер (`deploy/fiber-backup.timer`) запускает его с `--no-build`:
 * сборку всегда можно повторить из исходников, а 57 МБ в сутки — это не то,
 * что стоит хранить ради отката на день назад.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { BackupError, createDumpChecker, resolveDbContainer } from "./lib/backup-dump.mjs";

const ROOT = process.cwd();
const DIR = process.env.BACKUP_DIR ?? "/root/backups/fiber";
const DB_NAME = process.env.BACKUP_DB_NAME ?? "fiber";
const DB_USER = process.env.BACKUP_DB_USER ?? "fiber";
const VERIFY_DB = "fiber_backup_verify";
const keepArg = process.argv.indexOf("--keep");
const KEEP = keepArg > -1 ? Number(process.argv[keepArg + 1]) || 14 : 14;
const keepBuildArg = process.argv.indexOf("--keep-build");
const BUILD_KEEP = keepBuildArg > -1 ? Number(process.argv[keepBuildArg + 1]) || 2 : 2;
const SKIP_BUILD = process.argv.includes("--no-build");

function stamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
}

function sh(command, args, options = {}) {
  return execFileSync(command, args, { encoding: "utf8", ...options });
}

function step(text) {
  console.log(`→ ${text}`);
}

/** Статус контейнера: "running", "exited"… или null, если такого нет. */
function containerState(name) {
  const result = spawnSync("docker", ["inspect", "--format", "{{.State.Status}}", name], {
    encoding: "utf8",
  });
  if (result.status !== 0) return null;
  return result.stdout.trim() || null;
}

/** Вывод `docker compose ps --format json`; пусто, если compose не отвечает. */
function composePs() {
  const result = spawnSync("docker", ["compose", "ps", "--format", "json"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    const hint = (result.stderr ?? "").trim().split("\n")[0];
    console.log(`  docker compose ps недоступен${hint ? `: ${hint}` : ""}`);
    return "";
  }
  return result.stdout ?? "";
}

/** Пропускает поток насквозь, отдавая каждый кусок проверке дампа. */
function throughChecker(checker) {
  return new Transform({
    transform(chunk, _encoding, callback) {
      checker.push(chunk);
      callback(null, chunk);
    },
  });
}

/** Первая непустая строка — для сообщения об ошибке. */
function errorLine(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);
}

/**
 * Дамп базы в gzip-файл набора: `pg_dump` отдаёт stdout, мы сжимаем его на лету
 * и попутно проверяем.
 *
 * Код возврата `pg_dump` и итог проверки решают судьбу файла: раньше код
 * скрывал пайп `| gzip`, и пустой файл на 20 байт выглядел успехом. Пишем
 * в `<файл>.part` и переименовываем только после проверки — так в наборе не
 * появляется файл, который ещё не доказал, что он дамп.
 */
async function dumpToFile(container, file) {
  const partFile = `${file}.part`;
  const chunker = createDumpChecker();

  const child = spawn(
    "docker",
    ["exec", container, "pg_dump", "-U", DB_USER, "-d", DB_NAME, "--no-owner", "--no-privileges"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let stderr = "";
  // `docker exec` иногда пишет свою ошибку (нет такого контейнера, нет pg_dump)
  // в stdout — а stdout у нас дамп. Первые байты потока пригодятся в сообщении.
  let head = "";
  child.stderr.on("data", (chunk) => {
    if (stderr.length < 8192) stderr += chunk.toString("utf8");
  });
  child.stdout.on("data", (chunk) => {
    if (head.length < 512) head += chunk.toString("utf8");
  });

  const closed = once(child, "close");
  try {
    await pipeline(
      child.stdout,
      throughChecker(chunker),
      createGzip({ level: 9 }),
      createWriteStream(partFile),
    );
  } catch (error) {
    rmSync(partFile, { force: true });
    throw new BackupError(
      `не удалось записать дамп из «${container}»: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const [code] = await closed;

  const check = chunker.finish();
  if (code !== 0) {
    rmSync(partFile, { force: true });
    const firstLine = errorLine(stderr) ?? errorLine(head) ?? "без сообщения";
    throw new BackupError(
      `pg_dump в контейнере «${container}» завершился с кодом ${code}: ${firstLine}`,
    );
  }
  if (!check.ok) {
    rmSync(partFile, { force: true });
    throw new BackupError(`дамп из «${container}» не годится: ${check.reason}`);
  }
  renameSync(partFile, file);
}

const label = stamp();
mkdirSync(DIR, { recursive: true });

const dbFile = path.join(DIR, `db-${label}.sql.gz`);
const uploadsFile = path.join(DIR, `uploads-${label}.tar.gz`);
const buildFile = path.join(DIR, `next-build-${label}.tar.gz`);
/** Что этот запуск успел создать: при сбое удаляем, чтобы не оставалось полнабора. */
const created = [];

step("какой контейнер базы");
let DB_CONTAINER;
let containerSource;
try {
  ({ container: DB_CONTAINER, source: containerSource } = resolveDbContainer({
    explicit: process.env.BACKUP_DB_CONTAINER,
    composePs: composePs(),
    inspect: containerState,
  }));
} catch (error) {
  // Внятное сообщение вместо стека: этот скрипт читает человек из журнала.
  console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
console.log(`  ${DB_CONTAINER} — ${containerSource}`);

try {
  step("дамп базы");
  await dumpToFile(DB_CONTAINER, dbFile);
  created.push(dbFile);
  const size = statSync(dbFile).size;
  console.log(`  db-${label}.sql.gz — ${(size / 1024).toFixed(1)} КБ, дамп целый, таблицы на месте`);

  step("фото муфт");
  const uploadsDir = path.resolve(ROOT, process.env.UPLOAD_DIR ?? "./data/uploads");
  if (existsSync(uploadsDir)) {
    sh("tar", ["-czf", uploadsFile, "-C", path.dirname(uploadsDir), path.basename(uploadsDir)]);
    created.push(uploadsFile);
  } else {
    console.log(`  ${uploadsDir} нет — архив фото пропущен`);
  }

  step("проверка: восстановление во временную базу");
  sh("docker", ["exec", DB_CONTAINER, "dropdb", "-U", DB_USER, "--force", "--if-exists", VERIFY_DB]);
  sh("docker", ["exec", DB_CONTAINER, "createdb", "-U", DB_USER, VERIFY_DB]);
  try {
    execFileSync("bash", [
      "-c",
      `gunzip -c "${dbFile}" | docker exec -i ${DB_CONTAINER} psql -q -U ${DB_USER} -d ${VERIFY_DB} > /dev/null`,
    ]);

    const counts = (database) =>
      sh("docker", [
        "exec",
        DB_CONTAINER,
        "psql",
        "-U",
        DB_USER,
        "-d",
        database,
        "-tAc",
        `select (select count(*) from "Project") || '/' || (select count(*) from "Closure") || '/' ||
                (select count(*) from "Cable") || '/' || (select count(*) from "Fiber") || '/' ||
                (select count(*) from "Splice") || '/' || (select count(*) from "Photo")`,
      ]).trim();

    const live = counts(DB_NAME);
    const restored = counts(VERIFY_DB);
    if (live !== restored) {
      throw new BackupError(`дамп не совпал с базой: было ${live}, восстановлено ${restored}`);
    }
    console.log(`  объекты/муфты/кабели/волокна/сварки/фото: ${restored} — совпадает`);
  } finally {
    sh("docker", ["exec", DB_CONTAINER, "dropdb", "-U", DB_USER, "--force", "--if-exists", VERIFY_DB]);
  }
} catch (error) {
  console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
  for (const file of created) {
    rmSync(file, { force: true });
  }
  console.error(
    created.length > 0
      ? `✗ набор ${label} удалён целиком — неполных наборов не осталось`
      : `✗ набор ${label} не создан — файлов в ${DIR} нет`,
  );
  process.exit(1);
}

if (SKIP_BUILD) {
  console.log("→ сборка .next: пропущена (--no-build)");
} else {
  step("текущая сборка .next");
  const buildDir = path.join(ROOT, ".next");
  if (existsSync(buildDir)) {
    sh("tar", ["-czf", buildFile, "-C", ROOT, ".next"]);
  } else {
    console.log("  .next нет — архив сборки пропущен");
  }
}

step(`ротация: оставляю последние ${KEEP} наборов`);
const labels = [
  ...new Set(
    readdirSync(DIR)
      .map((name) => name.match(/^(?:db|uploads|next-build)-(.+)\.(?:sql\.gz|tar\.gz)$/)?.[1])
      .filter(Boolean),
  ),
].sort();
for (const old of labels.slice(0, Math.max(0, labels.length - KEEP))) {
  for (const prefix of ["db", "uploads", "next-build"]) {
    for (const suffix of ["sql.gz", "tar.gz"]) {
      const file = path.join(DIR, `${prefix}-${old}.${suffix}`);
      if (existsSync(file)) rmSync(file);
    }
  }
}

// Архивы сборки — отдельная политика: они большие, а нужны редко.
const builds = readdirSync(DIR)
  .map((name) => name.match(/^next-build-(.+)\.tar\.gz$/)?.[1])
  .filter(Boolean)
  .sort();
const staleBuilds = builds.slice(0, Math.max(0, builds.length - BUILD_KEEP));
if (staleBuilds.length > 0) {
  console.log(`→ сборки: оставляю последние ${BUILD_KEEP}, удаляю ${staleBuilds.length}`);
  for (const old of staleBuilds) rmSync(path.join(DIR, `next-build-${old}.tar.gz`));
}

console.log("\nГотово:");
for (const name of readdirSync(DIR).filter((n) => n.includes(label)).sort()) {
  // Маленький дамп показываем в килобайтах: «0.0 МБ» у базы выглядит как
  // пустышка, а именно этого мы и избегаем.
  const bytes = statSync(path.join(DIR, name)).size;
  const size = bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} КБ` : `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
  console.log(`  ${name} — ${size}`);
}
const allLabels = [
  ...new Set(
    readdirSync(DIR)
      .map((name) => name.match(/^(?:db|uploads|next-build)-(.+)\.(?:sql\.gz|tar\.gz)$/)?.[1])
      .filter(Boolean),
  ),
].sort();
console.log(`  каталог: ${DIR}`);
console.log(`  наборов всего: ${allLabels.length}, свежий: ${allLabels.at(-1) ?? "—"}`);
