import { getAllSongs } from '../data/playlist.js';
import { parseIntegerInput } from '../utils/input.js';
import { runProgressTask } from '../ui/progress.js';
import { showChangePreview } from '../ui/change-preview.js';
import { swalClasses } from '../ui/styles.js';
import { transferWriter } from '../services/transfer-writer.js';
import { planTransfer } from '../services/playlist-transfer.js';

export async function transferSongs(sourcePid) {
  const settings = await Swal.fire({ title: '跨歌单复制／移动',
    html: `<div class="ncm-form-grid">
      <label class="ncm-full-width">目标歌单 ID<input id="transfer-destination" type="text" inputmode="numeric"></label>
      <label>起始序号<input id="transfer-start" type="number" min="1" value="1"></label>
      <label>结束序号（留空表示末尾）<input id="transfer-end" type="number" min="1"></label>
      <label>方式<select id="transfer-mode"><option value="copy">复制</option><option value="move">移动</option></select></label>
      <label class="ncm-full-width">目标已有相同歌曲时<select id="transfer-duplicates"><option value="skip">跳过并保留源歌曲</option><option value="include" disabled>目标已有也完成移动</option><option value="reject">停止，不做更改</option></select></label></div><p id="transfer-help" class="ncm-form-note" role="status"></p>`,
    showCancelButton: true, cancelButtonText: '取消', confirmButtonText: '读取并预览', customClass: swalClasses,
    didOpen: () => {
      const mode = document.getElementById('transfer-mode');
      const policy = document.getElementById('transfer-duplicates');
      const update = () => {
        const copy = mode.value === 'copy';
        policy.querySelector('[value="include"]').disabled = copy;
        policy.querySelector('[value="skip"]').textContent = copy ? '跳过目标已有歌曲' : '跳过并保留源歌曲';
        if (copy && policy.value === 'include') policy.value = 'skip';
        document.getElementById('transfer-help').textContent = copy
          ? '复制只向目标加入歌曲，源歌单保持不变。'
          : '移动会先核验目标，再从源歌单删除歌曲；下一步会分别预览两份歌单的变化。';
      };
      mode.addEventListener('change', update); update();
    },
    preConfirm: () => {
      try {
        const destinationPid = document.getElementById('transfer-destination').value.trim();
        if (!/^[1-9]\d*$/.test(destinationPid) || destinationPid === String(sourcePid)) throw new Error('请输入不同的有效目标歌单 ID');
        const start = parseIntegerInput(document.getElementById('transfer-start').value, { minimum: 1 });
        const rawEnd = document.getElementById('transfer-end').value;
        const end = rawEnd ? parseIntegerInput(rawEnd, { minimum: start }) : null;
        return { destinationPid, start, end, mode: document.getElementById('transfer-mode').value,
          existingPolicy: document.getElementById('transfer-duplicates').value };
      } catch (error) { Swal.showValidationMessage(error.message); return false; }
    }
  });
  if (!settings.isConfirmed) return;
  const { destinationPid, start, end, mode, existingPolicy } = settings.value;
  const [source, destination] = await runProgressTask('读取源和目标歌单', async options =>
    Promise.all([getAllSongs(sourcePid, options), getAllSongs(destinationPid, options)]));
  if (start > source.items.length || (end ?? source.items.length) > source.items.length) throw new Error('歌曲范围超出源歌单');
  const selectedIds = source.originalSongIds.slice(start - 1, end ?? source.items.length);
  const plan = planTransfer({ sourceIds: source.originalSongIds, destinationIds: destination.originalSongIds, selectedIds, mode, existingPolicy });
  const destinationPreview = await showChangePreview({ title: '目标歌单变更', playlistName: destination.playlist.name,
    beforeIds: destination.originalSongIds, targetIds: plan.destinationTarget, items: [...source.items, ...destination.items],
    warning: `目标已有 ${plan.duplicates.length} 首；${mode === 'move' ? `源歌单将移除 ${plan.removed.length} 首` : '源歌单保持不变'}`,
    confirmButtonText: mode === 'move' ? '继续查看源歌单变化' : '确认复制' });
  if (!destinationPreview.isConfirmed) return;
  if (mode === 'move') {
    const sourcePreview = await showChangePreview({ title: '源歌单变更', playlistName: source.playlist.name,
      beforeIds: source.originalSongIds, targetIds: plan.sourceTarget, items: source.items,
      warning: '目标写入并核验成功后才会移除源歌曲。两份歌单均保存操作记录。' });
    if (!sourcePreview.isConfirmed) return;
  }
  const result = await runProgressTask('正在传送并核验歌曲', options => transferWriter.execute({ sourcePid, destinationPid,
    sourceIds: source.originalSongIds, destinationIds: destination.originalSongIds, selectedIds, mode, existingPolicy, ...options }));
  await Swal.fire({ icon: 'success', title: result.changed ? '传送完成，已核验两份歌单' : '没有需要变更的歌曲', customClass: swalClasses });
}
