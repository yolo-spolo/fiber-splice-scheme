import { beforeEach, describe, expect, it, vi } from "vitest";

const hasValidSession = vi.fn();
const projectCreate = vi.fn();
const projectUpdate = vi.fn();
const projectDelete = vi.fn();
const closureCreate = vi.fn();
const closureFindFirst = vi.fn();

vi.mock("@/lib/session", () => ({ hasValidSession }));
vi.mock("@/lib/cable-types", () => ({ CLOSURE_KINDS: ["МУФТА"] }));
vi.mock("@/lib/edit-access", () => ({ resolveEditor: vi.fn() }));
vi.mock("@/lib/history", () => ({ logHistory: vi.fn() }));
vi.mock("@/lib/labels", () => ({ STATUS_LABELS: {} }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    project: { create: projectCreate, update: projectUpdate, delete: projectDelete },
    closure: { create: closureCreate, findFirst: closureFindFirst },
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

const { createProject, updateProject, deleteProject } = await import("./projects");
const { createClosure } = await import("./closures");

const projectForm = new FormData();
projectForm.set("name", "ТЕСТ объект");

const closureForm = new FormData();
closureForm.set("projectId", "project-1");
closureForm.set("number", "ТЕСТ-1");
closureForm.set("kind", "МУФТА");

describe("owner-only actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hasValidSession.mockResolvedValue(false);
  });

  it("не создаёт объект без сессии владельца", async () => {
    await expect(createProject(projectForm)).resolves.toEqual({
      error: "Создавать объекты может только владелец",
    });
    expect(projectCreate).not.toHaveBeenCalled();
  });

  it("не редактирует объект без сессии владельца", async () => {
    await expect(updateProject("project-1", projectForm)).resolves.toEqual({
      error: "Редактировать объекты может только владелец",
    });
    expect(projectUpdate).not.toHaveBeenCalled();
  });

  it("не удаляет объект без сессии владельца", async () => {
    await expect(deleteProject("project-1")).resolves.toEqual({
      error: "Удалять объекты может только владелец",
    });
    expect(projectDelete).not.toHaveBeenCalled();
  });

  it("не создаёт муфту гостю, даже если у него есть edit-ссылка", async () => {
    // Edit-ссылка не создаёт owner-сессию, поэтому hasValidSession остаётся false.
    await expect(createClosure(closureForm)).resolves.toEqual({
      error: "Создавать муфты может только владелец",
    });
    expect(closureFindFirst).not.toHaveBeenCalled();
    expect(closureCreate).not.toHaveBeenCalled();
  });
});
