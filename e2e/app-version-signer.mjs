/**
 * Версия приложения в интерфейсе и инициалы исполнителя в документе.
 *
 * Проверяет три места версии (вход, шапка, «Справочники»), сохранение подписи
 * через серверное действие и её появление в печати муфты и в публичной ссылке.
 * Пишет только в настройку `doc.signer` — работы заказчика не трогает.
 */
import { chromium } from "playwright";
import { BASE, readPassword, seedProject } from "./env.mjs";
import { signIn } from "./sign-in.mjs";

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const INITIALS = "Иванов И. И.";

const browser = await chromium.launch();
const page = await browser.newPage();

try {
  // 1. Экран входа: версия в подписи под формой.
  await page.goto(`${BASE}/login`);
  const loginVersion = await page.locator('p[title="Версия приложения"]').innerText();
  check("версия на экране входа", /^Версия \d+\.\d+\.\d+$/.test(loginVersion), loginVersion);

  // 2. Вход паролем.
  const how = await signIn(page, BASE, readPassword());
  check("вход выполнен", page.url() === `${BASE}/` || page.url().startsWith(`${BASE}/?`), how);

  // 3. Шапка: версия рядом с названием.
  const headerVersion = await page.locator('span[title="Версия приложения"]').first().innerText();
  check("версия в шапке", /^v\d+\.\d+\.\d+$/.test(headerVersion), headerVersion);

  // 4. «Справочники»: карточка «О приложении» — версия строкой, без кнопки.
  await page.goto(`${BASE}/settings`);
  const about = await page.locator("section.card", { hasText: "О приложении" }).first().innerText();
  check("версия в «Справочниках»", /\d+\.\d+\.\d+/.test(about), about.replace(/\s+/g, " ").slice(0, 120));
  const aboutButtons = await page
    .locator("section.card", { hasText: "О приложении" })
    .locator("button")
    .count();
  check("«О приложении» без кнопок", aboutButtons === 0, `кнопок: ${aboutButtons}`);

  // 5. Инициалы: сохраняем через форму серверного действия.
  await page.fill('input[name="initials"]', INITIALS);
  await page.click('button[type="submit"]:has-text("Сохранить подпись")');
  await page.waitForSelector("text=Подпись сохранена", { timeout: 15000 });
  check("подпись сохранена", true);
  await page.reload();
  const stored = await page.inputValue('input[name="initials"]');
  check("подпись пережила перезагрузку", stored === INITIALS, stored);

  // 6. Печать муфты: строка «Исполнитель» печатает имя.
  const { closureHref } = await seedProject(page, BASE);
  const closureId = closureHref.split("/").at(-1);
  await page.goto(`${BASE}/closures/${closureId}/print`);
  const printText = await page.locator("article.document").innerText();
  check("инициалы в печати муфты", printText.includes(INITIALS), INITIALS);

  // 7. Публичная ссылка: тот же документ по /s/… — в отдельном контексте без куки.
  await page.goto(`${BASE}/closures/${closureId}/share`);
  const linksBefore = await page.locator('input[aria-label="Ссылка для заказчика"]').count();
  await page.click('button:has-text("Создать ссылку")');
  await page.waitForFunction(
    (count) => document.querySelectorAll('input[aria-label="Ссылка для заказчика"]').length > count,
    linksBefore,
    { timeout: 20000 },
  );
  const shareUrl = (
    await page.locator('input[aria-label="Ссылка для заказчика"]').first().inputValue()
  ).trim();

  const anon = await browser.newContext();
  const anonPage = await anon.newPage();
  const anonRes = await anonPage.goto(shareUrl);
  const anonText = await anonPage.locator("article.document").first().innerText();
  check(
    "инициалы в публичной ссылке",
    anonText.includes(INITIALS),
    `${anonRes.status()} ${shareUrl}`,
  );
  const shareBase = shareUrl.trim().replace(/\/$/u, "");
  const anonPrint = await anonPage.goto(`${shareBase}/closure/${closureId}/print`);
  const anonPrintText = await anonPage.locator("article.document").first().innerText();
  check(
    "инициалы в публичной печати",
    anonPrintText.includes(INITIALS),
    String(anonPrint?.status()),
  );

  // 8. Пустое поле стирает подпись, документ возвращается к «подпись / ФИО».
  await page.goto(`${BASE}/settings`);
  await page.fill('input[name="initials"]', "");
  await page.click('button[type="submit"]:has-text("Сохранить подпись")');
  await page.waitForSelector("text=Подпись убрана", { timeout: 15000 });
  await page.goto(`${BASE}/closures/${closureId}/print`);
  const clearedText = await page.locator("article.document").innerText();
  check(
    "пустая подпись возвращает «подпись / ФИО»",
    !clearedText.includes(INITIALS) && clearedText.includes("подпись / ФИО"),
  );
  // Публичная страница при пустой настройке не падает: строки подписи просто нет.
  const clearedPublic = await anonPage.goto(shareUrl);
  const clearedPublicText = await anonPage.locator("article.document").first().innerText();
  check(
    "публичная схема при пустой настройке открывается",
    clearedPublic?.status() === 200 && !clearedPublicText.includes(INITIALS),
    String(clearedPublic?.status()),
  );
} finally {
  await browser.close();
}

const failed = checks.filter((c) => !c.ok);
if (failed.length > 0) {
  console.error(`\nПровалено ${failed.length} из ${checks.length}`);
  process.exit(1);
}
console.log(`\nВсе ${checks.length} проверок прошли`);
