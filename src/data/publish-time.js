import { fetchAlbumDetail } from '../ncm/api.js';
import { ExpiringCache, mapConcurrent, checkCancelled } from './tasks.js';

const cache = new ExpiringCache(6 * 60 * 60 * 1000);
export const clearPublishTimeCache = () => cache.clear();
const valid = value => Number.isFinite(Number(value)) && Number(value) !== 0;

export async function ensurePublishTimes(items, options = {}) {
  const need = items.filter(item => item.albumId && (!valid(item.publishTime)
    || (item.publishTimeSource === 'album' && (options.refresh || item.publishTimeExpiresAt <= Date.now()))));
  const albums = [...new Set(need.map(item => String(item.albumId)))];
  const values = new Map();
  await mapConcurrent(albums, async albumId => {
    let entry = options.refresh ? undefined : cache.get(albumId);
    if (entry === undefined) {
      try {
        const result = await fetchAlbumDetail(albumId, options);
        const time = result?.album?.publishTime;
        entry = { time: valid(time) ? Number(time) : null, failed: result?.code !== 200 };
      } catch (error) {
        checkCancelled(options.signal);
        entry = { time: null, failed: true };
      }
      cache.set(albumId, entry, entry.failed ? 30000 : undefined);
    }
    values.set(albumId, entry);
  }, options);
  for (const item of need) {
    const entry = values.get(String(item.albumId));
    item.publishTime = entry.time;
    item.publishTimeSource = entry.time == null ? 'missing' : 'album';
    item.publishTimeExpiresAt = cache.expiresAt(item.albumId);
  }
  return { requested: albums.length, failed: need.filter(item => values.get(String(item.albumId)).failed).length,
    missing: items.filter(item => !valid(item.publishTime)).length };
}
