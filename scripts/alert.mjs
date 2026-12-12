#!/usr/bin/env node
/**
 * Оповещение о падении сайта: задача в GitHub Issues проекта.
 *
 *   node scripts/alert.mjs            # сайт упал — открыть задачу (идемпотентно)
 *   node scripts/alert.mjs --resolve  # снова отвечает — закрыть открытую задачу
 *   node scripts/alert.mjs --dry-run  # показать, что было бы сделано
 *
 * Установка бывает двух видов, и скрипт сам понимает, о какой речь:
 *
 *   compose  — в каталоге есть compose-файл и работает docker; в задачу идут
 *              `docker compose ps`, логи app и db (это боевая установка);
 *   systemd  — иначе; в задачу идёт `systemctl show fiber` и /var/log/fiber.log
 *              (установка без Docker, образец `deploy/fiber.service`).
 *
 * Выбор можно задать явно: ALERT_MODE=compose|systemd. Гадать по пустому
 * `docker compose ps` нельзя: если контейнеры удалили, вывод пуст, а это как
 * раз тот случай, о котором надо кричать.
 *
 * Почему GitHub, а не почта или Telegram. В проекте нет ни SMTP, ни бота:
 * единственный канал, которым он уже пользуется каждый день, — задачи GitHub
 * (`docs/agents/issue-tracker.md`), и они видны владельцу на телефоне. Заводить
 * ради этого новый сервис с ключом — лишний компонент в боевом пути.
 *
 * Кто вызывает: таймер `fiber-watch.timer` через `scripts/watch.mjs` (compose)
 * и systemd по `OnFailure=fiber-alert.service` (без Docker). До 2026-12-12
 * службы падали в цикле перезапусков 2300 раз и четыре часа никто об этом не
 * знал — журнал никто не читает, пока сайт не откроют.
 *
 * Метка `fiber-down` — признак открытого оповещения. Задача одна: повторное
 * падение до починки дописывает комментарий, а не заводит вторую. Закрывает
 * её `--resolve`: его зовёт восстановление (watch.mjs) и успешная выкладка.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const DRY_RUN = process.argv.includes("--dry-run");
const RESOLVE = process.argv.includes("--resolve");
const REPO = process.env.ALERT_REPO ?? "yolo-spolo/fiber-splice-scheme";
const LABEL = process.env.ALERT_LABEL ?? "fiber-down";
const TOKEN_PATH = process.env.ALERT_TOKEN_PATH ?? "/root/.github-token";
const reasonArg = process.argv.indexOf("--reason");
const REASON = process.env.ALERT_REASON ?? (reasonArg > -1 ? process.argv[reasonArg + 1] : "") ?? "";

function token() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  if (existsSync(TOKEN_PATH)) return readFileSync(TOKEN_PATH, "utf8").trim();
  return "";
}

async function api(method, route, body) {
  const response = await fetch(`https://api.github.com/repos/${REPO}${route}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token()}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(`${method} ${route} → HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  return response.status === 204 ? null : response.json();
}

/** Открытые задачи с меткой оповещения. */
async function openAlerts() {
  const issues = await api("GET", `/issues?labels=${encodeURIComponent(LABEL)}&state=open&per_page=10`);
  return issues.filter((issue) => !issue.pull_request);
}

