/**
 * Решения резервного копирования, которые можно проверить без Docker:
 * какой контейнер базы брать и годится ли получившийся дамп.
 *
 * Вынесено из `scripts/backup.mjs` ради тестов. Ошибка 0.9.0 была именно здесь:
 * скрипт по умолчанию ходил в остановленный `fiber-db`, `docker exec` падал,
 * но пайп `| gzip` возвращал успех gzip, и рядом с нормальным архивом фото
 * оставался пустой дамп на 20 байт. Набор выглядел целым — базы в нём не было.
 *
 * Ничего не запускает и не читает с диска: только чистые функции над данными,
 * которые им передал скрипт.
 */

/** Сервис базы в compose-установке: по нему скрипт выбирает контейнер. */
export const COMPOSE_DB_SERVICE = "db";
/** Запасной контейнер compose-установки, если `docker compose ps` не отвечает. */
export const FALLBACK_DB_CONTAINER = "fiber-splice-scheme-db-1";

/**
 * Таблицы, без которых дамп не описывает базу приложения. Те же, что проверяет
 * сверка счётчиков после восстановления: если таблицы нет, сравнивать нечего.
 */
export const REQUIRED_TABLES = ["Project", "Closure", "Cable", "Fiber", "Splice", "Photo"];

/** Меньше этого дамп PostgreSQL не бывает даже на пустой базе. */
export const MIN_DUMP_BYTES = 256;

export class BackupError extends Error {
  constructor(message) {
    super(message);
    this.name = "BackupError";
  }
}

/**
 * Контейнер сервиса `db` из вывода `docker compose ps --format json`.
 *
 * Docker печатает по объекту на строку, старые версии — массив. Пусто или
 * мусор значат «compose ничего не сказал».
 *
 * @param {string | null | undefined} output
 * @returns {{ name: string | null, state: string | null }}
 */
export function parseComposeDb(output) {
  if (!output || !output.trim()) return { name: null, state: null };

  let entries = [];
  try {
    const parsed = JSON.parse(output);
    entries = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    for (const line of output.split("\n")) {
      const text = line.trim();
      if (!text) continue;
      try {
        entries.push(JSON.parse(text));
      } catch {
        // `docker compose` мог написать предупреждение в stdout.
      }
    }
  }

  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.Service !== COMPOSE_DB_SERVICE) continue;
    const name = entry.Name ?? entry.Names ?? null;
    if (!name) continue;
    return { name: String(name), state: entry.State ? String(entry.State) : null };
  }
  return { name: null, state: null };
}

/**
 * Какой контейнер базы дампить.
 *
 * Порядок: явная переменная → запущенный `db` из compose → запасной контейнер
 * → внятная ошибка. Раньше по умолчанию был `fiber-db`; после переезда на
 * compose он остановлен, и ручной `npm run backup` молча снимал пустой дамп.
 *
 * @param {object} options
 * @param {string | null | undefined} options.explicit значение `BACKUP_DB_CONTAINER`
 * @param {string | null | undefined} options.composePs вывод `docker compose ps --format json`
 * @param {(name: string) => string | null} options.inspect статус контейнера: "running", "exited"… или null, если его нет
 * @returns {{ container: string, source: string }}
 */
export function resolveDbContainer({ explicit, composePs, inspect }) {
  const envName = explicit?.trim() || null;
  if (envName) {
    const state = inspect(envName);
    if (state === "running") {
      return { container: envName, source: "BACKUP_DB_CONTAINER" };
    }
    if (state === null) {
      throw new BackupError(
        `контейнер базы «${envName}» из BACKUP_DB_CONTAINER не найден. ` +
          `Уберите переменную, чтобы взять запущенный сервис db из compose.`,
      );
    }
    throw new BackupError(
      `контейнер базы «${envName}» из BACKUP_DB_CONTAINER не запущен (${state}). ` +
        `Запустите его или уберите переменную, чтобы взять сервис db из compose.`,
    );
  }

  const composeDb = parseComposeDb(composePs);
  if (composeDb.name && composeDb.state === "running" && inspect(composeDb.name) === "running") {
    return { container: composeDb.name, source: "docker compose, сервис db" };
  }

  if (inspect(FALLBACK_DB_CONTAINER) === "running") {
    return { container: FALLBACK_DB_CONTAINER, source: "запасной контейнер" };
  }

  const composeHint = composeDb.name
    ? `compose знает ${composeDb.name}, но он не running`
    : "docker compose ps не дал запущенного сервиса db";
  throw new BackupError(
    `не нашёл запущенный контейнер базы: ${composeHint}, ${FALLBACK_DB_CONTAINER} тоже не запущен. ` +
      `Поднимите установку (docker compose up -d) или задайте BACKUP_DB_CONTAINER.`,
  );
}

/**
 * Проверка дампа по частям: так проверяется и буфер в тесте, и файл на диске,
 * который читается потоком (дамп большой базы в память целиком не тянем).
 *
 * Хвост прошлой части склеивается с новой, чтобы `CREATE TABLE` и заголовок не
 * потерялись на стыке кусков.
 *
 * @param {string[]} [requiredTables]
 */
export function createDumpChecker(requiredTables = REQUIRED_TABLES) {
  const patterns = requiredTables.map((table) => [
    table,
    // `CREATE TABLE ... "Project"`, чтобы совпало и с `public."Project"`.
    new RegExp(`CREATE TABLE [^\\n]*"${table.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`),
  ]);
  const missing = new Set(requiredTables);
  const OVERLAP = 512;
  let tail = "";
  let bytes = 0;
  let hasText = false;
  let header = false;
  let complete = false;

  return {
    push(chunk) {
      const text = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk ?? "");
      bytes += Buffer.byteLength(text, "utf8");
      if (text.trim() !== "") hasText = true;

      const window = tail + text;
      if (window.includes("PostgreSQL database dump")) header = true;
      if (window.includes("PostgreSQL database dump complete")) complete = true;
      for (const [table, pattern] of patterns) {
        if (missing.has(table) && pattern.test(window)) missing.delete(table);
      }
      tail = window.slice(-OVERLAP);
    },

    /**
     * Итог проверки. Пустой или обрезанный дамп — не бэкап, поэтому мало
     * размера: нужны заголовок и отметка о завершении `pg_dump`, а также
     * таблицы приложения, по которым потом сверяются счётчики.
     *
     * @returns {{ ok: true } | { ok: false, reason: string }}
     */
    finish() {
      if (!hasText) return { ok: false, reason: "дамп пуст" };
      if (bytes < MIN_DUMP_BYTES) return { ok: false, reason: `дамп подозрительно мал: ${bytes} Б` };
      if (!header) return { ok: false, reason: "это не дамп pg_dump: нет заголовка" };
      if (!complete) return { ok: false, reason: "дамп обрезан: нет отметки о завершении" };
      if (missing.size > 0) {
        return { ok: false, reason: `в дампе нет таблиц: ${[...missing].join(", ")}` };
      }
      return { ok: true };
    },
  };
}

/**
 * Проверка дампа целиком, когда он уже в памяти.
 *
 * @param {string | Buffer} dump
 * @param {string[]} [requiredTables]
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function validateDump(dump, requiredTables = REQUIRED_TABLES) {
  const checker = createDumpChecker(requiredTables);
  checker.push(dump);
  return checker.finish();
}
