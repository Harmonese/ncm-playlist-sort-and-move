import { loadPlaylist, applyOrder } from './common.js';
import { moveSongRange } from '../data/playlist-plan.js';
import { showBatchMoveDialog } from '../ui/dialogs.js';
export async function batchMoveSongs(pid) {
  const config = await showBatchMoveDialog();
  if (!config.isConfirmed) return;
  const snapshot = await loadPlaylist(pid);
  const { start, end, target } = config.value;
  const ids = moveSongRange(snapshot.originalSongIds, start, end, target);
  return applyOrder(pid, snapshot, ids, { operation: 'move', title: '移动完成' });
}