function run(command, args, timeout = 20_000) {
  return execFileSync(command, args, { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
}

/** compose-установка: compose-файл рядом и docker отвечает. */
function isCompose() {
  if (process.env.ALERT_MODE === "compose") return true;
  if (process.env.ALERT_MODE === "systemd") return false;
  if (!existsSync("compose.yaml") && !existsSync("docker-compose.yml")) return false;
  try {
    run("docker", ["compose", "ps", "-q"], 15_000);
    return true;
  } catch {
    return false;
  }
}

function stamp() {
  return new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function commit() {
  try {
    return run("git", ["rev-parse", "--short", "HEAD"]);
  } catch {
    return "неизвестен";
  }
}

function fence(title, text) {
  return `\n${title}\n\n\`\`\`\n${text || "(пусто)"}\n\`\`\``;
}

function composeSummary() {
  const lines = [];
  const ps = `docker compose ps -a`;
  try {
    const table = run("docker", ["compose", "ps", "-a", "--format", "{{.Service}}\t{{.State}}\t{{.Health}}\t{{.Status}}"], 20_000);
    lines.push(fence(ps, table));
  } catch (error) {
    lines.push(fence(ps, `не удался: ${error.message}`));
  }
  for (const service of ["app", "db"]) {
    try {
      lines.push(fence(`docker compose logs --tail 40 ${service}`, run("docker", ["compose", "logs", "--no-color", "--tail", "40", service], 30_000)));
    } catch (error) {
      lines.push(fence(`docker compose logs ${service}`, `не удались: ${error.message}`));
    }
  }
  return lines.join("\n");
}

function systemdSummary() {
  const lines = [];
  try {
    lines.push(run("systemctl", ["show", "fiber", "-p", "NRestarts", "-p", "ActiveState", "-p", "SubState"]).replace(/\n/g, ", "));
  } catch {
    lines.push("systemctl show fiber недоступен");
  }
  try {
    const log = readFileSync("/var/log/fiber.log", "utf8").trimEnd().split("\n").slice(-15).join("\n");
    if (log) lines.push(fence("Последние строки /var/log/fiber.log", log));
  } catch {
    lines.push("/var/log/fiber.log недоступен");
  }
  return lines.join("\n");
}

/** Повод и состояние — то, по чему задачу можно читать, не заходя на сервер. */
function serviceSummary() {
  const compose = isCompose();
  const head = [
    `Проверка: ${REASON || "ручной запуск"} · ${stamp()}`,
    `Способ установки: ${compose ? "docker compose" : "systemd"}`,
    `Коммит: ${commit()}`,
  ].join("\n");
  return `${head}\n${compose ? composeSummary() : systemdSummary()}`;
}

function ensureLabel() {
  try {
    execFileSync("gh", ["label", "create", LABEL, "--repo", REPO, "--description", "Сайт лежит: служба fiber не поднимается"], {
      stdio: "ignore",
      env: { ...process.env, GH_TOKEN: token() },
    });
  } catch {
    // Метка уже есть — это нормальный исходник; прочие ошибки всплывут ниже.
  }
}

async function alert() {
  const compose = isCompose();
  const existing = await openAlerts();
  const body = serviceSummary();
  const title = compose
    ? "Сайт не отвечает: контейнеры app/db не в порядке"
    : "Сайт не отвечает: служба fiber не поднимается";
  if (existing.length > 0) {
    const issue = existing[0];
    if (DRY_RUN) return console.log(`dry-run: комментарий к #${issue.number}\n\n${body}`);
    await api("POST", `/issues/${issue.number}/comments`, { body: `Сайт упал снова.\n\n${body}` });
    return console.log(`✓ Оповещение уже открыто: #${issue.number}, дописан комментарий`);
  }
  if (DRY_RUN) return console.log(`dry-run: новая задача «${title}» с меткой ${LABEL}\n\n${body}`);
  ensureLabel();
  const issue = await api("POST", "/issues", {
    title,
    body: compose
      ? `Сайт на http://fiber.quota.ovh:4325 не отвечает: контейнеры \`app\`/\`db\` не в состоянии healthy или \`GET /login\` не отдаёт 200.\n\n${body}\n\nПочинка: \`cd /root/fiber && docker compose ps\`, затем \`docker compose up -d\`. Задача закроется сама, когда проверка пройдёт (\`node scripts/watch.mjs\`).`
      : `Служба \`fiber\` перестала отвечать и не восстановилась сама: systemd упёрся в лимит перезапусков.\n\n${body}\n\nВыкладка: \`npm run deploy\` после починки. Задача закроется сама при успешной выкладке.`,
    labels: [LABEL],
  });
  console.log(`✓ Открыта задача #${issue.number}: ${issue.html_url}`);
}

async function resolve() {
  const existing = await openAlerts();
  if (existing.length === 0) return console.log("  открытых оповещений нет");
  for (const issue of existing) {
    if (DRY_RUN) {
      console.log(`dry-run: закрыл бы #${issue.number}`);
      continue;
    }
    await api("POST", `/issues/${issue.number}/comments`, { body: `Сайт снова отвечает: проверка прошла (${REASON || "ручной запуск"}).` });
    await api("PATCH", `/issues/${issue.number}`, { state: "closed", state_reason: "completed" });
    console.log(`✓ Закрыто оповещение #${issue.number}`);
  }
}

if (!token() && !DRY_RUN) {
  console.error("✗ Нет токена GitHub: положите его в /root/.github-token или задайте GITHUB_TOKEN");
  process.exit(1);
}

try {
  await (RESOLVE ? resolve() : alert());
} catch (error) {
  console.error(`✗ Оповещение не отправлено: ${error.message}`);
  process.exit(1);
}
