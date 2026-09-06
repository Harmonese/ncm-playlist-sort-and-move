import { loadPlaylist, applyOrder } from './common.js';
import { removeSongRange } from '../data/playlist-plan.js';
import { showBatchDeleteDialog } from '../ui/dialogs.js';
export async function batchDeleteSongs(pid) {
  const config = await showBatchDeleteDialog();
  if (!config.isConfirmed) return;
  const snapshot = await loadPlaylist(pid);
  const { start, end } = config.value;
  return applyOrder(pid, snapshot, removeSongRange(snapshot.originalSongIds, start, end), { operation: 'delete', title: '删除完成' });
}
