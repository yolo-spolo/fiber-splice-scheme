import { describe, expect, it } from "vitest";
import { cableOrderMap, spliceSides } from "./splice-sides";

const cables = [
  { id: "kiev", order: 0 },
  { id: "kots", order: 1 },
];

const fibers = new Map([
  ["f1", { cableId: "kiev" }],
  ["f2", { cableId: "kots" }],
]);

describe("cableOrderMap", () => {
  it("берёт Cable.order, а без него — позицию в списке", () => {
    const map = cableOrderMap([{ id: "a" }, { id: "b", order: 5 }, { id: "c", order: null }]);
    expect(map.get("a")).toBe(0);
    expect(map.get("b")).toBe(5);
    expect(map.get("c")).toBe(2);
  });
});

describe("spliceSides", () => {
  it("ставит первым кабель, который раньше идёт в муфте", () => {
    const order = cableOrderMap(cables);
    expect(spliceSides({ fiberAId: "f2", fiberBId: "f1" }, fibers, order)).toEqual({
      leftId: "f1",
      rightId: "f2",
    });
  });

  it("не меняет уже правильную пару", () => {
    const order = cableOrderMap(cables);
    expect(spliceSides({ fiberAId: "f1", fiberBId: "f2" }, fibers, order)).toEqual({
      leftId: "f1",
      rightId: "f2",
    });
  });

  it("внутри одного кабеля не переставляет волокна", () => {
    const order = cableOrderMap(cables);
    const same = new Map([
      ["a", { cableId: "kiev" }],
      ["b", { cableId: "kiev" }],
    ]);
    expect(spliceSides({ fiberAId: "b", fiberBId: "a" }, same, order)).toEqual({
      leftId: "b",
      rightId: "a",
    });
  });

  it("если волокно не найдено, оставляет пару как есть", () => {
    const order = cableOrderMap(cables);
    expect(spliceSides({ fiberAId: "f2", fiberBId: "missing" }, fibers, order)).toEqual({
      leftId: "f2",
      rightId: "missing",
    });
  });
});
