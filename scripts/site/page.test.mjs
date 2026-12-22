/**
 * Проверки сборки страниц: кадры в рамке, цвет с номером, якоря выпусков.
 *
 * Это не тест вёрстки, а защита от поломок, которые уже случались: снимок без
 * рамки растягивался на всю страницу, подпись цвета терялась, а ссылка на
 * выпуск вела в свёрнутый блок.
 */
import { describe, expect, it } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PAGES = path.join(ROOT, "site", "pages");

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

  it("у каждого кадра есть размеры, иначе страница дёргается при загрузке", async () => {
    for (const file of await readdir(PAGES)) {
      const html = await readFile(path.join(PAGES, file), "utf8");
      for (const image of html.match(/<img\b[^>]*>/g) ?? []) {
        expect(image, `${file}: ${image}`).toMatch(/\bwidth="\d+"/);
        expect(image, `${file}: ${image}`).toMatch(/\bheight="\d+"/);
      }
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
        .filter((key) => !allowedKeys.has(key));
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
  "toc",
  "count",
  "readmeFeatures",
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
