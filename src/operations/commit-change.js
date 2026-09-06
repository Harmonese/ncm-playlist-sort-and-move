import { commitPlaylistChange } from '../services/playlist-writer.js';
import { sameOrder } from '../services/playlist-executor.js';
import { showChangePreview } from '../ui/change-preview.js';
import { runProgressTask } from '../ui/progress.js';
import { swalClasses } from '../ui/styles.js';

export async function reviewAndCommitChange(options) {
  if (sameOrder(options.originalSongIds.map(String), options.targetIds.map(String))) {
    await Swal.fire({ icon: 'info', title: '歌单没有变化', text: '保留原有备份，未写回歌单。', customClass: swalClasses });
    return { cancelled: true, changed: false };
  }
  const preview = await showChangePreview({ beforeIds: options.originalSongIds,
    targetIds: options.targetIds, items: options.items, playlistName: options.playlistName, warning: options.warning });
  if (!preview.isConfirmed) return { cancelled: true };
  return runProgressTask('正在写回并核验歌单', task => commitPlaylistChange({ ...options, ...task }));
}
