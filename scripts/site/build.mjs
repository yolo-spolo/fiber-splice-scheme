/**
 * Сборка сайта проекта: HTML из site/, кадры, лента и карта сайта.
 *
 *   npm run site          собрать в site-dist и открыть предпросмотр на 3101
 *   npm run site:check    собрать и проверить внутренние ссылки
 *   node scripts/site/build.mjs --out <каталог>
 *
 * Сайт статический и кладётся на GitHub Pages в подкаталог /fiber-splice-scheme/,
 * поэтому у каждой ссылки есть префикс {{base}}: на Pages это имя репозитория,
 * локально — пустая строка. Ссылки получаются от корня подкаталога и работают
 * в обоих случаях; checkLinks проверяет их и без префикса, и с ним.
 *
 * Установка и обновления не пишутся здесь руками: они собираются из README.md
 * и CHANGELOG.md (scripts/site/content.mjs). Кадры и их пропорции — в
 * scripts/site/shots.mjs: оттуда же приходят width/height для разметки.
 */
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { loadContent } from "./content.mjs";
import { fill, navMarkup } from "./template.mjs";
import { escapeXml, plain, renderMarkdown } from "./markdown.mjs";
import { RATIOS, SHOTS, SIZES, isTall, shotKey } from "./shots.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SITE = path.join(ROOT, "site");

/** Подкаталог на GitHub Pages. Пусто — сайт в корне (локальный предпросмотр). */
const BASE = (process.env.SITE_BASE ?? "").replace(/\/$/, "");

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const OUT = path.resolve(ROOT, arg("out") ?? "site-dist");
/** Публичный адрес сайта: один дефолт на сборку и шаблоны. */
const DEFAULT_SITE_URL = "https://yolo-spolo.github.io/fiber-splice-scheme";
const CHECK_LINKS = process.argv.includes("--check");

/* ── Кадры ─────────────────────────────────────────────────────────────── */

/** Размеры записанных кадров: из них собираются width/height в разметке. */
let shotSizes = new Map();

async function buildShots() {
  const from = path.join(ROOT, "docs", "screenshots");
  const to = path.join(OUT, "shots");
  await mkdir(to, { recursive: true });

  const report = [];
  for (const shot of SHOTS) {
    const source = path.join(from, shot.file);
    const size = SIZES[shot.type];

    const pipeline = sharp(source);
    if (isTall(shot)) {
      // Длинный лист: ширина фиксирована, высота по его собственной пропорции.
      await pipeline.resize({ width: size.width, withoutEnlargement: true }).png({ compressionLevel: 9 }).toFile(path.join(to, shot.file));
    } else {
      // Интерфейс обрезается по центру сверху: шапка страницы важнее подвала.
      await pipeline
        .resize(size.width, size.height, { fit: "cover", position: "top" })
        .png({ compressionLevel: 9 })
        .toFile(path.join(to, shot.file));
    }

    const result = await sharp(path.join(to, shot.file)).metadata();
    const ratio = result.width / result.height;
    const expected = RATIOS[shot.type];
    if (expected !== null && Math.abs(ratio - expected) > 0.01) {
      throw new Error(
        `Кадр ${shot.file}: пропорция ${ratio.toFixed(3)}, ожидалась ${expected?.toFixed(3)} (${shot.type}).`
      );
    }
    // Разметка берёт ширину и высоту отсюда: числа приходят из файла, а не из
    // второго расчёта, поэтому разойтись с кадром не могут.
    shotSizes.set(shot.file, { width: result.width, height: result.height });
    report.push(`${shot.file} ${result.width}×${result.height} ${shot.type}`);
  }
  return report;
}

/** Картинка для соцсетей: 1200×630, тот же бумажный характер, что у сайта. */
async function buildOgImage(version) {
  // Картинка 512×288 — та же пропорция 16:9, что у кадра 700×394, но
  // помещается под заголовком: рамка с отступом 12 px занимает 536×312
  // (низ на 588), подвал на 612 — кадр не наезжает на текст и не вылезает
  // за 630.
  const base = await sharp(path.join(ROOT, "docs", "screenshots", "06-splice-scheme.png"))
    .resize(512, 288, { fit: "cover", position: "top" })
    .toBuffer();

  const svg = `<svg width="1200" height="630" xmlns="http://www.w3.org/2000/svg">
    <rect width="1200" height="630" fill="#f7f4ed"/>
    <rect x="0" y="0" width="1200" height="6" fill="#0f766e"/>
    <text x="72" y="150" font-family="DejaVu Serif, Georgia, serif" font-size="62" fill="#17211e">Схема сварок</text>
    <text x="72" y="206" font-family="DejaVu Sans, Arial, sans-serif" font-size="27" fill="#5c6862">Схема, фото и документ для заказчика</text>
    <text x="72" y="252" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#0f766e">учёт оптических сварок в муфтах</text>
    <g transform="translate(72,276)">
      <rect x="0" y="0" width="536" height="312" fill="#fffdf8" stroke="#ddd6c7"/>
    </g>
    <text x="72" y="612" font-family="DejaVu Sans Mono, monospace" font-size="19" fill="#8a948d">v${escapeXml(version)} · MIT · docker compose</text>
  </svg>`;

  await sharp(Buffer.from(svg))
    .composite([{ input: base, left: 84, top: 288 }])
    .png({ compressionLevel: 9 })
    .toFile(path.join(OUT, "og.png"));
}

