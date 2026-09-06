import { fetchSongDetailByIds } from '../ncm/api.js';
import { toSongItem } from './song.js';
import { mapConcurrent } from './tasks.js';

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
  const missing = unique.filter(id => !map.has(id));
  if (missing.length) throw new Error(`歌曲详情不完整，缺少 ${missing.length} 首：${missing.slice(0, 10).join('、')}`);
  return ids.map((id, originalIndex) => ({ ...map.get(String(id)), originalIndex }));
}
