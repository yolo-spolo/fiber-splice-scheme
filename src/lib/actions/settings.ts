"use server";

import { revalidatePath } from "next/cache";
import { hasValidSession, requireSession } from "@/lib/session";
import { saveSignerInitials } from "@/lib/signer";

export type SignerSaveState = { ok: true; value: string } | { error: string };

/**
 * Подпись исполнителя — на всю установку, поэтому право одно: владелец
 * установки. `requireSession` уводит незалогиненного на вход, а проверка
 * после неё страхует вызов действия в обход страницы: тогда ответом будет
 * сообщение, а не немой редирект.
 */
export async function saveSignerAction(
  _prev: SignerSaveState | { ok: true } | null,
  formData: FormData,
): Promise<SignerSaveState> {
  await requireSession("/settings");
  if (!(await hasValidSession())) {
    return { error: "Менять подпись может только владелец установки" };
  }

  const raw = formData.get("initials");
  const result = await saveSignerInitials(typeof raw === "string" ? raw : "");
  if (!result.ok) return { error: result.error };

  revalidatePath("/settings");
  return { ok: true, value: result.value };
}
