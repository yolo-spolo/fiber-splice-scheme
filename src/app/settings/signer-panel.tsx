"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { saveSignerAction, type SignerSaveState } from "@/lib/actions/settings";
import { SIGNER_MAX_LENGTH } from "@/lib/signer-policy";

/**
 * Подпись исполнителя: одна на всю установку. Форма обычная, на серверном
 * действии, — без отдельного API и без чтения ответа в браузере.
 */
export function SignerPanel({ initials }: { initials: string | null }) {
  const [state, formAction] = useActionState<SignerSaveState | null, FormData>(
    saveSignerAction,
    null,
  );

  return (
    <section className="card p-4">
      <h2 className="text-[15px]">Документ и подписи</h2>
      <p className="mt-0.5 mb-3 text-[12.5px] text-[var(--color-ink-500)]">
        Подпись попадает в блок подписей документа: в печать муфты и в файл для
        заказчика. Одна на всю установку — фамилия и инициалы сварщика.
      </p>
      <form action={formAction} className="space-y-2.5">
        <label className="block">
          <span className="label">Инициалы исполнителя</span>
          <input
            className="field"
            type="text"
            name="initials"
            defaultValue={initials ?? ""}
            maxLength={SIGNER_MAX_LENGTH + 20}
            placeholder="Иванов И. И."
            autoComplete="off"
          />
        </label>
        <p className="text-[11.5px] text-[var(--color-ink-400)]">
          Например: «Иванов И. И.». Пустое поле убирает подпись — в документе
          снова будет «подпись / ФИО».
        </p>

        {state && "error" in state && (
          <p className="rounded-lg bg-[var(--color-danger-soft)] px-3 py-2 text-[13px] font-medium text-[var(--color-danger)]">
            {state.error}
          </p>
        )}
        {state && "ok" in state && (
          <p className="rounded-lg bg-[var(--color-accent-soft)] px-3 py-2 text-[13px] font-medium text-[var(--color-accent)]">
            {state.value ? "Подпись сохранена." : "Подпись убрана из документа."}
          </p>
        )}

        <SignerSubmit />
      </form>
    </section>
  );
}

function SignerSubmit() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn btn-primary px-3 py-1.5 text-[13px]" disabled={pending}>
      {pending ? "Сохраняю…" : "Сохранить подпись"}
    </button>
  );
}
