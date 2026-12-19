import { fetchPlaylistDetail } from '../ncm/api.js';
import { toSongItem } from './song.js';
import { fetchSongItems } from './song-details.js';
import { stableSort } from '../sort/order.js';
import { normalizeSongIds } from '../services/playlist-executor.js';

export function getPlaylistTrackIds(playlist) {
  if (Array.isArray(playlist?.trackIds) && playlist.trackIds.length) {
    return playlist.trackIds.map(track => track.id);
  }

  return (playlist?.tracks || []).map(song => song.id);
}

// trackCount only counts the catalog songs NetEase considers part of the
// playlist. Cloud-drive uploads can appear in trackIds (and in the rendered
// track list) without being included in trackCount, so trackIds.length may
// legitimately be larger. Only a short index means songs are missing.
export function assertPlaylistIndexComplete(trackCount, ids) {
  const count = Number(trackCount);
  if (!Number.isSafeInteger(count) || count < 0 || ids.length < count) {
    throw new Error(`歌单歌曲索引不完整：应有 ${trackCount} 首，实际获取 ${ids.length} 首`);
  }
}

export function assertCompleteSongItems(originalSongIds, items) {
  const expectedIds = originalSongIds.map(id => String(id));
  const actualIds = items.map(item => String(item.id));
  const expectedCounts = new Map();
  const actualCounts = new Map();

  for (const id of expectedIds) expectedCounts.set(id, (expectedCounts.get(id) || 0) + 1);
  for (const id of actualIds) actualCounts.set(id, (actualCounts.get(id) || 0) + 1);

  const complete = expectedIds.length === actualIds.length
    && expectedCounts.size === actualCounts.size
    && [...expectedCounts].every(([id, count]) => actualCounts.get(id) === count);
  if (complete) return;

  const missingIds = [...expectedCounts]
    .filter(([id, count]) => (actualCounts.get(id) || 0) < count)
    .map(([id]) => id);
  throw new Error(
    `歌单歌曲详情不完整：应有 ${expectedIds.length} 首，实际获取 ${actualIds.length} 首${missingIds.length ? `；缺少 ${missingIds.slice(0, 5).join('、')}` : ''}`
  );
}

export async function getAllSongs(pid, options = {}) {
  const detail = await fetchPlaylistDetail(pid, options);
  if (!detail || detail.code !== 200) throw new Error('playlist/detail failed: ' + JSON.stringify(detail));

  const pl = detail.playlist;
  if (!pl) throw new Error('歌单详情格式不正确');
  const originalSongIds = normalizeSongIds(getPlaylistTrackIds(pl));
  assertPlaylistIndexComplete(pl.trackCount, originalSongIds);
  const originalIndexById = new Map(
    originalSongIds.map((id, index) => [String(id), index])
  );
  const items = [];

  if (originalSongIds.length > (pl.tracks?.length || 0)) {
    items.push(...await fetchSongItems(originalSongIds, options));
  } else {
    for (const [index, song] of (pl.tracks || []).entries()) {
      items.push(toSongItem(song, originalIndexById.get(String(song.id)) ?? index));
    }
  }

  assertCompleteSongItems(originalSongIds, items);

  return {
    playlist: pl,
    items: stableSort(items, (a, b) => a.originalIndex - b.originalIndex),
    originalSongIds
  };
}
