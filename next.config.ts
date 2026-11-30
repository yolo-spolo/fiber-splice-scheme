import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingRoot: process.cwd(),
  // Сборка может идти в отдельный каталог: scripts/deploy.mjs собирает в
  // .next-build, чтобы не подменять файлы работающему серверу. После обмена
  // каталогов имя снова .next, поэтому службе переменная не нужна.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  experimental: {
    serverActions: { bodySizeLimit: "12mb" },
  },
};

export default nextConfig;
