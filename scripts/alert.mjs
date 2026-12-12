#!/usr/bin/env node
/**
 * Оповещение о падении службы: задача в GitHub Issues проекта.
 *
 *   node scripts/alert.mjs            # служба упала — открыть задачу (идемпотентно)
 *   node scripts/alert.mjs --resolve  # снова отвечает — закрыть открытую задачу
 *   node scripts/alert.mjs --dry-run  # показать, что было бы сделано
 *
 * Почему GitHub, а не почта или Telegram. В проекте нет ни SMTP, ни бота:
 * единственный канал, которым он уже пользуется каждый день, — задачи GitHub
 * (`docs/agents/issue-tracker.md`), и они видны владельцу на телефоне. Заводить
 * ради этого новый сервис с ключом — лишний компонент в боевом пути.
 *
 * Вызывает systemd: `OnFailure=fiber-alert.service` в `deploy/fiber.service`.
 * До 2026-12-12 службы падали в цикле перезапусков 2300 раз и четыре часа
 * никто об этом не знал — журнал никто не читает, пока сайт не откроют.
 *
 * Метка `fiber-down` — признак открытого оповещения. Задача одна: повторное
 * падение до починки дописывает комментарий, а не заводит вторую. Закрывает
 * её `--resolve`, его запускает успешная выкладка.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const DRY_RUN = process.argv.includes("--dry-run");
const RESOLVE = process.argv.includes("--resolve");
const REPO = process.env.ALERT_REPO ?? "yolo-spolo/fiber-splice-scheme";
const LABEL = process.env.ALERT_LABEL ?? "fiber-down";
const TOKEN_PATH = process.env.ALERT_TOKEN_PATH ?? "/root/.github-token";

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

/** Строки из журнала: в задаче нужен повод, а не только факт. */
function serviceSummary() {
  const lines = [];
  try {
    const show = execFileSync("systemctl", ["show", "fiber", "-p", "NRestarts", "-p", "ActiveState", "-p", "SubState"], {
      encoding: "utf8",
    });
    lines.push(show.trim().replace(/\n/g, ", "));
  } catch {
    lines.push("systemctl show fiber недоступен");
  }
  try {
    lines.push(`commit ${execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim()}`);
  } catch {
    lines.push("commit неизвестен");
  }
  try {
    const log = readFileSync("/var/log/fiber.log", "utf8").trimEnd().split("\n").slice(-15).join("\n");
    if (log) lines.push(`\nПоследние строки /var/log/fiber.log:\n\n\`\`\`\n${log}\n\`\`\``);
  } catch {
    lines.push("/var/log/fiber.log недоступен");
  }
  return lines.join("\n");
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
  const existing = await openAlerts();
  const body = serviceSummary();
  if (existing.length > 0) {
    const issue = existing[0];
    if (DRY_RUN) return console.log(`dry-run: комментарий к #${issue.number}`);
    await api("POST", `/issues/${issue.number}/comments`, { body: `Служба упала снова.\n\n${body}` });
    return console.log(`✓ Оповещение уже открыто: #${issue.number}, дописан комментарий`);
  }
  if (DRY_RUN) return console.log(`dry-run: новая задача с меткой ${LABEL}`);
  ensureLabel();
  const issue = await api("POST", "/issues", {
    title: "Сайт не отвечает: служба fiber не поднимается",
    body: `Служба \`fiber\` перестала отвечать и не восстановилась сама: systemd упёрся в лимит перезапусков.\n\n${body}\n\nВыкладка: \`npm run deploy\` после починки. Задача закроется сама при успешной выкладке.`,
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
    await api("POST", `/issues/${issue.number}/comments`, { body: "Сайт снова отвечает: выкладка прошла проверку `/login`." });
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