/* ── Страницы ──────────────────────────────────────────────────────────── */

async function partial(name) {
  return readFile(path.join(SITE, "partials", `${name}.html`), "utf8");
}

/** Вставляем части макета до подстановки значений: они тоже их содержат. */
async function withIncludes(html) {
  const names = [...html.matchAll(/<!--\s*include:([a-z0-9-]+)\s*-->/g)].map((m) => m[1]);
  if (!names.length) return html;
  const parts = await Promise.all([...new Set(names)].map(partial));
  const map = new Map([...new Set(names)].map((name, index) => [name, parts[index]]));
  return html.replace(/<!--\s*include:([a-z0-9-]+)\s*-->/g, (_match, name) => map.get(name));
}

function valuesFor(name, content) {
  return {
    base: BASE,
    version: escapeXml(content.version),
    siteUrl: content.siteUrl ?? DEFAULT_SITE_URL,
    ...navMarkup(name),
  };
}

/**
 * Размеры кадров для разметки: `width="{{shot_10_document_width}}"`.
 *
 * Числа берутся из собранного файла (buildShots), а не переписываются в
 * странице руками: иначе заявленный размер расходится с кадром и вёрстка
 * дёргается. Составляем на весь реестр сразу — лишние ключи безвредны.
 */
function shotValues() {
  const values = {};
  for (const shot of SHOTS) {
    const size = shotSizes.get(shot.file);
    if (!size) continue;
    const key = shotKey(shot.file);
    values[`${key}_width`] = String(size.width);
    values[`${key}_height`] = String(size.height);
  }
  return values;
}

async function page(name, content, extra = {}) {
  const raw = await readFile(path.join(SITE, "pages", `${name}.html`), "utf8");
  return fill(await withIncludes(raw), { ...valuesFor(name, content), ...shotValues(), ...extra });
}

