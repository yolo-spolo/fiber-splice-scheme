import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveEditor = vi.fn();
const fiberFindUnique = vi.fn();
const fiberFindMany = vi.fn();
const cableFindMany = vi.fn();
const transaction = vi.fn();
const executeRaw = vi.fn();
const queryRaw = vi.fn();
const spliceFindFirst = vi.fn();
const spliceFindMany = vi.fn();
const spliceCreate = vi.fn();
const fiberUpdateMany = vi.fn();

vi.mock("@/lib/edit-access", () => ({
  resolveEditor,
  resolveActor: vi.fn(),
  actorCanEditClosure: vi.fn(),
  EDIT_FORBIDDEN: "нет доступа",
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    fiber: { findUnique: fiberFindUnique, findMany: fiberFindMany },
    cable: { findMany: cableFindMany },
    cassette: { findFirst: vi.fn() },
    splice: { findFirst: vi.fn(), findMany: vi.fn() },
    $transaction: transaction,
  },
}));
vi.mock("@/lib/history", () => ({ logHistory: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { autoSpliceStraight, createSplice } = await import("./splices");

const CLOSURE_ID = "closure-a";
const owner = { actor: { kind: "owner", name: "Владелец", shareId: null } };

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

function fiber(id: string, label: string) {
  return { id, moduleIndex: 1, position: 1, cable: { closureId: CLOSURE_ID, label } };
}

describe("атомарная защита создания сварок", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveEditor.mockResolvedValue(owner);
    transaction.mockImplementation((callback: (tx: unknown) => unknown) =>
      callback({
        $executeRaw: executeRaw,
        // Prisma cannot deserialize `pg_advisory_xact_lock`, which returns
        // `void`: `$queryRaw` fails with P2010 while `$executeRaw` works.
        // Reaching this mock means the lock went through the wrong method.
        $queryRaw: queryRaw,
        splice: { findFirst: spliceFindFirst, findMany: spliceFindMany, create: spliceCreate },
        fiber: { updateMany: fiberUpdateMany },
      }),
    );
    executeRaw.mockResolvedValue(0);
    queryRaw.mockRejectedValue(new Error("Failed to deserialize column of type 'void'"));
  });

  it("берёт блокировку через $executeRaw, потому что $queryRaw не читает void", async () => {
    fiberFindUnique.mockResolvedValueOnce(fiber("fiber-a", "A")).mockResolvedValueOnce(fiber("fiber-b", "B"));
    spliceFindFirst.mockResolvedValue(null);
    spliceCreate.mockResolvedValue({ id: "splice-new" });
    fiberUpdateMany.mockResolvedValue({ count: 2 });

    await createSplice(form({ closureId: CLOSURE_ID, fiberAId: "fiber-a", fiberBId: "fiber-b" }));

    expect(queryRaw).not.toHaveBeenCalled();
    expect(executeRaw).toHaveBeenCalledTimes(2);
    expect(spliceCreate).toHaveBeenCalledTimes(1);
  });

  it("отклоняет обратную пару, появившуюся перед записью после ожидания блокировки", async () => {
    fiberFindUnique.mockResolvedValueOnce(fiber("fiber-a", "A")).mockResolvedValueOnce(fiber("fiber-b", "B"));
    // Another request has committed B–A while this request was waiting for
    // the advisory locks. It must be treated exactly like A–B.
    spliceFindFirst.mockResolvedValue({
      fiberA: { moduleIndex: 1, position: 1, cable: { label: "B" } },
      fiberB: { moduleIndex: 1, position: 1, cable: { label: "A" } },
    });

    await expect(
      createSplice(form({ closureId: CLOSURE_ID, fiberAId: "fiber-a", fiberBId: "fiber-b" })),
    ).resolves.toEqual({ error: "Волокно уже сварено: B М1 В1 ↔ A М1 В1" });

    expect(executeRaw).toHaveBeenCalledTimes(2);
    expect(spliceFindFirst).toHaveBeenCalledWith({
      where: {
        OR: [{ fiberAId: { in: ["fiber-a", "fiber-b"] } }, { fiberBId: { in: ["fiber-a", "fiber-b"] } }],
      },
      include: { fiberA: { include: { cable: true } }, fiberB: { include: { cable: true } } },
    });
    expect(spliceCreate).not.toHaveBeenCalled();
  });

  it("автосварка после блокировки не использует пару, занятую конкурентным запросом", async () => {
    cableFindMany.mockResolvedValue([
      { id: "cable-a", closureId: CLOSURE_ID },
      { id: "cable-b", closureId: CLOSURE_ID },
    ]);
    fiberFindMany
      .mockResolvedValueOnce([{ id: "fiber-a" }])
      .mockResolvedValueOnce([{ id: "fiber-b" }]);
    spliceFindMany.mockResolvedValue([{ fiberAId: "fiber-b", fiberBId: "fiber-a" }]);

    await expect(autoSpliceStraight(CLOSURE_ID, "cable-a", "cable-b")).resolves.toEqual({
      error: "Нет свободных пар для прямой сварки",
    });

    expect(executeRaw).toHaveBeenCalledTimes(2);
    expect(spliceFindMany).toHaveBeenCalledTimes(1);
    expect(spliceCreate).not.toHaveBeenCalled();
  });
});
