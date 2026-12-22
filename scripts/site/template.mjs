/**
 * Сборка страницы из макета и содержимого.
 *
 * Каждая страница в site/pages — обычный HTML, где встречаются:
 *
 *   <!--include:header-->   вставка части из site/partials;
 *   {{base}}                префикс сайта (пусто или /repo-name для Pages);
 *   {{version}}             версия приложения из package.json;
 *   {{nav_updates}}         aria-current="page" для активного пункта меню;
 *   {{content}}             содержимое из site/content/*.html.
 *
 * Шаблон подставляет только известные ключи и падает на неизвестных: забытая
 * подстановка — это опечатка, а не повод напечатать «{{...}}» пользователю.
 */
export const NAV_KEYS = ["features", "install", "updates", "document"];

export function navMarkup(page) {
  return {
    nav_features: page === "features" ? ' aria-current="page"' : "",
    nav_install: page === "install" ? ' aria-current="page"' : "",
    nav_updates: page === "updates" ? ' aria-current="page"' : "",
    nav_document: page === "document" ? ' aria-current="page"' : "",
  };
}

/** Подстановка в тексте позиционного значения (для шаблонов внутри страниц). */
export function fill(html, values) {
  return html.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    if (!(key in values)) {
      throw new Error(
        `Шаблон: неизвестная подстановка {{${key}}}. Известные: ${Object.keys(values).sort().join(", ")}`
      );
    }
    return String(values[key]);
  });
}
