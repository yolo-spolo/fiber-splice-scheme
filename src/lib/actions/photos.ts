"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { removeImage, saveImage } from "@/lib/storage";
import { resolveEditor } from "@/lib/edit-access";
import { logHistory } from "@/lib/history";
import { editClosureRecord } from "./guard";

const MAX_BYTES = 12 * 1024 * 1024;
const MAX_PINS_PER_PHOTO = 100;
const MAX_PIN_LABEL_LENGTH = 120;
const MAX_PHOTO_CAPTION_LENGTH = 500;

const pinSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  refType: z.enum(["cassette", "splice", "cable"]),
  refId: z.string().min(1),
  label: z.string().trim().max(MAX_PIN_LABEL_LENGTH),
});

const savePhotoPinsSchema = z.object({
  id: z.string().min(1),
  pins: z.array(pinSchema).max(MAX_PINS_PER_PHOTO),
  caption: z.string().trim().max(MAX_PHOTO_CAPTION_LENGTH).optional(),
});

class InvalidPinReferenceError extends Error {}

export async function uploadPhoto(formData: FormData) {
  const closureId = String(formData.get("closureId") ?? "");
  const cassetteId = String(formData.get("cassetteId") ?? "");
  const caption = String(formData.get("caption") ?? "").trim();
  const shareToken = String(formData.get("shareToken") ?? "") || null;
  const file = formData.get("file");

  if (!closureId) return { error: "Не указана муфта" };
  const auth = await resolveEditor(shareToken, closureId);
  if ("error" in auth) return { error: auth.error };
  if (!(file instanceof File) || file.size === 0) return { error: "Выберите фото" };
  if (!file.type.startsWith("image/")) return { error: "Файл не является изображением" };
  if (file.size > MAX_BYTES) return { error: "Фото больше 12 МБ" };
  if (cassetteId) {
    const cassette = await prisma.cassette.findFirst({
      where: { id: cassetteId, closureId },
      select: { id: true },
    });
    if (!cassette) return { error: "Кассета не принадлежит этой муфте" };
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const saved = await saveImage(closureId, buffer);

  const last = await prisma.photo.aggregate({ where: { closureId }, _max: { order: true } });

  await prisma.$transaction(async (tx) => {
    const photo = await tx.photo.create({
      data: {
        closureId,
        cassetteId: cassetteId || null,
        file: saved.file,
        thumb: saved.thumb,
        width: saved.width,
        height: saved.height,
        caption: caption || null,
        order: (last._max.order ?? -1) + 1,
      },
      select: { id: true },
    });
    await logHistory(tx, auth.actor, closureId, {
      action: "photoUpload",
      summary: caption || "фото муфты",
      targetId: photo.id,
    });
  });

  revalidatePath(`/closures/${closureId}`);
  return { ok: true };
}

export async function deletePhoto(id: string, shareToken?: string | null) {
  const removedFiles: { file: string; thumb: string }[] = [];
  const result = await editClosureRecord({
    shareToken,
    notFound: "Фото не найдено",
    scope: async () => {
      const row = await prisma.photo.findUnique({ where: { id } });
      return row ? { closureId: row.closureId, row } : null;
    },
    write: async (tx) => {
      const removed = await tx.photo.delete({ where: { id } });
      removedFiles.push({ file: removed.file, thumb: removed.thumb });
      return {
        action: "photoDelete",
        summary: removed.caption ?? "фото муфты",
        targetId: id,
      };
    },
  });
  // Файлы удаляем только после успешной транзакции: если она упала,
  // запись в базе осталась бы со ссылкой на несуществующий файл.
  if ("ok" in result) {
    for (const files of removedFiles) {
      await removeImage(files.file);
      await removeImage(files.thumb);
    }
  }
  return result;
}

export type Pin = {
  x: number;
  y: number;
  refType: "cassette" | "splice" | "cable";
  refId: string;
  label: string;
};

export async function savePhotoPins(
  id: string,
  pins: Pin[],
  caption?: string,
  shareToken?: string | null,
) {
  const parsed = savePhotoPinsSchema.safeParse({ id, pins, caption });
  if (!parsed.success) return { error: "Проверьте метки и подпись фото" };

  const nextPins = parsed.data.pins;
  const nextCaption = parsed.data.caption !== undefined ? parsed.data.caption || null : undefined;
  try {
    return await editClosureRecord({
      shareToken,
      notFound: "Фото не найдено",
      scope: async () => {
        const row = await prisma.photo.findUnique({
          where: { id: parsed.data.id },
          select: { closureId: true, caption: true, pins: true },
        });
        return row ? { closureId: row.closureId, row } : null;
      },
      write: async (tx, current) => {
        const references = {
          cassette: new Set(nextPins.filter((pin) => pin.refType === "cassette").map((pin) => pin.refId)),
          splice: new Set(nextPins.filter((pin) => pin.refType === "splice").map((pin) => pin.refId)),
          cable: new Set(nextPins.filter((pin) => pin.refType === "cable").map((pin) => pin.refId)),
        };
        const [cassettes, splices, cables] = await Promise.all([
          tx.cassette.findMany({ where: { id: { in: [...references.cassette] }, closureId: current.closureId }, select: { id: true } }),
          tx.splice.findMany({ where: { id: { in: [...references.splice] }, closureId: current.closureId }, select: { id: true } }),
          tx.cable.findMany({ where: { id: { in: [...references.cable] }, closureId: current.closureId }, select: { id: true } }),
        ]);
        if (
          cassettes.length !== references.cassette.size ||
          splices.length !== references.splice.size ||
          cables.length !== references.cable.size
        ) {
          throw new InvalidPinReferenceError();
        }

        await tx.photo.update({
          where: { id: parsed.data.id },
          data: {
            pins: nextPins,
            ...(nextCaption !== undefined ? { caption: nextCaption } : {}),
          },
        });
        return {
          action: "photoPins",
          summary: `меток: ${(current.pins as unknown[]).length} → ${nextPins.length}${nextCaption !== undefined && nextCaption !== current.caption ? ", подпись изменена" : ""}`,
          before: { pins: (current.pins as object) ?? [], caption: current.caption },
          after: { pins: nextPins as unknown as object, caption: nextCaption ?? current.caption },
          targetId: parsed.data.id,
        };
      },
    });
  } catch (error) {
    if (error instanceof InvalidPinReferenceError) {
      return { error: "Метка ссылается на запись из другой муфты или удалённую запись" };
    }
    throw error;
  }
}
