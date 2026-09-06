import { fetchSongCommentCounts, fetchSongRedCount } from '../ncm/api.js';
import { ExpiringCache, mapConcurrent, checkCancelled } from './tasks.js';

const redCache = new ExpiringCache();
const commentCache = new ExpiringCache();
export const clearHeatCaches = () => { redCache.clear(); commentCache.clear(); };
const count = value => value !== null && value !== undefined && value !== ''
  && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;

export async function ensureRedCounts(items, options = {}) {
  const need = items.filter(item => options.refresh || count(item.redCount) === null || item.redCountExpiresAt <= Date.now());
  let failed = 0;
  await mapConcurrent(need, async item => {
    let value = options.refresh ? undefined : redCache.get(item.id);
    if (value === undefined) {
      try {
        const result = await fetchSongRedCount(item.id, options);
        value = result?.code === 200 ? count(result?.data?.count) : null;
      } catch { checkCancelled(options.signal); value = null; }
      redCache.set(item.id, value, value === null ? 30000 : undefined);
    }
    item.redCount = value;
    item.redCountExpiresAt = redCache.expiresAt(item.id);
    if (value === null) failed++;
  }, { ...options, concurrency: 3 });
  return { failed, requested: need.length, missing: items.filter(item => count(item.redCount) === null).length };
}

export async function ensureCommentCounts(items, options = {}) {
  const need = items.filter(item => options.refresh || count(item.commentCount) === null || item.commentCountExpiresAt <= Date.now());
  const batches = [];
  for (let index = 0; index < need.length; index += 500) batches.push(need.slice(index, index + 500));
  let failed = 0;
  await mapConcurrent(batches, async batch => {
    const uncached = batch.filter(item => options.refresh || commentCache.get(item.id) === undefined);
    const values = new Map();
    if (uncached.length) {
      try {
        const response = await fetchSongCommentCounts(uncached.map(item => item.id), options);
        if (response?.code === 200 && Array.isArray(response.data)) {
          for (const entry of response.data) values.set(String(entry.resourceId), count(entry.commentCount));
        }
      } catch { checkCancelled(options.signal); }
      for (const item of uncached) {
        const value = values.get(String(item.id)) ?? null;
        commentCache.set(item.id, value, value === null ? 30000 : undefined);
      }
    }
    for (const item of batch) {
      item.commentCount = commentCache.get(item.id) ?? null;
      item.commentCountExpiresAt = commentCache.expiresAt(item.id);
      if (item.commentCount === null) failed++;
    }
  }, { ...options, concurrency: 3 });
  return { failed, requested: need.length, missing: items.filter(item => count(item.commentCount) === null).length };
}

export async function ensureHeatMetric(items, metric, options = {}) {
  if (metric === 'redCount') return ensureRedCounts(items, options);
  if (metric === 'commentCount') return ensureCommentCounts(items, options);
  return { failed: 0, requested: 0, missing: items.filter(item => count(item.popularity) === null).length };
}
