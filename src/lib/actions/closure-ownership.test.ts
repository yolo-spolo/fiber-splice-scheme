import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveEditor = vi.fn();
const fiberFindUnique = vi.fn();
const cassetteFindFirst = vi.fn();
const cableFindMany = vi.fn();
const spliceFindFirst = vi.fn();
const transaction = vi.fn();
const photoAggregate = vi.fn();
const saveImage = vi.fn();

vi.mock("@/lib/edit-access", () => ({
  resolveEditor,
  resolveActor: vi.fn(),
  actorCanEditClosure: vi.fn(),
  EDIT_FORBIDDEN: "нет доступа",
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    fiber: { findUnique: fiberFindUnique, findMany: vi.fn() },
    cassette: { findFirst: cassetteFindFirst },
    cable: { findMany: cableFindMany },
    splice: { findFirst: spliceFindFirst, findMany: vi.fn() },
    photo: { aggregate: photoAggregate },
    $transaction: transaction,
  },
}));
vi.mock("@/lib/history", () => ({ logHistory: vi.fn() }));
vi.mock("@/lib/storage", () => ({ removeImage: vi.fn(), saveImage }));
vi.mock("./guard", () => ({ editClosureRecord: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { createSplice, autoSpliceStraight } = await import("./splices");
const { uploadPhoto } = await import("./photos");

const CLOSURE_ID = "closure-a";

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe("проверка принадлежности данных муфте", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveEditor.mockResolvedValue({ actor: { kind: "owner", name: "Владелец", shareId: null } });
  });

  it("не создаёт сварку с кассетой другой муфты", async () => {
    fiberFindUnique
      .mockResolvedValueOnce({ id: "fiber-a", cable: { closureId: CLOSURE_ID, label: "A" } })
      .mockResolvedValueOnce({ id: "fiber-b", cable: { closureId: CLOSURE_ID, label: "B" } });
    cassetteFindFirst.mockResolvedValue(null);

    await expect(
      createSplice(
        form({ closureId: CLOSURE_ID, fiberAId: "fiber-a", fiberBId: "fiber-b", cassetteId: "cassette-b" }),
      ),
    ).resolves.toEqual({ error: "Кассета не принадлежит этой муфте" });

    expect(cassetteFindFirst).toHaveBeenCalledWith({
      where: { id: "cassette-b", closureId: CLOSURE_ID },
      select: { id: true },
    });
    expect(transaction).not.toHaveBeenCalled();
  });

  it("не сохраняет фото в кассету другой муфты", async () => {
    cassetteFindFirst.mockResolvedValue(null);
    const data = form({ closureId: CLOSURE_ID, cassetteId: "cassette-b" });
    data.set("file", new File(["image"], "test.png", { type: "image/png" }));

    await expect(uploadPhoto(data)).resolves.toEqual({ error: "Кассета не принадлежит этой муфте" });

    expect(saveImage).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each(["cable-a", "cable-b"])("не запускает автосварку с чужим %s", async (foreignCableId) => {
    cableFindMany.mockResolvedValue([
      { id: "cable-a", closureId: foreignCableId === "cable-a" ? "closure-b" : CLOSURE_ID },
      { id: "cable-b", closureId: foreignCableId === "cable-b" ? "closure-b" : CLOSURE_ID },
    ]);

    await expect(autoSpliceStraight(CLOSURE_ID, "cable-a", "cable-b")).resolves.toEqual({
      error: "Кабели не принадлежат этой муфте",
    });

    expect(transaction).not.toHaveBeenCalled();
  });

  it("не запускает автосварку с кассетой другой муфты", async () => {
    cableFindMany.mockResolvedValue([
      { id: "cable-a", closureId: CLOSURE_ID },
      { id: "cable-b", closureId: CLOSURE_ID },
    ]);
    cassetteFindFirst.mockResolvedValue(null);

    await expect(autoSpliceStraight(CLOSURE_ID, "cable-a", "cable-b", "cassette-b")).resolves.toEqual({
      error: "Кассета не принадлежит этой муфте",
    });

    expect(transaction).not.toHaveBeenCalled();
  });
});
