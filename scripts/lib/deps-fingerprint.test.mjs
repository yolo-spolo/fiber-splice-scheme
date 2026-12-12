import { describe, expect, it } from "vitest";
import { depsFingerprint } from "./deps-fingerprint.mjs";

/** Минимальный package-lock.json: корень и один пакет. */
function lock({ version = "0.7.0", next = "15.1.6", range = "15.1.6", extra = {} } = {}) {
  return JSON.stringify({
    name: "fiber-splice-scheme",
    version,
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": {
        name: "fiber-splice-scheme",
        version,
        license: "MIT",
        dependencies: { next: range },
        devDependencies: { vitest: "^3.0.4" },
      },
      "node_modules/next": {
        version: next,
        resolved: `https://registry.npmjs.org/next/-/next-${next}.tgz`,
      },
      ...extra,
    },
  });
}

describe("depsFingerprint", () => {
  // Именно это остановило выкладку 0.7.0: release.mjs поднял версию, и
  // sha256 всего package-lock.json разошёлся при том же наборе пакетов.
  it("не замечает смену поля version проекта", () => {
    expect(depsFingerprint(lock({ version: "0.6.3" }))).toBe(depsFingerprint(lock({ version: "0.7.0" })));
  });

  it("замечает другую версию установленного пакета", () => {
    expect(depsFingerprint(lock({ next: "15.1.6" }))).not.toBe(depsFingerprint(lock({ next: "15.2.0" })));
  });

  it("замечает смену диапазона в package.json, даже если lock не пересобран", () => {
    expect(depsFingerprint(lock({ range: "15.1.6" }))).not.toBe(depsFingerprint(lock({ range: "^15.1.6" })));
  });

  it("замечает появление нового пакета", () => {
    const added = lock({
      extra: { "node_modules/zod": { version: "3.24.1", resolved: "https://registry.npmjs.org/zod/-/zod-3.24.1.tgz" } },
    });
    expect(depsFingerprint(added)).not.toBe(depsFingerprint(lock()));
  });

  it("не зависит от порядка пакетов в файле", () => {
    const a = lock({
      extra: {
        "node_modules/react": { version: "19.0.0", resolved: "https://registry.npmjs.org/react/-/react-19.0.0.tgz" },
        "node_modules/zod": { version: "3.24.1", resolved: "https://registry.npmjs.org/zod/-/zod-3.24.1.tgz" },
      },
    });
    const b = JSON.parse(a);
    b.packages = Object.fromEntries(Object.entries(b.packages).reverse());
    expect(depsFingerprint(JSON.stringify(b))).toBe(depsFingerprint(a));
  });

  it("не бросает на нечитаемом файле, а возвращает null", () => {
    expect(depsFingerprint("{ не json")).toBeNull();
    expect(depsFingerprint(JSON.stringify({ lockfileVersion: 3 }))).toBeNull();
  });
});
