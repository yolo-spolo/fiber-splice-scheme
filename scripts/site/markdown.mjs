/**
 * Markdown → HTML для страниц сайта.
 *
 * Берём `marked`, но с двумя поправками под этот сайт:
 *
 * 1. Ссылки на файлы репозитория (`docs/https.md`, `LICENSE`, `compose.yaml`)
 *    на сайте не открываются — их переводим на абсолютные адреса GitHub.
 * 2. Картинки `docs/screenshots/*.png` заменяются на кадры сайта: они лежат
 *    в `site-dist/shots` и уже приведены к 16:9.
 *
 * Поэтому README и docs можно печатать на сайте как есть, не переписывая
 * текст руками: правка в репозитории доезжает до сайта дословно.
 */
import path from "node:path";
import { marked } from "marked";

const REPO = "https://github.com/yolo-spolo/fiber-splice-scheme";
const RAW = `${REPO}/raw/main`;

marked.setOptions({ gfm: true, breaks: false });

/**
 * Заголовкам нужны id: README ссылается на свои разделы («docs/development.md#готовый-образ»),
 * и эти ссылки на сайте должны попадать в тот же раздел. Транслитерация не
 * нужна — якорь остаётся русским, как его и написал автор README.
 */
marked.use({
  renderer: {
    heading({ tokens, depth }) {
      const text = this.parser.parseInline(tokens);
      const id = text
        .replace(/<[^>]+>/g, "")
        .replace(/[^\p{L}\p{N}\s-]/gu, "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, "-");
      return `<h${depth} id="${id}">${text}</h${depth}>\n`;
    },
  },
});

/**
 * Ссылки внутри README и docs.
 *
 * Документация ссылается на файлы репозитория (`docs/https.md`, `LICENSE`,
 * `../README.md`) и на свои разделы якорем. На сайте справки живут в
 * /docs/, поэтому ссылка на соседнюю справку обязана быть от корня сайта —
 * иначе из /docs/https.html она уводит в /docs/docs/backup.html.
 */
export function rewriteLink(href, base) {
  if (!href) return href;
  if (/^(https?:|mailto:|#|\/)/.test(href)) return href;
  if (href.startsWith("docs/screenshots/")) return null; // картинки переехали в shots/

  // Внутренние справки: docs/backup.md#раздел → <base>/docs/backup.html#раздел.
  // Адрес от корня сайта: справки читаются и из /docs/, и из корня.
  const docLink = /^(?:\.\.\/)?docs\/([a-z-]+)\.md(#[^#]*)?$/.exec(href);
  if (docLink) return `${base}/docs/${docLink[1]}.html${docLink[2] ?? ""}`;

  // Остальное — файлы репозитория: адрес на GitHub. «../README.md» из docs/
  // приводим к пути от корня, иначе ссылка ведёт на несуществующий ../.
  const [file, hash] = href.split("#");
  const normalized = path.posix.normalize(path.posix.join("docs", file)).replace(/^\.\.\//, "");
  const clean = file.startsWith("docs/") ? file : normalized;
  return `${REPO}/blob/main/${clean}${hash ? `#${hash}` : ""}`;
}

export function renderMarkdown(markdown, base = "") {
  const html = marked.parse(markdown, { async: false });

  return tidy(html, base);
}

/**
 * Приведение README и справок к виду сайта.
 *
 * Разделы репозитория пишутся для GitHub: в заголовках стоят эмодзи, а
 * предупреждения — синтаксисом `> [!WARNING]`, который GitHub рисует плашкой.
 * На сайте эмодзи в заголовке лишние, а `[!WARNING]` иначе печатается
 * буквально, поэтому здесь оба случая переводятся в обычную вёрстку.
 */
function tidy(html, base) {
  return html
    // Картинки со скриншотами в тексте заменяем на кадры сайта.
    .replace(
      /<img([^>]*?)src="docs\/screenshots\/([^"]+)"([^>]*?)>/g,
      (_match, before, file, after) =>
        `<img${before}src="${base}/shots/${file}"${after}>`
    )
    // Ссылки на файлы репозитория.
    .replace(/<a href="([^"]+)"/g, (match, href) => {
      const target = rewriteLink(href, base);
      if (target === null) return match;
      return `<a href="${target}"`;
    })
    // Внешние ссылки открываем в новой вкладке: сайт не должен терять читателя.
    .replace(
      /<a href="(https?:[^"]+)"/g,
      '<a href="$1" rel="noopener" target="_blank"'
    )
    // «> [!WARNING]» и соседние плашки GitHub → свой блок .note.
    .replace(
      /<blockquote>\s*<p>\s*\[!(WARNING|NOTE|TIP|IMPORTANT|CAUTION)\]\s*([\s\S]*?)<\/p>\s*<\/blockquote>/g,
      (_match, kind, body) =>
        `<div class="note" data-kind="${kind.toLowerCase()}">${body.trim()}</div>`
    )
    // Эмодзи в заголовках нужны GitHub, а на сайте дублируют смысл.
    .replace(/<h([2-4])( id="[^"]*")?>([\s\S]*?)<\/h\1>/g, (_match, level, id, text) => {
      const clean = text.replace(/^[^\p{L}\p{N}]+/u, "").trim();
      return `<h${level}${id ?? ""}>${clean}</h${level}>`;
    });
}

/** Первые N слов текста — для описания страницы и ленты RSS. */
export function plain(markdown, limit = 240) {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>#|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, limit).replace(/\s+\S*$/, "")}…`;
}

/** Текст без markdown для поисковой выдачи и og-описаний. */
export function escapeXml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export { REPO, RAW };
