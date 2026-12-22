import { beforeEach, describe, expect, it, vi } from "vitest";

const editClosureRecord = vi.fn();
const photoFindUnique = vi.fn();
const cassetteFindMany = vi.fn();
const spliceFindMany = vi.fn();
const cableFindMany = vi.fn();
const photoUpdate = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    photo: { findUnique: photoFindUnique },
  },
}));
vi.mock("@/lib/edit-access", () => ({
  resolveEditor: vi.fn(),
  resolveActor: vi.fn(),
  actorCanEditClosure: vi.fn(),
  EDIT_FORBIDDEN: "нет доступа",
}));
vi.mock("./guard", () => ({ editClosureRecord }));
vi.mock("@/lib/history", () => ({ logHistory: vi.fn() }));
vi.mock("@/lib/storage", () => ({ removeImage: vi.fn(), saveImage: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { updateCassette } = await import("./cassettes");
const { savePhotoPins } = await import("./photos");
const { updateSpliceLoss } = await import("./splices");

describe("runtime-валидация Server Actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([0, 97, 1.5, Number.NaN])("не обновляет кассету с недопустимой ёмкостью %s", async (capacity) => {
    await expect(updateCassette("cassette-a", capacity)).resolves.toEqual({ error: "Проверьте параметры кассеты" });
    expect(editClosureRecord).not.toHaveBeenCalled();
  });

  it("не обновляет кассету с чрезмерно длинной подписью", async () => {
    await expect(updateCassette("cassette-a", 12, "x".repeat(81))).resolves.toEqual({
      error: "Проверьте параметры кассеты",
    });
    expect(editClosureRecord).not.toHaveBeenCalled();
  });

  it.each([-0.01, 99.01, Number.NaN])("не сохраняет недопустимое затухание %s", async (lossDb) => {
    await expect(updateSpliceLoss("splice-a", lossDb)).resolves.toEqual({ error: "Проверьте значение затухания" });
    expect(editClosureRecord).not.toHaveBeenCalled();
  });

  it.each([
    [{ x: -0.01, y: 0.5, refType: "cassette", refId: "cassette-a", label: "Кассета" }],
    [{ x: 0.5, y: 1.01, refType: "cassette", refId: "cassette-a", label: "Кассета" }],
    [{ x: 0.5, y: 0.5, refType: "unknown", refId: "cassette-a", label: "Кассета" }],
    [{ x: 0.5, y: 0.5, refType: "cassette", refId: "cassette-a", label: "x".repeat(121) }],
    Array.from({ length: 101 }, () => ({ x: 0.5, y: 0.5, refType: "cassette", refId: "cassette-a", label: "Кассета" })),
  ])("не записывает некорректные метки", async (pins) => {
    await expect(savePhotoPins("photo-a", pins as never)).resolves.toEqual({ error: "Проверьте метки и подпись фото" });
    expect(editClosureRecord).not.toHaveBeenCalled();
  });

  it("не записывает слишком длинную подпись фото", async () => {
    await expect(savePhotoPins("photo-a", [], "x".repeat(501))).resolves.toEqual({
      error: "Проверьте метки и подпись фото",
    });
    expect(editClosureRecord).not.toHaveBeenCalled();
  });

  it("отклоняет метку, ссылающуюся на кассету другой муфты", async () => {
    photoFindUnique.mockResolvedValue({ closureId: "closure-a", caption: null, pins: [] });
    cassetteFindMany.mockResolvedValue([]);
    spliceFindMany.mockResolvedValue([]);
    cableFindMany.mockResolvedValue([]);
    editClosureRecord.mockImplementation(async ({ scope, write }) => {
      const scoped = await scope();
      return write(
        {
          cassette: { findMany: cassetteFindMany },
          splice: { findMany: spliceFindMany },
          cable: { findMany: cableFindMany },
          photo: { update: photoUpdate },
        },
        scoped.row,
      );
    });

    await expect(
      savePhotoPins("photo-a", [{ x: 0.5, y: 0.5, refType: "cassette", refId: "cassette-b", label: "Кассета" }]),
    ).resolves.toEqual({ error: "Метка ссылается на запись из другой муфты или удалённую запись" });

    expect(cassetteFindMany).toHaveBeenCalledWith({
      where: { id: { in: ["cassette-b"] }, closureId: "closure-a" },
      select: { id: true },
    });
    expect(photoUpdate).not.toHaveBeenCalled();
  });
});
