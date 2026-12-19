import { fetchSongDetailByIds, fetchCloudSongsByIds } from '../ncm/api.js';
import { toSongItem } from './song.js';
import { mapConcurrent } from './tasks.js';

// Cloud-drive uploads that are only visible to their owner may be absent from
// song/detail. Ask the cloud endpoint for those IDs before giving up; a failure
// here is not fatal because the normal missing-details error is more useful.
async function fetchCloudItems(ids, options) {
  const found = new Map();
  for (let index = 0; index < ids.length; index += 500) {
    const response = await fetchCloudSongsByIds(ids.slice(index, index + 500), options);
    if (response?.code !== 200 || !Array.isArray(response.data)) continue;
    for (const entry of response.data) {
      const song = entry?.simpleSong;
      if (!song || entry.songId == null) continue;
      found.set(String(entry.songId), toSongItem({ ...song, id: entry.songId }));
    }
  }
  return found;
}

export async function fetchSongItems(ids, options = {}) {
  const unique = [...new Set(ids.map(String))];
  const batches = [];
  for (let index = 0; index < unique.length; index += 500) batches.push(unique.slice(index, index + 500));
  const chunks = await mapConcurrent(batches, async batch => {
    const response = await fetchSongDetailByIds(batch.map(id => ({ id })), options);
    if (response?.code !== 200 || !Array.isArray(response.songs)) throw new Error('歌曲详情返回不完整');
    return response.songs.map(song => toSongItem(song));
  }, { ...options, concurrency: 3 });
  const map = new Map(chunks.flat().map(item => [String(item.id), item]));
  let missing = unique.filter(id => !map.has(id));
  if (missing.length) {
    try {
      for (const [id, item] of await fetchCloudItems(missing, options)) map.set(id, item);
    } catch {
      // Fall through to the normal incomplete-details error below.
    }
    missing = unique.filter(id => !map.has(id));
  }
  if (missing.length) throw new Error(`歌曲详情不完整，缺少 ${missing.length} 首：${missing.slice(0, 10).join('、')}`);
  return ids.map((id, originalIndex) => ({ ...map.get(String(id)), originalIndex }));
}
