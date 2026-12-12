import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

/**
 * `next dev` и боевая служба пишут в разные каталоги.
 *
 * Сборка может идти в отдельный каталог: scripts/deploy.mjs собирает в
 * .next-build, чтобы не подменять файлы работающему серверу. После обмена
 * каталогов имя снова .next, поэтому службе переменная не нужна.
 *
 * Режим разработки по умолчанию пишет в .next-dev: 2026-12-03 `next dev`
 * запустили в боевом каталоге, он затёр .next артефактами dev, и служба
 * четыре часа падала в цикле перезапусков («Could not find a production
 * build»). Фаза, а не NODE_ENV: `next build` сам выставляет production, и
 * проверка по окружению могла бы увести боевую сборку в .next-dev.
 */
const nextConfig = (phase: string): NextConfig => ({
  outputFileTracingRoot: process.cwd(),
  distDir: process.env.NEXT_DIST_DIR || (phase === PHASE_DEVELOPMENT_SERVER ? ".next-dev" : ".next"),
  experimental: {
    serverActions: { bodySizeLimit: "12mb" },
  },
});

export default nextConfig;
