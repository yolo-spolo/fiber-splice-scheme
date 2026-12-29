/**
 * Стороны сварки A ↔ B показываются в едином порядке: первым идёт кабель,
 * который раньше расположен в муфте (Cable.order, как в разделе «Кабели»).
 *
 * В базе направление сварки не хранится — fiberAId/fiberBId зависят от того,
 * какое волокно нажали первым. Старые записи не переписываем: порядок
 * вычисляется там, где сварка показывается.
 */

export type SideFiber = {
  cableId: string;
};

export type SplicePair = {
  fiberAId: string;
  fiberBId: string;
};

/** Номер кабеля в муфте: Cable.order, а без него — позиция в списке. */
export function cableOrderMap(
  cables: readonly { id: string; order?: number | null }[],
): Map<string, number> {
  const map = new Map<string, number>();
  cables.forEach((cable, index) => map.set(cable.id, cable.order ?? index));
  return map;
}

/**
 * Возвращает id волокон в порядке показа: слева волокно кабеля, который
 * раньше идёт в муфте. Внутри одного кабеля порядок не меняем.
 * Если волокно не найдено, пара остаётся как в базе.
 */
export function spliceSides(
  splice: SplicePair,
  fiberById: ReadonlyMap<string, SideFiber>,
  cableOrder: ReadonlyMap<string, number>,
): { leftId: string; rightId: string } {
  const a = fiberById.get(splice.fiberAId);
  const b = fiberById.get(splice.fiberBId);
  if (!a || !b) return { leftId: splice.fiberAId, rightId: splice.fiberBId };
  const aFirst = (cableOrder.get(a.cableId) ?? 0) <= (cableOrder.get(b.cableId) ?? 0);
  return aFirst
    ? { leftId: splice.fiberAId, rightId: splice.fiberBId }
    : { leftId: splice.fiberBId, rightId: splice.fiberAId };
}
