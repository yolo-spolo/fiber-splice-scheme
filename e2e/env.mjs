/**
 * Настройки прогона: адрес, пароль, каталог снимков.
 *
 * Пароль берётся из окружения, а `.env` читается только если файла нет в
 * окружении. В CI `.env` не существует, и прежняя версия падала бы на
 * `readFileSync` ещё до первого шага. На рабочем сервере, наоборот, пароль
 * записан в `.env`, и повторять его в командной строке незачем.
 */
import { existsSync, readFileSync } from "node:fs";

/** Адрес приложения. `E2E_BASE` — старое имя переменной, ещё принимается. */
export const BASE =
  process.env.BASE_URL ?? process.env.E2E_BASE ?? "http://127.0.0.1:3100";

/** Куда складывать снимки. По умолчанию /tmp/opencode — репозиторий не засоряется. */
export const SHOTS = process.env.SHOTS_DIR ?? "/tmp/opencode";


/** Пароль владельца: сначала окружение, потом `.env`, если он есть. */
export function readPassword() {
  const fromEnv = process.env.AUTH_PASSWORD?.trim();
  if (fromEnv) return fromEnv;

  if (existsSync(".env")) {
    const match = /^AUTH_PASSWORD="?([^"\n]*)"?/m.exec(readFileSync(".env", "utf8"));
    if (match?.[1]) return match[1];
  }

  throw new Error(
    "Не задан AUTH_PASSWORD: передайте его в окружении или положите в .env",
  );
}

/**
 * Объект из сида и его первая муфта.
 *
 * Привязываться к «первому объекту в списке» нельзя: список отсортирован по
 * времени изменения, а `cold-start` создаёт свой объект и делает его первым.
 * Тогда все следующие сценарии молча работали бы не с тем объектом. Поэтому
 * объект ищем по названию, а «первый» — запасной вариант для чужой базы.
 */
export async function seedProject(page, base, projectName = "ЖК «Северный», корпус 3") {
  await page.goto(base);
  await page.waitForLoadState("networkidle");

  const named = page.locator('a[href^="/projects/"]', { hasText: projectName }).first();
  const projectHref =
    (await named.count()) > 0
      ? await named.getAttribute("href")
      : await page.locator('a[href^="/projects/"]').first().getAttribute("href");
  if (!projectHref) throw new Error("В базе нет объектов — запустите npm run db:seed");

  await page.goto(`${base}${projectHref}`);
  await page.waitForLoadState("networkidle");
  const closureHref = await page.locator('a[href^="/closures/"]').first().getAttribute("href");
  if (!closureHref) throw new Error(`В объекте «${projectName}» нет муфт`);

  return { projectHref, closureHref };
}

/**
 * Объект сценариев и его муфта — записи с префиксом `ТЕСТ`.
 *
 * Правило `AGENTS.md`: на живом сервере создаём и удаляем только записи с
 * этим префиксом. Пишущие сценарии ходят сюда, а `seedProject()` выше остаётся
 * для читающих (`trace.mjs`): демо-объект на рабочем сервере — настоящая
 * работа заказчика.
 *
 * Заводит данные `npm run e2e:seed`; здесь только поиск. Нет записи — ошибка
 * с подсказкой, а не молчаливая работа с чужим объектом.
 */
export const TEST_PREFIX = "ТЕСТ";

export async function testProject(page, base) {
  await page.goto(base);
  await page.waitForLoadState("networkidle");

  const link = page.locator('a[href^="/projects/"]', { hasText: TEST_PREFIX }).first();
  const projectHref = (await link.count()) > 0 ? await link.getAttribute("href") : null;
  if (!projectHref) {
    throw new Error(`Нет объекта с префиксом «${TEST_PREFIX}» — запустите npm run e2e:seed`);
  }

  await page.goto(`${base}${projectHref}`);
  await page.waitForLoadState("networkidle");
  return { projectHref };
}

/**
 * Муфта сценариев — первая муфта объекта `ТЕСТ`.
 *
 * Номер сверяем по тексту карточки: у муфты с адресом заголовок — адрес, а
 * номер стоит рядом. Префикс проверяем ещё раз здесь, чтобы ошибка в разметке
 * списка не превратила сценарий в запись в чужую муфту.
 */
export async function testClosure(page, base) {
  const { projectHref } = await testProject(page, base);
  const cards = page.locator('a[href^="/closures/"]');
  if ((await cards.count()) === 0) {
    throw new Error(`В объекте «${TEST_PREFIX}» нет муфт — запустите npm run e2e:seed`);
  }

  const first = cards.first();
  const closureHref = await first.getAttribute("href");
  const cardText = (await first.innerText()).replace(/\s+/g, " ");
  if (!new RegExp(`№\\s*${TEST_PREFIX}`).test(cardText)) {
    throw new Error(`Первая муфта объекта без префикса «${TEST_PREFIX}»: ${cardText.slice(0, 80)}`);
  }

  return { projectHref, closureHref, closureId: String(closureHref).split("/").pop() };
}
