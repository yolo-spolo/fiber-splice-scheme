#!/usr/bin/env node
/**
 * Проверка боевой compose-установки по таймеру: сайт жив или лежит.
 *
 *   node scripts/watch.mjs            # проверить и оповестить (так идёт таймер)
 *   node scripts/watch.mjs --dry-run  # только сказать, что было бы отправлено
 *   node scripts/watch.mjs --quiet    # тишина, когда всё хорошо (для таймера)
 *
 * Что проверяется:
 *   1. контейнеры `app` и `db` в состоянии running и healthy (`docker compose ps -a`);
 *   2. `GET /login` отвечает 2xx/3xx — на случай, когда healthcheck врёт.
 *
 * Провал хотя бы одной проверки — `scripts/alert.mjs` открывает или дополняет
 * задачу `fiber-down`. Успех — `scripts/alert.mjs --resolve` закрывает её.
 * Так задача есть ровно пока сайт лежит, и почту с телефоном никто не читает
 * вручную.
 *
 * Запуск: `fiber-watch.timer` → `fiber-watch.service` (oneshot) каждые пять
 * минут. Журнал — /var/log/fiber-watch.log. Без Docker не нужен: там о падении
 * сообщает `OnFailure=fiber-alert.service`.
 *
 * Зависимостей нет: node, docker и `alert.mjs` рядом.
 */
import { execFileSync } from "node:child_process";

const DRY_RUN = process.argv.includes("--dry-run");
const QUIET = process.argv.includes("--quiet");
const URL = process.env.WATCH_URL ?? "http://127.0.0.1:4325/login";
const SERVICES = (process.env.WATCH_SERVICES ?? "app,db").split(",").map((s) => s.trim()).filter(Boolean);
const TIMEOUT = Number(process.env.WATCH_TIMEOUT_MS ?? 10_000);

function log(text) {
  console.log(`[${new Date().toISOString()}] ${text}`);
}

function compose(args, timeout = 20_000) {
  return execFileSync("docker", ["compose", ...args], {
    encoding: "utf8",
    timeout,
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();
}

/** Состояние сервисов, включая остановленные: `app: running/healthy`. */
function services() {
  try {
    // `-a` обязателен: без него `docker compose ps` просто не показывает
    // остановленный контейнер, и падение читалось бы как «контейнера нет».
    const out = compose(["ps", "-a", "--format", "json"]);
    const rows = out
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    return rows.map((row) => ({
      service: row.Service,
      state: row.State,
      health: row.Health || "",
      status: row.Status,
    }));
  } catch (error) {
    return { error: error.message };
  }
}

/** `/login` — 2xx/3xx значит приложение отвечает (`/setup` на пустой базе — 307). */
async function http() {
  try {
    const response = await fetch(URL, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT) });
    return { status: response.status, ok: response.status >= 200 && response.status < 400 };
  } catch (error) {
    return { status: 0, ok: false, error: error.message };
  }
}

function callAlert(args) {
  const argv = ["scripts/alert.mjs", ...args];
  if (DRY_RUN) argv.push("--dry-run");
  return execFileSync(process.execPath, argv, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
}

const problems = [];
const state = services();
if (state.error) {
  problems.push(`docker compose ps не удался: ${state.error}`);
} else {
  for (const service of SERVICES) {
    const row = state.find((item) => item.service === service);
    if (!row) problems.push(`${service}: контейнера нет`);
    else if (row.state !== "running") problems.push(`${service}: ${row.state}${row.health ? `/${row.health}` : ""}`);
    else if (row.health && row.health !== "healthy") problems.push(`${service}: ${row.state}/${row.health}`);
  }
}

const response = await http();
if (!response.ok) problems.push(`GET ${URL} → ${response.status || "нет ответа"}${response.error ? ` (${response.error})` : ""}`);

if (problems.length === 0) {
  if (!QUIET || DRY_RUN) log(`✓ сайт жив: ${SERVICES.join(", ")} healthy, ${URL} → ${response.status}`);
  // Задача закрывается только если она открыта: лишний запрос к GitHub раз в
  // пять минут не нужен, поэтому `--resolve` идемпотентен и дёшев.
  try {
    const out = callAlert(["--resolve", "--reason", "проверка watch.mjs прошла"]);
    if (out && !QUIET) log(out);
  } catch (error) {
    log(`✗ закрыть задачу не удалось: ${error.message}`);
    process.exitCode = 1;
  }
} else {
  const reason = problems.join("; ");
  log(`✗ сайт лежит: ${reason}`);
  try {
    const out = callAlert(["--reason", reason]);
    if (out) log(out);
  } catch (error) {
    log(`✗ оповестить не удалось: ${error.message}`);
    process.exitCode = 1;
  }
}
