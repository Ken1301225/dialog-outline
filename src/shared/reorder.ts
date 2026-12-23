export type DropPlacement = 'before' | 'after';

export function computeDropIndex(
  fromIndex: number,
  overIndex: number,
  placement: DropPlacement,
): number {
  const rawSlot = placement === 'before' ? overIndex : overIndex + 1;
  return fromIndex < rawSlot ? rawSlot - 1 : rawSlot;
}
