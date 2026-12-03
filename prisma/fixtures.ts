/**
 * Заготовки схемы для сида и данных сценариев.
 *
 * Кабель с волокнами и прямая сварка собираются одинаково и там, и там:
 * сценарий `flow` рассчитывает на те же К1/К2 и те же двенадцать сварок, что
 * и демо-объект. Разъедутся заготовки — сценарий упадёт на пустой схеме.
 */
import type { PrismaClient } from "@prisma/client";
import { colorCodeForPosition } from "../src/lib/colors";

const MODULE_CAPACITY = 12;

export async function addCable(
  db: PrismaClient,
  closureId: string,
  cable: {
    label: string;
    type: string;
    fiberCount: number;
    order: number;
    from: string;
    to: string;
  },
) {
  const moduleCount = Math.ceil(cable.fiberCount / MODULE_CAPACITY);
  return db.cable.create({
    data: {
      closureId,
      label: cable.label,
      type: cable.type,
      fiberCount: cable.fiberCount,
      moduleCount,
      moduleCapacity: MODULE_CAPACITY,
      fromLocation: cable.from,
      toLocation: cable.to,
      order: cable.order,
      fibers: {
        create: Array.from({ length: cable.fiberCount }, (_, i) => ({
          moduleIndex: Math.floor(i / MODULE_CAPACITY) + 1,
          position: (i % MODULE_CAPACITY) + 1,
          colorCode: colorCodeForPosition((i % MODULE_CAPACITY) + 1),
        })),
      },
    },
    include: { fibers: { orderBy: [{ moduleIndex: "asc" }, { position: "asc" }] } },
  });
}

/**
 * Сваривает волокна двух кабелей по порядку: первое с первым, второе со
 * вторым. Столько пар, сколько помещается в оба кабеля.
 */
export async function spliceStraight(
  db: PrismaClient,
  input: {
    closureId: string;
    cassetteId: string;
    fiberAIds: string[];
    fiberBIds: string[];
    pairs: number;
  },
) {
  let done = 0;
  for (let i = 0; i < input.pairs; i += 1) {
    const a = input.fiberAIds[i];
    const b = input.fiberBIds[i];
    if (!a || !b) continue;
    await db.splice.create({
      data: {
        closureId: input.closureId,
        cassetteId: input.cassetteId,
        fiberAId: a,
        fiberBId: b,
        kind: "FUSION",
        lossDb: Number((0.03 + Math.random() * 0.12).toFixed(2)),
        splicedAt: new Date(),
      },
    });
    await db.fiber.updateMany({
      where: { id: { in: [a, b] } },
      data: { status: "SPLICED" },
    });
    done += 1;
  }
  return done;
}
