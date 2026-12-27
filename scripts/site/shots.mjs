/**
 * Кадры сайта: единственный список файлов, пропорций и размеров.
 *
 * Список нужен сразу двоим: сборка страниц обрезает кадры по пропорции сетки
 * и подставляет `width`/`height` в разметку, а скрипт съёмки проверяет, что
 * снятый кадр этой пропорции. Пока список жил в обоих файлах и в разметке,
 * они разошлись: страница документа объявляла 900×1666 там, где кадр 900×1609,
 * и вёрстка дёргалась при загрузке.
 *
 * Типы кадров:
 *   desktop  — окно 1600×900, кадр обрезается по центру сверху;
 *   portrait — телефон 414×736;
 *   tall     — длинный лист (документ A4, публичная страница): ширину задаём,
 *              высота получается из пропорции самого листа. Поэтому в SIZES
 *              у них только ширина, а настоящую высоту читает сборка.
 */
export const SHOTS = [
  { file: "01-objects.png", type: "desktop" },
  { file: "02-project.png", type: "desktop" },
  { file: "03-closure-cables.png", type: "desktop" },
  { file: "04-new-cable.png", type: "desktop" },
  { file: "05-splice-editor.png", type: "desktop" },
  { file: "06-splice-scheme.png", type: "desktop" },
  { file: "07-check.png", type: "desktop" },
  { file: "08-photo-pins.png", type: "desktop" },
  { file: "09-share-panel.png", type: "desktop" },
  // Документ и публичная страница — длинные листы: их не обрезаем и не
  // растягиваем, поэтому кадр держит свою пропорцию.
  { file: "10-document.png", type: "tall" },
  { file: "11-settings.png", type: "desktop" },
  { file: "12-public.png", type: "tall" },
  { file: "13-mobile-scheme.png", type: "portrait" },
];

/** Размер кадра после сборки. У `tall` только ширина: высота из листа. */
export const SIZES = {
  desktop: { width: 1600, height: 900 },
  portrait: { width: 414, height: 736 },
  tall: { width: 900 },
};

/** Пропорция кадра: ею проверяются снимок и обрезка. У `tall` её нет. */
export const RATIOS = {
  desktop: 16 / 9,
  portrait: 9 / 16,
  tall: null,
};

/** Длинный лист: пропорция не проверяется и не обрезается. */
export function isTall(shot) {
  return shot.type === "tall";
}

/**
 * Кадр из реестра вместе с размером и пропорцией типа.
 *
 * Съёмке нужны окна браузера, а они и есть размеры десктопа и телефона:
 * берём их отсюда, чтобы окно съёмки и обрезка кадра не разъехались.
 */
export function shotOf(file) {
  const shot = SHOTS.find((item) => item.file === file);
  if (!shot) throw new Error(`Кадра ${file} нет в реестре shots.mjs`);
  return { ...shot, size: SIZES[shot.type], ratio: RATIOS[shot.type], tall: isTall(shot) };
}

/** Имя для подстановки в разметку: `10-document.png` → `shot_10_document`. */
export function shotKey(file) {
  return `shot_${file.replace(/\.png$/, "").replace(/[^a-zA-Z0-9]+/g, "_")}`;
}

