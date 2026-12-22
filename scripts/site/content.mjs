/**
 * Источники контента сайта: CHANGELOG.md, README.md и docs/*.md.
 *
 * Сайт не переписывает установку и историю версий руками: он разбирает те же
 * файлы, что читают в репозитории. Поэтому страница «Установка» не может
 * разойтись с README, а «Обновления» — с CHANGELOG.
 *
 * Разбор нарочно простой: проект пишет CHANGELOG по Keep a Changelog, а README
 * делится заголовками второго уровня. Полный markdown-парсер здесь не нужен —
 * границы разделов ищутся построчно, а текст в HTML переводит build.mjs.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");

async function read(relative) {
  return readFile(path.join(ROOT, relative), "utf8");
}

/** Заголовки «## …» делят README на разделы: по ним собираются блоки сайта. */
export function sections(markdown) {
  const result = new Map();
  let title = null;
  let buffer = [];

  const flush = () => {
    if (title) result.set(title, buffer.join("\n").trim());
  };

  for (const line of markdown.split("\n")) {
    const h2 = /^##\s+(.*)$/.exec(line);
    if (h2) {
      flush();
      // «## 🚀 Установка» → «Установка»: эмодзи в якоре и подписи не нужны.
      title = h2[1].replace(/^[^\p{L}\p{N}]+/u, "").trim();
      buffer = [];
      continue;
    }
    if (title) buffer.push(line);
  }
  flush();
  return result;
}

/**
 * Разбор CHANGELOG по Keep a Changelog.
 *
 * Версия и дата берутся из заголовка «## [0.10.1] — 2026-12-22». Текст до
 * первого подраздела — описание выпуска; «### Добавлено» и соседние разделы
 * сохраняются как есть, их и печатает страница обновлений.
 */
export function parseChangelog(markdown) {
  const releases = [];
  let current = null;
  let part = null;

  const flushPart = () => {
    if (!current || !part) return;
    current.parts.push({ title: part.title, body: part.body.join("\n").trim() });
    part = null;
  };

  for (const line of markdown.split("\n")) {
    const release = /^##\s+\[([^\]]+)\](?:\s+—\s+(\S+))?\s*$/.exec(line);
    if (release) {
      flushPart();
      current = { version: release[1], date: release[2] ?? null, summary: [], parts: [] };
      releases.push(current);
      continue;
    }
    if (!current) continue;

    const sub = /^###\s+(.*)$/.exec(line);
    if (sub) {
      flushPart();
      part = { title: sub[1].trim(), body: [] };
      continue;
    }

    if (part) part.body.push(line);
    else current.summary.push(line);
  }
  flushPart();

  return releases.map((release) => ({
    version: release.version,
    date: release.date,
    released: release.date !== null,
    summary: release.summary.join("\n").trim(),
    parts: release.parts,
  }));
}

/** Только выпущенные версии: «Не выпущено» на сайте не показывается. */
export function publishedReleases(releases) {
  return releases.filter((release) => release.released);
}

/** Заголовок первого уровня: по нему подписывается страница документации. */
export function firstHeading(markdown, fallback) {
  const heading = /^#\s+(.*)$/m.exec(markdown);
  return heading ? heading[1].trim() : fallback;
}

export const DOC_PAGES = [
  { slug: "https", file: "https", summary: "Свой домен и HTTPS: готовый комплект с Caddy." },
  { slug: "backup", file: "backup", summary: "Копия по таймеру, хранение и проверка." },
  { slug: "monitoring", file: "monitoring", summary: "Оповещение, если сайт упал." },
  { slug: "systemd", file: "systemd", summary: "Запасной способ без Docker." },
  { slug: "development", file: "development", summary: "Установка из исходников, тесты, образ." },
];

export async function loadContent() {
  const [readme, changelog, pkg] = await Promise.all([
    read("README.md"),
    read("CHANGELOG.md"),
    read("package.json").then((raw) => JSON.parse(raw)),
  ]);

  const docs = [];
  for (const page of DOC_PAGES) {
    const markdown = await read(`docs/${page.file}.md`);
    docs.push({
      ...page,
      title: firstHeading(markdown, page.slug),
      markdown,
    });
  }

  const releases = parseChangelog(changelog);

  return {
    readme,
    readmeSections: sections(readme),
    releases,
    published: publishedReleases(releases),
    docs,
    version: pkg.version,
  };
}
