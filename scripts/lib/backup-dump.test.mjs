import { describe, expect, it } from "vitest";
import {
  BackupError,
  FALLBACK_DB_CONTAINER,
  parseComposeDb,
  resolveDbContainer,
  validateDump,
} from "./backup-dump.mjs";

/** Куски настоящего `pg_dump --no-owner` с нужными таблицами. */
function dump(tables = ["Project", "Closure", "Cable", "Fiber", "Splice", "Photo"], { complete = true } = {}) {
  const body = tables
    .map((table) => `CREATE TABLE public."${table}" (\n    id text NOT NULL\n);\n`)
    .join("\n");
  return [
    "--",
    "-- PostgreSQL database dump",
    "--",
    "",
    "\\restrict abc",
    "",
    body,
    "COPY public.\"Project\" (id) FROM stdin;",
    "\\.",
    "",
    ...(complete ? ["--", "-- PostgreSQL database dump complete", "--", "", "\\unrestrict abc", ""] : []),
  ].join("\n");
}

describe("validateDump", () => {
  it("принимает дамп с таблицами", () => {
    expect(validateDump(dump())).toEqual({ ok: true });
  });

  it("принимает Buffer, а не только строку", () => {
    expect(validateDump(Buffer.from(dump(), "utf8"))).toEqual({ ok: true });
  });

  // 20 байт — ровно то, что оставалось в наборе 0.9.0 после падения
  // `docker exec` в остановленный fiber-db.
  it("отвергает пустой буфер", () => {
    const result = validateDump(Buffer.alloc(0));
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/пуст/);
  });

  it("отвергает дамп на 20 байт", () => {
    const result = validateDump(Buffer.alloc(20));
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/мал/);
  });

  it("отвергает не дамп pg_dump вовсе", () => {
    const result = validateDump("COPY public.\"Project\" FROM stdin;\n\\.\n".padEnd(2048, "\n"));
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/нет заголовка/);
  });

  it("отвергает дамп с заголовком, но без таблиц приложения", () => {
    const result = validateDump(dump([]).padEnd(2048, "\n"));
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/нет таблиц: Project/);
  });

  it("отвергает дамп, в котором нет одной из таблиц", () => {
    const result = validateDump(dump(["Project", "Closure", "Cable", "Fiber", "Splice"]));
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/Photo/);
  });

  it("отвергает обрезанный дамп: начался, но не закончился", () => {
    const result = validateDump(dump(undefined, { complete: false }));
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/обрезан/);
  });

  it("не путает таблицу Project с ProjectSomething", () => {
    const result = validateDump(dump(["ProjectSomething", "Closure", "Cable", "Fiber", "Splice", "Photo"]));
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/Project/);
  });
});

describe("parseComposeDb", () => {
  it("достаёт контейнер сервиса db из построчного JSON", () => {
    const output = [
      JSON.stringify({ Name: "p-app-1", Service: "app", State: "running" }),
      JSON.stringify({ Name: "p-db-1", Service: "db", State: "running" }),
    ].join("\n");
    expect(parseComposeDb(output)).toEqual({ name: "p-db-1", state: "running" });
  });

  it("понимает массив и поле Names", () => {
    const output = JSON.stringify([{ Names: "p-db-1", Service: "db", State: "exited" }]);
    expect(parseComposeDb(output)).toEqual({ name: "p-db-1", state: "exited" });
  });

  it("возвращает пусто, когда сервиса db нет", () => {
    const output = JSON.stringify([{ Name: "p-app-1", Service: "app", State: "running" }]);
    expect(parseComposeDb(output)).toEqual({ name: null, state: null });
  });

  it("не падает на пустом выводе и мусоре", () => {
    expect(parseComposeDb("")).toEqual({ name: null, state: null });
    expect(parseComposeDb("warning: no configuration file found\n")).toEqual({
      name: null,
      state: null,
    });
    expect(parseComposeDb(undefined)).toEqual({ name: null, state: null });
  });
});

describe("resolveDbContainer", () => {
  const running = (...names) => (name) => (names.includes(name) ? "running" : null);
  const composeDb = JSON.stringify([{ Name: "fiber-splice-scheme-db-1", Service: "db", State: "running" }]);

  // Главная проверка: без переменных ручной запуск идёт в работающую базу, а не
  // в остановленный fiber-db.
  it("без переменных берёт запущенный сервис db из compose", () => {
    expect(
      resolveDbContainer({ explicit: undefined, composePs: composeDb, inspect: running("fiber-splice-scheme-db-1") }),
    ).toEqual({ container: "fiber-splice-scheme-db-1", source: "docker compose, сервис db" });
  });

  it("не берёт fiber-db только потому, что он когда-то был контейнером по умолчанию", () => {
    const result = resolveDbContainer({
      explicit: "",
      composePs: composeDb,
      // fiber-db существует и даже запущен, но compose-база тоже есть: берём compose.
      inspect: running("fiber-db", "fiber-splice-scheme-db-1"),
    });
    expect(result.container).toBe("fiber-splice-scheme-db-1");
  });

  it("если compose недоступен, берёт запасной контейнер", () => {
    expect(
      resolveDbContainer({
        explicit: undefined,
        composePs: "",
        inspect: running(FALLBACK_DB_CONTAINER),
      }),
    ).toEqual({ container: FALLBACK_DB_CONTAINER, source: "запасной контейнер" });
  });

  it("явная переменная главнее compose", () => {
    expect(
      resolveDbContainer({
        explicit: "my-db",
        composePs: composeDb,
        inspect: running("my-db", "fiber-splice-scheme-db-1"),
      }),
    ).toEqual({ container: "my-db", source: "BACKUP_DB_CONTAINER" });
  });

  it("падает, если явная переменная указывает на отсутствующий контейнер", () => {
    expect(() =>
      resolveDbContainer({ explicit: "net-takogo", composePs: composeDb, inspect: running("fiber-splice-scheme-db-1") }),
    ).toThrow(BackupError);
    expect(() =>
      resolveDbContainer({ explicit: "net-takogo", composePs: composeDb, inspect: running("fiber-splice-scheme-db-1") }),
    ).toThrow(/не найден/);
  });

  it("падает, если явная переменная указывает на остановленный контейнер", () => {
    const inspect = (name) => (name === "fiber-db" ? "exited" : null);
    expect(() =>
      resolveDbContainer({ explicit: "fiber-db", composePs: "", inspect }),
    ).toThrow(/не запущен \(exited\)/);
  });

  it("падает с внятным сообщением, когда нет ни одного запущенного контейнера", () => {
    expect(() =>
      resolveDbContainer({ explicit: undefined, composePs: composeDb, inspect: () => null }),
    ).toThrow(/не нашёл запущенный контейнер базы/);
  });

  it("не берёт контейнер compose, если он не running", () => {
    // Другая установка: её сервис db лежит, а наш запасной контейнер запущен.
    const inspect = (name) =>
      name === "other-db-1" ? "exited" : name === FALLBACK_DB_CONTAINER ? "running" : null;
    expect(
      resolveDbContainer({
        explicit: undefined,
        composePs: JSON.stringify([{ Name: "other-db-1", Service: "db", State: "exited" }]),
        inspect,
      }),
    ).toEqual({ container: FALLBACK_DB_CONTAINER, source: "запасной контейнер" });
  });
});