/** Страница документации: markdown из docs/, тот же макет. */
async function docPage(doc, content, index) {
  const body = renderMarkdown(doc.markdown.replace(/^#\s+.*$/m, ""), BASE);
  const raw = await readFile(path.join(SITE, "pages", "doc.html"), "utf8");
  const html = await withIncludes(raw);
  return fill(html, {
    ...valuesFor("docs", content),
    ...shotValues(),
    title: escapeXml(doc.title),
    summary: escapeXml(doc.summary),
    body,
    prev:
      index > 0
        ? `<a href="${BASE}/docs/${content.docs[index - 1].slug}.html">← ${escapeXml(content.docs[index - 1].title)}</a>`
        : "",
    next:
      index < content.docs.length - 1
        ? `<a href="${BASE}/docs/${content.docs[index + 1].slug}.html">${escapeXml(content.docs[index + 1].title)} →</a>`
        : "",
  });
}

/* ── Блоки из содержимого ──────────────────────────────────────────────── */

function dateRu(iso) {
  if (!iso) return "";
  const [year, month, day] = iso.split("-");
  return `${day}.${month}.${year}`;
}

function anchor(version) {
  return `v${version.replace(/\./g, "-")}`;
}

/**
 * Один релиз.
 *
 * Страница обновлений длинная: 15 релизов с подробностями читать подряд
 * невозможно. Поэтому релиз — это `details`: первые два раскрыты, остальные
 * показывают версию, дату и суть, а подробности открываются по нажатию.
 * Ссылка на якорь релиза раскрывает его — см. site.js.
 */
function releaseBlock(release, { current, open = false }) {
  const parts = release.parts
    .map((part) => `<h4>${escapeXml(part.title)}</h4>${renderMarkdown(part.body, BASE)}`)
    .join("\n");

  return `<details class="release" id="${anchor(release.version)}"${open ? " open" : ""}>
  <summary class="release-head">
    <span class="release-version">${escapeXml(release.version)}</span>
    <span class="release-date">${dateRu(release.date)}</span>
    ${current ? '<span class="tag">текущая</span>' : ""}
  </summary>
  ${release.summary ? `<p class="release-summary">${escapeXml(plain(release.summary, 320))}</p>` : ""}
  ${parts}
</details>`;
}

/** Три последних релиза для главной: только заголовок и суть. */
function recentReleases(content) {
  return content.published
    .slice(0, 3)
    .map((release, index) => releaseBlock(release, { current: false, open: index === 0 }))
    .join("\n");
}

function updatesPageBody(content) {
  const current = content.published[0]?.version;
  return content.published
    .map((release, index) =>
      releaseBlock(release, { current: release.version === current, open: index < 2 })
    )
    .join("\n");
}

function updatesToc(content) {
  return content.published
    .map(
      (release, index) =>
        `<li${index === 0 ? ' data-current="true"' : ""}><a href="#${anchor(release.version)}">${escapeXml(release.version)}</a><span>${dateRu(release.date)}</span></li>`
    )
    .join("\n");
}

/** Раздел README по названию: заголовки в нём без эмодзи, см. content.mjs. */
function readmeSection(content, title) {
  const section = content.readmeSections.get(title);
  if (!section) throw new Error(`В README нет раздела «${title}»`);
  return renderMarkdown(section, BASE);
}

/**
 * Раздел README вместе с его заголовком.
 *
 * `sections()` заголовок «## 💾 Бэкап и восстановление» отрезает: он нужен
 * ключом, а не текстом. Если печатать оттуда только тело, раздел попадает на
 * страницу без подписи и сливается с предыдущим. Поэтому заголовок берём из
 * README и печатаем сами — правка в README по-прежнему доезжает до сайта.
 */
function readmeBlock(content, title) {
  const section = content.readmeSections.get(title);
  if (!section) throw new Error(`В README нет раздела «${title}»`);
  return `<h2>${escapeXml(title)}</h2>\n${renderMarkdown(section, BASE)}`;
}

/* ── Служебные файлы ───────────────────────────────────────────────────── */

function feed(content) {
  const updated = content.published[0]?.date ?? new Date().toISOString().slice(0, 10);
  const items = content.published
    .slice(0, 20)
    .map(
      (release) => `    <item>
      <title>Версия ${escapeXml(release.version)}</title>
      <link>${content.siteUrl}/updates.html#${anchor(release.version)}</link>
      <guid isPermaLink="true">${content.siteUrl}/updates.html#${anchor(release.version)}</guid>
      <pubDate>${new Date(`${release.date}T12:00:00Z`).toUTCString()}</pubDate>
      <description>${escapeXml(plain(release.summary || release.parts.map((p) => p.body).join(" "), 400))}</description>
    </item>`
    )
    .join("\n");

  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0">
  <channel>
    <title>Схема сварок — обновления</title>
    <link>${content.siteUrl}/updates.html</link>
    <description>Релизы «Схемы сварок»: учёт оптических сварок в муфтах.</description>
    <language>ru</language>
    <lastBuildDate>${new Date(`${updated}T12:00:00Z`).toUTCString()}</lastBuildDate>
${items}
  </channel>
</rss>
`;
}

/** Приоритет страницы в карте сайта: чем ближе к «купи/поставь», тем выше. */
const PRIORITIES = {
  "index.html": "1.0",
  "install.html": "0.9",
  "features.html": "0.8",
  "updates.html": "0.8",
  "document.html": "0.8",
  "gallery.html": "0.6",
  "docs/index.html": "0.6",
};

/**
 * Карта сайта из фактически записанных страниц.
 *
 * Раньше здесь был список из семи файлов, и пять справок `docs/*.html` в него
 * не попадали: карта расходилась с сайтом. Поэтому список берётся из того,
 * что сборка действительно записала, а приоритет — только из PRIORITIES.
 * Страховочная страница 404 в карту не входит: её не индексируют.
 */
function sitemap(content, written) {
  const urls = written
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => file !== "404.html")
    .map(
      (file) =>
        `  <url><loc>${content.siteUrl}/${file === "index.html" ? "" : file}</loc><priority>${PRIORITIES[file] ?? "0.5"}</priority></url>`
    )
    .join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

function robots(content) {
  return `User-agent: *
Allow: /

Sitemap: ${content.siteUrl}/sitemap.xml
`;
}

/* ── Проверка ссылок ───────────────────────────────────────────────────── */

async function checkLinks() {
  const problems = [];
  const files = [];

  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith(".html")) files.push(full);
    }
  }
  await walk(OUT);

  for (const file of files) {
    const html = await readFile(file, "utf8");
    const anchors = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
    const relative = path.relative(OUT, file);

    for (const match of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      const target = match[1];
      if (/^(https?:|mailto:|data:|#|tel:)/.test(target)) {
        if (target.startsWith("#") && target.length > 1) {
          // Автор мог записать якорь кириллицей в percent-encoding.
          const decoded = decodeURIComponent(target.slice(1));
          if (!anchors.has(decoded)) problems.push(`${relative}: якорь ${target} не найден`);
        }
        continue;
      }
      const [filePart, anchorPart] = target.split("#");
      if (!filePart) continue;
      // Адрес от корня сайта (/assets/site.css) — это тот же каталог сборки.
      // На Pages сайт лежит в подкаталоге /<repo>/, поэтому префикс BASE
      // отрезаем: иначе проверка искала бы файлы в /fiber-splice-scheme/.
      let resolved;
      if (filePart.startsWith("/")) {
        let rooted = filePart;
        if (BASE && rooted.startsWith(`${BASE}/`)) {
          rooted = rooted.slice(BASE.length);
        }
        resolved = path.resolve(OUT, `.${decodeURI(rooted)}`);
      } else {
        resolved = path.resolve(path.dirname(file), decodeURI(filePart));
      }
      if (!existsSync(resolved)) {
        problems.push(`${relative}: нет файла ${target}`);
        continue;
      }
      if (anchorPart) {
        const decoded = decodeURIComponent(anchorPart);
        const targetHtml = await readFile(resolved, "utf8").catch(() => "");
        if (!targetHtml.includes(`id="${decoded}"`)) {
          problems.push(`${relative}: в ${filePart} нет якоря #${decoded}`);
        }
      }
    }
  }

  return problems;
}

/* ── Сборка ────────────────────────────────────────────────────────────── */

async function main() {
  const started = Date.now();
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await mkdir(path.join(OUT, "docs"), { recursive: true });

  const content = await loadContent();
  content.siteUrl = process.env.SITE_URL ?? DEFAULT_SITE_URL;

  const shots = await buildShots();
  await buildOgImage(content.version);

  // Что сборка записала: из этого строится карта сайта, поэтому в ней не
  // может быть страниц, которых нет.
  const written = [];
  const writePage = async (relative, html) => {
    await writeFile(path.join(OUT, relative), html);
    written.push(relative);
  };

  // Страницы. Каждая получает свой набор блоков: остальные ключи шаблона
  // остаются незаполненными и падают при подстановке — так забытая вставка
  // видна сразу на сборке, а не пустым местом на сайте.
  const readme = (title) => readmeSection(content, title);
  // Разделы, которые печатаются со своим заголовком: у макета нет своего
  // заголовка над ними, иначе на странице оказались бы два.
  const block = (title) => readmeBlock(content, title);

  await writePage(
    "index.html",
    await page("index", content, { recentReleases: recentReleases(content) })
  );
  await writePage(
    "updates.html",
    await page("updates", content, {
      releases: updatesPageBody(content),
      toc: updatesToc(content),
      count: String(content.published.length),
    })
  );
  await writePage(
    "features.html",
    await page("features", content, { readmeFeatures: readme("Возможности") })
  );
  await writePage(
    "install.html",
    await page("install", content, {
      readmeInstall: readme("Установка"),
      readmeUpdate: readme("Обновление"),
      readmeBackup: block("Бэкап и восстановление"),
      readmePassword: block("Забыли пароль"),
      readmeRemove: block("Удаление"),
      readmeSecurity: block("Безопасность"),
    })
  );
  await writePage("document.html", await page("document", content));
  await writePage("gallery.html", await page("gallery", content));

  for (const [index, doc] of content.docs.entries()) {
    await writePage(path.join("docs", `${doc.slug}.html`), await docPage(doc, content, index));
  }
  await writePage(path.join("docs", "index.html"), await page("docs-index", content));

  // 404 и служебные файлы.
  await writePage("404.html", await page("404", content));
  await writeFile(path.join(OUT, "feed.xml"), feed(content));
  await writeFile(path.join(OUT, "sitemap.xml"), sitemap(content, written));
  await writeFile(path.join(OUT, "robots.txt"), robots(content));
  await writeFile(path.join(OUT, ".nojekyll"), "");

  // Мелочи: стили, скрипт, иконка.
  await cp(path.join(SITE, "assets"), path.join(OUT, "assets"), { recursive: true });

  const problems = CHECK_LINKS ? await checkLinks() : [];
  const size = `${((await du(OUT)) / 1024 / 1024).toFixed(1)} МБ`;

  console.log(`Сайт собран: ${path.relative(ROOT, OUT)} · ${size} · за ${Date.now() - started} мс`);
  console.log(`Релизов: ${content.published.length}, кадров: ${shots.length}, страниц: ${written.length}`);
  for (const line of shots) console.log(`  кадр ${line}`);
  if (CHECK_LINKS) {
    if (problems.length) {
      console.error("\nБитые ссылки:");
      for (const problem of problems) console.error(`  ${problem}`);
      process.exitCode = 1;
    } else {
      console.log("Ссылки: все внутренние адреса и якоря на месте.");
    }
  }
}

async function du(directory) {
  let total = 0;
  // Считаем в байтах и форматируем снаружи: строка, сложенная строкой, даёт NaN.
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) total += await du(full);
    else total += (await readFile(full)).byteLength;
  }
  return total;
}

await main();
