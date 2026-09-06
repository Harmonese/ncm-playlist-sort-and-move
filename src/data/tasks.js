export function checkCancelled(signal) {
  if (signal?.aborted) throw new Error('任务已取消');
}

export async function mapConcurrent(values, task, { concurrency = 4, signal, onProgress = () => {} } = {}) {
  let cursor = 0;
  let completed = 0;
  let failure;
  const results = new Array(values.length);
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (!failure) {
      const index = cursor++;
      if (index >= values.length) return;
      try {
        checkCancelled(signal);
        results[index] = await task(values[index], index);
        onProgress({ completed: ++completed, total: values.length });
      } catch (error) { failure = error; }
    }
  }));
  if (failure) throw failure;
  checkCancelled(signal);
  return results;
}

export class ExpiringCache {
  constructor(ttl = 5 * 60 * 1000) { this.ttl = ttl; this.entries = new Map(); }
  get(key) {
    const entry = this.entries.get(String(key));
    if (!entry || entry.expires <= Date.now()) { this.entries.delete(String(key)); return undefined; }
    return entry.value;
  }
  set(key, value, ttl = this.ttl) {
    this.entries.set(String(key), { value, expires: Date.now() + ttl });
    if (this.entries.size > 20000) this.entries.delete(this.entries.keys().next().value);
    return value;
  }
  clear() { this.entries.clear(); }
  expiresAt(key) { return this.entries.get(String(key))?.expires; }
}
