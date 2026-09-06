import { loadPlaylist, applyOrder } from './common.js';
import { showManualSortDialog } from '../ui/dialogs.js';
import { sameSet, normalizeSongIds } from '../services/playlist-executor.js';
export async function manualSortSongs(pid) {
  const snapshot = await loadPlaylist(pid);
  const result = await showManualSortDialog(snapshot.items);
  if (!result.isConfirmed) return;
  const targetIds = normalizeSongIds(result.value.orderedSongIds);
  if (!sameSet(targetIds, snapshot.originalSongIds.map(String))) throw new Error('手动排序改变了歌曲集合，已停止写回');
  return applyOrder(pid, snapshot, targetIds);
}
