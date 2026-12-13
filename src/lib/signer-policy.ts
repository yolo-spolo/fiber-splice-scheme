/**
 * Правила подписи без серверных зависимостей: те же функции нужны форме
 * (клиент) и серверному действию. Как `password-policy.ts` у пароля, файл
 * держит только чистые функции — поэтому Prisma здесь нет.
 */

/** Сколько знаков в подписи. «Иванов И. И.» — 11, сорока хватает с запасом. */
export const SIGNER_MAX_LENGTH = 40;

/**
 * Буквы (кириллица и латиница), точка, дефис и пробелы. Цифры и эмодзи
 * вычищаются: в строке подписи им не место, а отказ на цифре в фамилии
 * («Иванов-2») только запутал бы. Очистка молчаливая — см. `validateInitials`.
 */
const ALLOWED = /[^\p{L}\s.-]/gu;

/**
 * Приводит введённое к виду для хранения: вычищает посторонние знаки,
 * схлопывает пробелы, обрезает края и длину. Пустая строка — законное
 * значение, оно стирает подпись.
 */
export function normalizeInitials(raw: string | null | undefined): string {
  return (raw ?? "")
    .replace(ALLOWED, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, SIGNER_MAX_LENGTH)
    .trim();
}

export type InitialsCheck = { ok: true; value: string } | { ok: false; error: string };

/**
 * Проверка для формы. Запрещённые знаки не отклоняются, а вычищаются: так
 * вставленное из мессенджера «Иванов И. И. 👍» сохранится без эмодзи, а не
 * заставит человека искать, что именно не понравилось. Слишком длинное —
 * отклоняется с внятным сообщением: обрезка до сорока знаков молча съела бы
 * часть фамилии.
 */
export function validateInitials(raw: string | null | undefined): InitialsCheck {
  const value = (raw ?? "").replace(ALLOWED, "").replace(/\s+/g, " ").trim();
  if (value.length > SIGNER_MAX_LENGTH) {
    return {
      ok: false,
      error: `Подпись длиннее ${SIGNER_MAX_LENGTH} символов — сократите до «Иванов И. И.»`,
    };
  }
  return { ok: true, value };
}
