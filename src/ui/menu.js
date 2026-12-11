import { sortByTitle } from '../operations/sort-by-title.js';
import { sortByPublishDate } from '../operations/sort-by-date.js';
import { sortByArtist } from '../operations/sort-by-artist.js';
import { sortByHeat } from '../operations/sort-by-heat.js';
import { sortByRandom } from '../operations/sort-by-random.js';
import { manualSortSongs } from '../operations/manual-sort.js';
import { batchMoveSongs } from '../operations/batch-move.js';
import { batchDeleteSongs } from '../operations/batch-delete.js';
import { restoreLastOrder } from '../operations/restore-order.js';
import { editPlaylistScript } from '../operations/playlist-script.js';
import { transferSongs } from '../operations/transfer.js';
import { exchangeFiles } from '../operations/file-exchange.js';
import { swalClasses } from './styles.js';

export const menuActions = [
  ['playlist-script', '歌单编辑器', editPlaylistScript],
  ['sort-by-title', '按标题排序', sortByTitle],
  ['sort-by-date', '按发行日期排序', sortByPublishDate],
  ['sort-by-artist', '按歌手排序', sortByArtist],
  ['sort-by-heat', '按热度排序', sortByHeat],
  ['sort-by-random', '随机排序', sortByRandom],
  ['manual-sort', '手动排序', manualSortSongs],
  ['restore-last-order', '操作历史与恢复', restoreLastOrder],
  ['transfer-playlist', '跨歌单复制／移动', transferSongs],
  ['batch-move', '批量移动歌曲', batchMoveSongs],
  ['batch-delete', '批量删除歌曲', batchDeleteSongs],
  ['file-exchange', '与 CLI 交换文件', exchangeFiles]
];
let activeOperation = false;
let menuOpen = false;

export async function showFunctionMenu(pid) {
  if (activeOperation || menuOpen) return;
  menuOpen = true;
  try {
    await Swal.fire({ title: '歌单排序工具', html: `<div class="ncm-sort-menu">${menuActions.map(([id, label]) =>
      `<button id="${id}" class="ncm-sort-menu-button ${id === 'batch-delete' ? 'ncm-sort-menu-button-danger' : ''}">${label}</button>`).join('')}</div>`,
    showConfirmButton: false, showCloseButton: true, customClass: swalClasses,
    didOpen: () => {
      for (const [id, , action] of menuActions) document.getElementById(id).addEventListener('click', async () => {
        if (activeOperation) return;
        activeOperation = true;
        Swal.close();
        try { await action(pid); }
        catch (error) {
          console.error(error);
          await Swal.fire({ icon: 'error', title: error.recordId ? '操作未完成，备份已保留' : '操作已停止',
            text: `${error.message || String(error)}${error.recordId ? '\n请打开“操作历史与恢复”继续执行或恢复。' : ''}`, customClass: swalClasses });
        } finally { activeOperation = false; }
      });
    } });
  } finally { menuOpen = false; }
}
