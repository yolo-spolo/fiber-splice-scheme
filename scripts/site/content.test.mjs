/**
 * Проверки разбора CHANGELOG и README.
 *
 * Сайт печатает обновления из CHANGELOG.md, поэтому ошибка разбора — это
 * неверная история версий на публичной странице. Тесты держат контракт:
 * все выпуски на месте, у каждого дата, «Не выпущено» на сайт не попадает.
 */
import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseChangelog, publishedReleases, sections } from "./content.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("CHANGELOG", () => {
  it("разбирает каждый выпуск с версией и датой", async () => {
    const markdown = await readFile(path.join(ROOT, "CHANGELOG.md"), "utf8");
    const releases = parseChangelog(markdown);
    const headings = markdown.match(/^## \[[^\]]+\]/gm) ?? [];

    expect(releases).toHaveLength(headings.length);
    for (const release of releases) {
      expect(release.version).toMatch(/^\d+\.\d+\.\d+$|^Не выпущено$/);
    }
  });

  it("дата есть у всех выпущенных версий и совпадает с заголовком", async () => {
    const markdown = await readFile(path.join(ROOT, "CHANGELOG.md"), "utf8");
    const releases = parseChangelog(markdown);
    const published = publishedReleases(releases);

    expect(published.length).toBeGreaterThan(10);
    for (const release of published) {
      expect(release.date, release.version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(markdown).toContain(`## [${release.version}] — ${release.date}`);
    }
  });

  it("«Не выпущено» не показывается на сайте", async () => {
    const markdown = await readFile(path.join(ROOT, "CHANGELOG.md"), "utf8");
    const published = publishedReleases(parseChangelog(markdown));
    expect(published.map((release) => release.version)).not.toContain("Не выпущено");
  });

  it("у выпуска сохраняются разделы «Добавлено», «Исправлено» и соседние", async () => {
    const markdown = await readFile(path.join(ROOT, "CHANGELOG.md"), "utf8");
    const [latest] = publishedReleases(parseChangelog(markdown));
    expect(latest.parts.length).toBeGreaterThan(0);
    expect(latest.parts[0].title).toBeTruthy();
    expect(latest.parts[0].body.length).toBeGreaterThan(0);
  });
});

describe("README", () => {
  it("делится на разделы, нужные страницам сайта", async () => {
    const markdown = await readFile(path.join(ROOT, "README.md"), "utf8");
    const readme = sections(markdown);

    for (const title of [
      "Возможности",
      "Установка",
      "Обновление",
      "Бэкап и восстановление",
      "Забыли пароль",
      "Удаление",
      "Безопасность",
    ]) {
      expect(readme.has(title), `раздел «${title}»`).toBe(true);
    }
  });
});
