"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  actorCanEditClosure,
  EDIT_FORBIDDEN,
  resolveActor,
  resolveEditor,
} from "@/lib/edit-access";
import { logHistory } from "@/lib/history";
import { editClosureRecord } from "./guard";

const createSchema = z.object({
  closureId: z.string().min(1),
  fiberAId: z.string().min(1),
  fiberBId: z.string().min(1),
  cassetteId: z.string().optional(),
  kind: z.enum(["FUSION", "MECHANICAL", "PIGTAIL", "SPLITTER", "TRANSIT"]).optional(),
  lossDb: z.union([z.coerce.number().min(0).max(99), z.literal("")]).optional(),
  note: z.string().trim().max(500).optional(),
});

const updateLossSchema = z.object({
  id: z.string().min(1),
  lossDb: z.number().min(0).max(99).nullable(),
});

class SpliceConflictError extends Error {}

/**
 * A fiber can take part in just one splice. PostgreSQL advisory transaction
 * locks make that rule atomic without adding a redundant lock table: every
 * splice-creation path takes the same locks in a stable order before it reads
 * existing splices or writes a new one. hash collisions can only serialize
 * unrelated work; they cannot admit an invalid splice.
 *
 * `$executeRaw`, not `$queryRaw`: the lock function returns `void`, and Prisma
 * refuses to deserialize a `void` column (P2010). The command runs either way,
 * but `$queryRaw` turns a successful lock into a failed action.
 */
