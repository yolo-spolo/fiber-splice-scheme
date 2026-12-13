import { prisma } from "@/lib/prisma";
import { normalizeInitials, validateInitials, type InitialsCheck } from "@/lib/signer-policy";

/** Ключ настройки: одни инициалы на всю установку, а не на муфту. */
export const SIGNER_KEY = "doc.signer";

export {
  normalizeInitials,
  SIGNER_MAX_LENGTH,
  validateInitials,
  type InitialsCheck,
} from "@/lib/signer-policy";

/**
 * Инициалы исполнителя для документа. Пустая настройка, отсутствующая строка
 * и битое значение дают `null`: документ печатает «подпись / ФИО», как раньше.
 */
export async function getSignerInitials(): Promise<string | null> {
  const row = await prisma.setting.findUnique({ where: { key: SIGNER_KEY } });
  if (!row || typeof row.value !== "object" || row.value === null) return null;
  const initials = (row.value as { initials?: unknown }).initials;
  if (typeof initials !== "string") return null;
  const value = normalizeInitials(initials);
  return value ? value : null;
}

/** Сохраняет подпись; пустая строка стирает настройку. */
export async function saveSignerInitials(raw: string): Promise<InitialsCheck> {
  const check = validateInitials(raw);
  if (!check.ok) return check;
  if (!check.value) {
    await prisma.setting.deleteMany({ where: { key: SIGNER_KEY } });
    return { ok: true, value: "" };
  }
  const value = { initials: check.value, updatedAt: new Date().toISOString() };
  await prisma.setting.upsert({
    where: { key: SIGNER_KEY },
    create: { key: SIGNER_KEY, value },
    update: { value },
  });
  return { ok: true, value: check.value };
}
