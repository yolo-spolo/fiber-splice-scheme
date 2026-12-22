/**
 * Предпросмотр сайта: собирает site-dist и отдаёт его на 3101.
 *
 * Порт 3100 занят сценариями (AGENTS.md), поэтому сайт живёт рядом, на 3101.
 * Сервер нарочно простой: статические файлы, без кэша и без зависимостей.
 *
 *   npm run site           сборка + предпросмотр
 *   PORT=4000 npm run site другой порт
 */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const DIST = path.join(ROOT, "site-dist");
const PORT = Number(process.env.PORT ?? 3101);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
};

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  let file = path.join(DIST, decodeURIComponent(url.pathname));

  try {
    const info = await stat(file);
    if (info.isDirectory()) file = path.join(file, "index.html");
  } catch {
    // Не нашли файл — повторим с .html: /install и /install.html равнозначны.
    if (!file.endsWith(".html")) file = `${file}.html`;
  }

  try {
    const body = await readFile(file);
    response.writeHead(200, {
      "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    response.end(body);
  } catch {
    const notFound = await readFile(path.join(DIST, "404.html")).catch(() => "404");
    response.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    response.end(notFound);
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Предпросмотр: http://localhost:${PORT}/`);
});
