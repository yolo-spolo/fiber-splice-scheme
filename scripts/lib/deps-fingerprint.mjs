#!/usr/bin/env node
/**
 * Отпечаток зависимостей: что реально определяет `node_modules`.
 *
 * `scripts/deploy.mjs` отказывается выкладывать, если зависимости изменились:
 * `npm ci` стирает `node_modules`, из которого читает работающий сервер, и без
 * остановки службы сайт сломается сильнее, чем от перезапуска. Раньше сверялся
 * sha256 всего `package-lock.json` — и выпуск, где меняется только поле
 * `version` (его поднимает `scripts/release.mjs`), тоже выглядел как смена
 * зависимостей. Выкладка 0.7.0 упёрлась именно в это.
 *
 * Поэтому сверяется набор установленных пакетов: путь в `packages`, версия и
 * откуда взяты файлы. `version` самого проекта и `name` в корневой записи
 * `""` в отпечаток не входят — они меняются на каждом релизе и к
 * `node_modules` отношения не имеют. А вот `dependencies` в корневой записи
 * входят: если в `package.json` поправили диапазон, а `npm install` не
 * запускали, это тоже повод остановиться.
 */
import { createHash } from "node:crypto";

/** Поля корневой записи, которые описывают заявленные зависимости. */
const ROOT_DEP_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

/**
 * Отпечаток по тексту `package-lock.json`. Не бросает на мусоре: нечитаемый
 * файл даёт `null`, и вызывающий решает, что с этим делать.
 */
export function depsFingerprint(lockText) {
  let lock;
  try {
    lock = JSON.parse(lockText);
  } catch {
    return null;
  }
  const packages = lock?.packages;
  if (!packages || typeof packages !== "object") return null;

  const entries = Object.keys(packages)
    .filter((key) => key !== "")
    .sort()
    .map((key) => {
      const pkg = packages[key] ?? {};
      // resolved содержит адрес и хеш архива: подмена источника при той же
      // версии — тоже изменение того, что лежит в node_modules.
      return [key, pkg.version ?? null, pkg.resolved ?? null];
    });

  const root = packages[""] ?? {};
  const rootDeps = ROOT_DEP_FIELDS.flatMap((field) => {
    const value = root[field];
    if (!value || typeof value !== "object") return [];
    return [[field, Object.keys(value).sort().map((name) => [name, value[name]])]];
  });

  return createHash("sha256").update(JSON.stringify({ entries, rootDeps })).digest("hex").slice(0, 16);
}
