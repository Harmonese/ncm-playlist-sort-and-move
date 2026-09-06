import { getAllSongs } from '../data/playlist.js';
import { runProgressTask } from '../ui/progress.js';
import { reviewAndCommitChange } from './commit-change.js';
import { swalClasses } from '../ui/styles.js';

export const loadPlaylist = pid => runProgressTask('读取歌单歌曲', options => getAllSongs(pid, options));
export async function saveSettings(save, value) {
  if (!await save(value)) throw new Error('设置保存失败，请检查浏览器存储后重试');
}
export function metricWarning(summary, label, position = 'last') {
  return summary?.missing ? `${summary.missing} 首歌曲缺少${label}，将排在${position === 'first' ? '最前' : '最后'}${summary.failed ? `（其中 ${summary.failed} 首获取失败）` : ''}。` : '';
}
export async function applyOrder(pid, snapshot, targetIds, { operation = 'sort', title = '排序完成', warning = '' } = {}) {
  const result = await reviewAndCommitChange({ pid, originalSongIds: snapshot.originalSongIds,
    targetIds, playlistName: snapshot.playlist.name, items: snapshot.items, operation, warning });
  if (result.cancelled) return result;
  await Swal.fire({ icon: 'success', title, text: `${snapshot.playlist.name}\n已核验 ${result.ids.length} 首歌曲及顺序。\n可从“操作历史与恢复”查看备份。刷新页面查看结果。`, customClass: swalClasses });
  return result;
}