async function lockFibersForSplicing(tx: Prisma.TransactionClient, fiberIds: string[]) {
  for (const fiberId of [...new Set(fiberIds)].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${fiberId}))`;
  }
}

async function findBusySplice(tx: Prisma.TransactionClient, fiberIds: string[]) {
  return tx.splice.findFirst({
    where: {
      OR: [{ fiberAId: { in: fiberIds } }, { fiberBId: { in: fiberIds } }],
    },
    include: { fiberA: { include: { cable: true } }, fiberB: { include: { cable: true } } },
  });
}

function busySpliceError(busy: NonNullable<Awaited<ReturnType<typeof findBusySplice>>>) {
  return `Волокно уже сварено: ${busy.fiberA.cable.label} М${busy.fiberA.moduleIndex} В${busy.fiberA.position} ↔ ${busy.fiberB.cable.label} М${busy.fiberB.moduleIndex} В${busy.fiberB.position}`;
}

export async function createSplice(formData: FormData) {
  const shareToken = String(formData.get("shareToken") ?? "") || null;
  const auth = await resolveEditor(shareToken, String(formData.get("closureId") ?? ""));
  if ("error" in auth) return { error: auth.error };

  const parsed = createSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Проверьте данные сварки" };
  const d = parsed.data;

  if (d.fiberAId === d.fiberBId) return { error: "Нельзя сварить волокно с самим собой" };

  const [fiberA, fiberB] = await Promise.all([
    prisma.fiber.findUnique({ where: { id: d.fiberAId }, include: { cable: true } }),
    prisma.fiber.findUnique({ where: { id: d.fiberBId }, include: { cable: true } }),
  ]);
  if (!fiberA || !fiberB) return { error: "Волокно не найдено" };
  if (fiberA.cable.closureId !== d.closureId || fiberB.cable.closureId !== d.closureId) {
    return { error: "Волокна из другой муфты" };
  }
  if (d.cassetteId) {
    const cassette = await prisma.cassette.findFirst({
      where: { id: d.cassetteId, closureId: d.closureId },
      select: { id: true },
    });
    if (!cassette) return { error: "Кассета не принадлежит этой муфте" };
  }

  const fiberName = (fiber: typeof fiberA) => `${fiber.cable.label} М${fiber.moduleIndex} В${fiber.position}`;

  try {
    const splice = await prisma.$transaction(async (tx) => {
      await lockFibersForSplicing(tx, [d.fiberAId, d.fiberBId]);
      const busy = await findBusySplice(tx, [d.fiberAId, d.fiberBId]);
      if (busy) throw new SpliceConflictError(busySpliceError(busy));

      const created = await tx.splice.create({
        data: {
          closureId: d.closureId,
          fiberAId: d.fiberAId,
          fiberBId: d.fiberBId,
          cassetteId: d.cassetteId || null,
          kind: d.kind ?? "FUSION",
          lossDb: d.lossDb === "" || d.lossDb == null ? null : Number(d.lossDb),
          note: d.note?.trim() || null,
          splicedAt: new Date(),
        },
      });
      await tx.fiber.updateMany({
        where: { id: { in: [d.fiberAId, d.fiberBId] } },
        data: { status: "SPLICED" },
      });
      await logHistory(tx, auth.actor, d.closureId, {
        action: "spliceCreate",
        summary: `${fiberName(fiberA)} ↔ ${fiberName(fiberB)}`,
        after: { fiberAId: d.fiberAId, fiberBId: d.fiberBId, kind: d.kind ?? "FUSION" },
        targetId: created.id,
      });
      return created;
    });

    revalidatePath(`/closures/${d.closureId}`);
    return { ok: true, spliceId: splice.id };
  } catch (error) {
    if (error instanceof SpliceConflictError) return { error: error.message };
    throw error;
  }
}

export async function deleteSplice(id: string, shareToken?: string | null) {
  return editClosureRecord({
    shareToken,
    notFound: "Сварка не найдена",
    scope: async () => {
      const row = await prisma.splice.findUnique({
        where: { id },
        include: {
          fiberA: { include: { cable: true } },
          fiberB: { include: { cable: true } },
        },
      });
      return row ? { closureId: row.closureId, row } : null;
    },
    write: async (tx, existing) => {
      const removed = await tx.splice.delete({ where: { id } });
      // Волокна, у которых не осталось сварки, снова свободны — иначе они
      // висят в статусе «сварено» без существующей сварки.
      for (const fiberId of [removed.fiberAId, removed.fiberBId]) {
        const remaining = await tx.splice.count({
          where: { OR: [{ fiberAId: fiberId }, { fiberBId: fiberId }] },
        });
        if (remaining === 0) {
          await tx.fiber.update({ where: { id: fiberId }, data: { status: "FREE" } });
        }
      }
      return {
        action: "spliceDelete",
        summary: `${existing.fiberA.cable.label} М${existing.fiberA.moduleIndex} В${existing.fiberA.position} ↔ ${existing.fiberB.cable.label} М${existing.fiberB.moduleIndex} В${existing.fiberB.position}`,
        targetId: removed.id,
      };
    },
  });
}

export async function updateSpliceLoss(id: string, lossDb: number | null, shareToken?: string | null) {
  const parsed = updateLossSchema.safeParse({ id, lossDb });
  if (!parsed.success) return { error: "Проверьте значение затухания" };

  return editClosureRecord({
    shareToken,
    notFound: "Сварка не найдена",
    scope: async () => {
      const row = await prisma.splice.findUnique({
        where: { id },
        select: { closureId: true, lossDb: true },
      });
      return row ? { closureId: row.closureId, row } : null;
    },
    write: async (tx, existing) => {
      await tx.splice.update({ where: { id }, data: { lossDb: parsed.data.lossDb } });
      return {
        action: "spliceLoss",
        summary: `${existing.lossDb ?? "—"} → ${parsed.data.lossDb ?? "—"} дБ`,
        before: { lossDb: existing.lossDb },
        after: { lossDb: parsed.data.lossDb },
        targetId: id,
      };
    },
  });
}

/**
 * Прямая автосварка: сопоставляет свободные волокна двух кабелей по порядку
 * (1-е с 1-м, 2-е со 2-м и т.д.). Так 12-волоконный кабель корректно
 * сваривается с освободившимся модулем 24-волоконного — как делают на практике.
 */
export async function autoSpliceStraight(
  closureId: string,
  cableAId: string,
  cableBId: string,
  cassetteId?: string,
  shareToken?: string | null,
) {
  const auth = await resolveEditor(shareToken, closureId);
  if ("error" in auth) return { error: auth.error };
  if (cableAId === cableBId) return { error: "Выберите два разных кабеля" };

  const [cables, cassette] = await Promise.all([
    prisma.cable.findMany({
      where: { id: { in: [cableAId, cableBId] } },
      select: { id: true, closureId: true },
    }),
    cassetteId
      ? prisma.cassette.findFirst({
          where: { id: cassetteId, closureId },
          select: { id: true },
        })
      : null,
  ]);
  if (cables.length !== 2 || cables.some((cable) => cable.closureId !== closureId)) {
    return { error: "Кабели не принадлежат этой муфте" };
  }
  if (cassetteId && !cassette) return { error: "Кассета не принадлежит этой муфте" };

  const [fibersA, fibersB] = await Promise.all([
    prisma.fiber.findMany({
      where: { cableId: cableAId },
      orderBy: [{ moduleIndex: "asc" }, { position: "asc" }],
    }),
    prisma.fiber.findMany({
      where: { cableId: cableBId },
      orderBy: [{ moduleIndex: "asc" }, { position: "asc" }],
    }),
  ]);

  const count = await prisma.$transaction(async (tx) => {
    // Lock every candidate, not only a pair chosen from a stale pre-transaction
    // read. A manual splice and two auto-splices therefore serialize together.
    await lockFibersForSplicing(tx, [...fibersA.map((fiber) => fiber.id), ...fibersB.map((fiber) => fiber.id)]);
    const occupied = await tx.splice.findMany({
      where: {
        OR: [
          { fiberA: { cableId: { in: [cableAId, cableBId] } } },
          { fiberB: { cableId: { in: [cableAId, cableBId] } } },
        ],
      },
      select: { fiberAId: true, fiberBId: true },
    });
    const busy = new Set(occupied.flatMap((s) => [s.fiberAId, s.fiberBId]));
    const freeA = fibersA.filter((fiber) => !busy.has(fiber.id));
    const freeB = fibersB.filter((fiber) => !busy.has(fiber.id));
    const pairs: { a: string; b: string }[] = [];
    const limit = Math.min(freeA.length, freeB.length);
    for (let i = 0; i < limit; i += 1) pairs.push({ a: freeA[i].id, b: freeB[i].id });

    if (pairs.length === 0) return 0;

    for (const p of pairs) {
      await tx.splice.create({
        data: {
          closureId,
          fiberAId: p.a,
          fiberBId: p.b,
          cassetteId: cassetteId || null,
          kind: "FUSION",
          splicedAt: new Date(),
        },
      });
    }
    await tx.fiber.updateMany({
      where: { id: { in: pairs.flatMap((p) => [p.a, p.b]) } },
      data: { status: "SPLICED" },
    });
    // Автосварка — одна запись на пачку: иначе история из 12 строк на кнопку
    // вытеснит всё остальное и её невозможно будет прочитать.
    await logHistory(tx, auth.actor, closureId, {
      action: "spliceCreate",
      summary: `прямая сварка: ${pairs.length} пар`,
      after: { pairs: pairs.length },
    });
    return pairs.length;
  });

  if (count === 0) return { error: "Нет свободных пар для прямой сварки" };

  revalidatePath(`/closures/${closureId}`);
  return { ok: true, count };
}

export async function setFiberStatus(
  fiberId: string,
  status: "FREE" | "TRANSIT" | "DAMAGED",
  shareToken?: string | null,
) {
  // Порядок как в guard.ts: сначала «кто», потом чтение. Иначе проверка
  // «волокно участвует в сварке» отвечает постороннему, существует ли жила.
  const resolved = await resolveActor(shareToken);
  if ("error" in resolved) return { error: resolved.error };

  if (status === "FREE") {
    const linked = await prisma.splice.count({
      where: { OR: [{ fiberAId: fiberId }, { fiberBId: fiberId }] },
    });
    if (linked > 0) {
      return { error: "Волокно участвует в сварке — сначала удалите сварку" };
    }
  }
  const current = await prisma.fiber.findUnique({
    where: { id: fiberId },
    include: { cable: true },
  });
  if (!current) {
    return { error: resolved.actor.kind === "owner" ? "Волокно не найдено" : EDIT_FORBIDDEN };
  }
  if (!(await actorCanEditClosure(resolved.actor, current.cable.closureId))) {
    return { error: EDIT_FORBIDDEN };
  }

  const fiber = await prisma.$transaction(async (tx) => {
    const updated = await tx.fiber.update({
      where: { id: fiberId },
      data: { status },
      include: { cable: true },
    });
    await logHistory(tx, resolved.actor, updated.cable.closureId, {
      action: "fiberStatus",
      summary: `${updated.cable.label} М${updated.moduleIndex} В${updated.position}: ${current.status} → ${status}`,
      before: { status: current.status },
      after: { status },
      targetId: fiberId,
    });
    return updated;
  });
  revalidatePath(`/closures/${fiber.cable.closureId}`);
  return { ok: true };
}

/**
 * Смена цвета жилы. Разрешена в любой момент, в том числе для уже сваренного
 * волокна: на практике цвет уточняют прямо во время монтажа.
 */
export async function setFiberColor(fiberId: string, colorCode: number, shareToken?: string | null) {
  if (!Number.isInteger(colorCode) || colorCode < 0 || colorCode > 23) {
    return { error: "Некорректный цвет" };
  }
  const resolved = await resolveActor(shareToken);
  if ("error" in resolved) return { error: resolved.error };

  const current = await prisma.fiber.findUnique({
    where: { id: fiberId },
    include: { cable: true },
  });
  if (!current) {
    return { error: resolved.actor.kind === "owner" ? "Волокно не найдено" : EDIT_FORBIDDEN };
  }
  if (!(await actorCanEditClosure(resolved.actor, current.cable.closureId))) {
    return { error: EDIT_FORBIDDEN };
  }

  const fiber = await prisma.$transaction(async (tx) => {
    const updated = await tx.fiber.update({
      where: { id: fiberId },
      data: { colorCode },
      include: { cable: true },
    });
    await logHistory(tx, resolved.actor, updated.cable.closureId, {
      action: "fiberColor",
      summary: `${updated.cable.label} М${updated.moduleIndex} В${updated.position}: ${current.colorCode} → ${colorCode}`,
      before: { colorCode: current.colorCode },
      after: { colorCode },
      targetId: fiberId,
    });
    return updated;
  });
  revalidatePath(`/closures/${fiber.cable.closureId}`);
  return { ok: true, colorCode };
}

/**
 * Подпись волокна — «для какого абонента или объекта». Пишется в Fiber.label
 * и попадает в документ: по подписи монтажник находит нужную жилу быстрее,
 * чем по номеру модуля и позиции.
 */
export async function setFiberLabel(fiberId: string, label: string, shareToken?: string | null) {
  const resolved = await resolveActor(shareToken);
  if ("error" in resolved) return { error: resolved.error };

  const current = await prisma.fiber.findUnique({
    where: { id: fiberId },
    include: { cable: true },
  });
  if (!current) {
    return { error: resolved.actor.kind === "owner" ? "Волокно не найдено" : EDIT_FORBIDDEN };
  }
  if (!(await actorCanEditClosure(resolved.actor, current.cable.closureId))) {
    return { error: EDIT_FORBIDDEN };
  }

  const next = label.replace(/\s+/g, " ").trim().slice(0, 120) || null;
  if (next === current.label) return { ok: true, label: next };

  const fiber = await prisma.$transaction(async (tx) => {
    const updated = await tx.fiber.update({
      where: { id: fiberId },
      data: { label: next },
      include: { cable: true },
    });
    await logHistory(tx, resolved.actor, updated.cable.closureId, {
      action: "fiberLabel",
      summary: `${updated.cable.label} М${updated.moduleIndex} В${updated.position}: ${current.label ?? "без подписи"} → ${next ?? "без подписи"}`,
      before: { label: current.label },
      after: { label: next },
      targetId: fiberId,
    });
    return updated;
  });
  revalidatePath(`/closures/${fiber.cable.closureId}`);
  revalidatePath(`/closures/${fiber.cable.closureId}/splice`);
  return { ok: true, label: next };
}
