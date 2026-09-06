export function parseIntegerInput(value, { minimum = 0, label = '位置' } = {}) {
  const text = String(value ?? '').trim();
  const number = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(number) || number < minimum) {
    throw new Error(`${label}必须是大于等于 ${minimum} 的整数`);
  }
  return number;
}

// Reorder visible slots without moving any hidden category out of its slot.
export function mergeVisibleOrder(savedOrder, visibleOrder) {
  const visible = new Set(visibleOrder);
  const base = [...new Set([...savedOrder, ...visibleOrder])];
  let index = 0;
  return base.map(id => visible.has(id) ? visibleOrder[index++] : id);
}
