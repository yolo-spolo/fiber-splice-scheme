/**
 * Проверки страниц сайта: кадры в рамке и с настоящими размерами, разметка
 * макета сварок.
 *
 * Это не тест вёрстки, а защита от поломок, которые уже случались: снимок без
 * рамки растягивался на всю страницу, а размеры кадра в разметке расходились
 * с файлом (900×1666 против настоящих 900×1609) — страница дёргалась при
 * загрузке. Поэтому числа для width/height приходят из scripts/site/shots.mjs,
 * и тест сверяет разметку с ним, а не просто наличие атрибутов.
 */
import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { SHOTS, shotKey } from "./shots.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PAGES = path.join(ROOT, "site", "pages");
const run = promisify(execFile);

async function readPage(name) {
  return readFile(path.join(PAGES, `${name}.html`), "utf8");
}

describe("страницы сайта", () => {
  it("каждый кадр лежит в рамке с пропорцией", async () => {
    // Без .frame у картинки нет ни aspect-ratio, ни object-fit — она
    // растягивается на ширину колонки и ломает страницу.
    for (const file of await readdir(PAGES)) {
      const html = await readFile(path.join(PAGES, file), "utf8");
      const images = [...html.matchAll(/<img\b[^>]*>/g)].map((match) => match[0]);
      for (const image of images) {
        const index = html.indexOf(image);
        const before = html.slice(Math.max(0, index - 400), index);
        expect(before, `${file}: ${image}`).toContain('class="frame"');
      }
    }
  });

  it("у каждого кадра есть оба размера, иначе страница дёргается при загрузке", async () => {
    // Значение — число или подстановка из реестра кадров, но не пустое место.
    const value = String.raw`(?:\d+|\{\{\s*shot_[a-z0-9_]+\s*\}\})`;
    const width = new RegExp(String.raw`\bwidth="${value}"`);
    const height = new RegExp(String.raw`\bheight="${value}"`);
    for (const file of await readdir(PAGES)) {
      const html = await readFile(path.join(PAGES, file), "utf8");
      for (const image of html.match(/<img\b[^>]*>/g) ?? []) {
        expect(image, `${file}: ${image}`).toMatch(width);
        expect(image, `${file}: ${image}`).toMatch(height);
      }
    }
  });

  it("размеры кадров в разметке берутся из реестра, а не вписаны числом", async () => {
    // Раньше width/height были числами, и 900×1666 на странице документа
    // против 900×1609 в файле проходило молча. Теперь числа подставляет
    // сборка по реестру, а в разметке стоят только подстановки.
    const files = new Set(SHOTS.map((shot) => shot.file));
    for (const file of await readdir(PAGES)) {
      const html = await readFile(path.join(PAGES, file), "utf8");
      for (const image of html.match(/<img\b[^>]*>/g) ?? []) {
        const name = /\/shots\/([^"]+)"/.exec(image)?.[1];
        if (!name) continue;
        expect(files.has(name), `${file}: кадр ${name} отсутствует в реестре`).toBe(true);
        expect(image, `${file}: ${image}`).toContain(`width="{{${shotKey(name)}_width}}"`);
        expect(image, `${file}: ${image}`).toContain(`height="{{${shotKey(name)}_height}}"`);
      }
    }
  });

  it("в реестре нет кадров, которых нет на диске", async () => {
    // Реестр — общий для сборки и съёмки: кадр без файла должен падать здесь,
    // а не на выкладке.
    for (const shot of SHOTS) {
      await expect(readFile(path.join(ROOT, "docs", "screenshots", shot.file))).resolves.toBeTruthy();
    }
  });

  it("у картинок есть alt", async () => {
    for (const file of await readdir(PAGES)) {
      const html = await readFile(path.join(PAGES, file), "utf8");
      for (const image of html.match(/<img\b[^>]*>/g) ?? []) {
        expect(image, `${file}: ${image}`).toMatch(/\balt="[^"]+"/);
      }
    }
  });

  it("на страницах нет забытых подстановок", async () => {
    for (const file of await readdir(PAGES)) {
      const html = await readFile(path.join(PAGES, file), "utf8");
      const leftovers = [...html.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)]
        .map((match) => match[1])
        // Размеры кадров сборка составляет на весь реестр: одно правило на все.
        .filter((key) => !allowedKeys.has(key) && !/^shot_[a-z0-9_]+_(width|height)$/.test(key));
      expect(leftovers, file).toEqual([]);
    }
  });

  it("в макете главной есть макет сварок и переключатели цветов", async () => {
    const html = await readPage("index");
    expect(html).toContain("data-demo");
    expect(html).toContain('data-scheme="TIA598"');
    expect(html).toContain('data-scheme="DIN"');
    expect(html).toContain('data-scheme="ALL_WHITE"');
    // Обе дюжины — две кнопки: полоса включается только по нажатой.
    expect(html).toContain('data-striped="false"');
    expect(html).toContain('data-striped="true"');
  });

  it("страница установки берёт команды и таблицы из README, а не из макета", async () => {
    const html = await readPage("install");
    expect(html).toContain("{{readmeInstall}}");
    expect(html).toContain("{{readmeUpdate}}");
    expect(html).not.toContain("docker compose pull");
    expect(html).not.toContain("IMAGE_TAG=");
  });

  it("собранная страница установки содержит разделы из README", async () => {
    const out = await mkdtemp(path.join(tmpdir(), "site-install-"));
    try {
      await run(process.execPath, [path.join(ROOT, "scripts", "site", "build.mjs"), "--out", out]);
      const html = await readFile(path.join(out, "install.html"), "utf8");
      expect(html).toContain("curl -LO");
      expect(html).toContain("fiber-splice-scheme_appdata");
      expect(html).toContain("APP_PORT");
      expect(html).toContain("IMAGE_TAG=&lt;прежняя версия&gt;");
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 30000);
});

/** Подстановки, которые сборка заполняет позже: контракт шаблона. */
const allowedKeys = new Set([
  "base",
  "version",
  "siteUrl",
  "nav_features",
  "nav_install",
  "nav_updates",
  "nav_document",
  "content",
  "releases",
  "recentReleases",
  "toc",
  "count",
  "readmeFeatures",
  "readmeInstall",
  "readmeUpdate",
  "readmeBackup",
  "readmePassword",
  "readmeRemove",
  "readmeSecurity",
  "body",
  "title",
  "summary",
  "prev",
  "next",
]);
