import { loadOrderBackup, clearOrderBackup } from '../settings/order-backup.js';
import { listOperationHistory, exportOperationHistory, exportRawOperationHistory } from '../settings/operation-history.js';
import { playlistWriter, commitPlaylistChange } from '../services/playlist-writer.js';
import { readPlaylistSnapshot } from '../data/playlist-repository.js';
import { sameSet, sameOrder } from '../services/playlist-executor.js';
import { swalClasses } from '../ui/styles.js';
import { escapeHtml, downloadText } from '../utils/text.js';
import { showChangePreview } from '../ui/change-preview.js';
import { runProgressTask } from '../ui/progress.js';
import { transferWriter } from '../services/transfer-writer.js';

export async function restoreLastOrder(pid) {
  let records;
  try { records = await listOperationHistory(pid); }
  catch (error) {
    const decision = await Swal.fire({ icon: 'error', title: '操作历史需要检查', text: error.message,
      showCancelButton: true, confirmButtonText: '导出原始记录', cancelButtonText: '取消', customClass: swalClasses });
    if (decision.isConfirmed) downloadText(`歌单-${pid}-原始操作历史.json`, await exportRawOperationHistory(pid), 'application/json');
    return;
  }
  if (records.length) {
    const labels = { pending: '待执行', running: '执行中断', failed: '未完成', conflict: '有冲突',
      completed: '已完成', restoring: '恢复中断', restored: '已恢复', abandoned: '已保留现状结束' };
    const operationNames = { sort: '排序', move: '区间移动', delete: '删除歌曲', script: '歌单编辑',
      restore: '恢复历史版本', 'transfer-copy': '跨歌单复制', 'transfer-move': '跨歌单移动' };
    const result = await Swal.fire({
      title: '操作历史与恢复',
      html: `<div class="ncm-form-grid"><label class="ncm-full-width">选择操作<select id="ncm-history-record">${[...records].reverse().map(record =>
        `<option value="${escapeHtml(record.id)}">${escapeHtml(new Date(record.createdAt).toLocaleString('zh-CN', { hour12: false }))} · ${escapeHtml(operationNames[record.operation] || record.operation)} · ${labels[record.status]} · ${record.beforeIds.length} → ${record.targetIds.length} 首</option>`).join('')}</select></label>
        <label class="ncm-full-width">处理方式<select id="ncm-history-mode"><option value="restore">恢复到操作之前</option><option value="resume">继续执行到目标状态</option><option value="keep">保留当前歌单，结束此任务</option></select></label></div>
        <p id="ncm-history-summary" class="ncm-form-note" role="status"></p>
        <p class="ncm-form-note">每一步都会检查当前状态。其他设备产生的变化不会被自动覆盖。</p>`,
      showCancelButton: true, showDenyButton: true, confirmButtonText: '查看处理差异',
      denyButtonText: '导出全部备份', cancelButtonText: '取消', customClass: swalClasses,
      didOpen: () => {
        const select = document.getElementById('ncm-history-record');
        const update = () => {
          const record = records.find(item => item.id === select.value);
          document.getElementById('ncm-history-summary').textContent = record
            ? `${operationNames[record.operation] || record.operation} · ${labels[record.status]} · ${record.beforeIds.length} → ${record.targetIds.length} 首` : '';
        };
        select.addEventListener('change', update); update();
      },
      preConfirm: () => ({ recordId: document.getElementById('ncm-history-record').value,
        mode: document.getElementById('ncm-history-mode').value })
    });
    if (result.isDenied) {
      downloadText(`歌单-${pid}-操作历史.json`, await exportOperationHistory(pid), 'application/json');
      return;
    }
    if (!result.isConfirmed) return;
    const record = records.find(item => item.id === result.value.recordId);
    if (!record) throw new Error('未找到所选记录');
    const mode = result.value.mode;
    if (record.transfer) {
      const transfer = record.transfer;
      const reviewedSnapshots = {};
      for (const [targetPid, targetIds] of [
        [transfer.destinationPid, mode === 'restore' ? transfer.destinationBefore : transfer.destinationTarget],
        [transfer.sourcePid, mode === 'restore' ? transfer.sourceBefore : transfer.sourceTarget]
      ]) {
        const current = await readPlaylistSnapshot(targetPid);
        reviewedSnapshots[targetPid] = current.ids;
        const preview = await showChangePreview({ title: '检查跨歌单恢复变化', playlistName: current.name,
          beforeIds: current.ids, targetIds: mode === 'keep' ? current.ids : targetIds,
          confirmButtonText: targetPid === transfer.destinationPid ? '继续检查源歌单' : mode === 'keep' ? '保留现状并结束任务' : '确认处理两份歌单',
          warning: mode === 'keep' ? '不会修改歌曲或顺序。将结束这项未完成任务，并保留历史记录。'
            : '确认将按这里列出的差异处理当前歌单，包含外部变更。两份歌单作为同一个任务处理。' });
        if (!preview.isConfirmed) return;
      }
      await runProgressTask('处理跨歌单任务', options => mode === 'keep'
        ? transferWriter.keepCurrent({ transfer, reviewedSnapshots })
        : transferWriter.recover({ transfer, mode, reviewedSnapshots, ...options }));
      await Swal.fire({ icon: 'success', title: '两份歌单均已核验', customClass: swalClasses });
      return;
    }
    const current = await readPlaylistSnapshot(pid);
    const targetIds = mode === 'restore' ? record.beforeIds : record.targetIds;
    const preview = await showChangePreview({ title: '检查恢复变化', playlistName: current.name,
      beforeIds: current.ids, targetIds: mode === 'keep' ? current.ids : targetIds,
      confirmButtonText: mode === 'keep' ? '保留现状并结束任务' : mode === 'restore' ? '确认恢复' : '确认继续执行',
      warning: mode === 'keep' ? '不会修改歌曲或顺序。将结束这项未完成任务，并保留历史记录。'
        : '确认将按这里列出的差异处理当前歌单，包含外部变更。当前状态也会记录到备份。' });
    if (!preview.isConfirmed) return;
    // A historical terminal snapshot may be explicitly restored over a newer
    // version, as a new journaled operation. Interrupted work uses reconciliation.
    const historical = ['completed', 'restored', 'abandoned'].includes(record.status)
      && !sameOrder(current.ids, record.lastVerifiedIds);
    const outcome = await runProgressTask('恢复并核验歌单', options => mode === 'keep'
      ? playlistWriter.keepCurrent({ pid, recordId: record.id, reviewedIds: current.ids })
      : historical
      ? commitPlaylistChange({ pid, originalSongIds: current.ids, targetIds,
        playlistName: current.name, operation: 'restore', ...options })
      : playlistWriter.recover({ pid, ...result.value, reviewedIds: current.ids, ...options }));
    await Swal.fire({ icon: 'success', title: '处理完成', text: `已核验歌单的 ${outcome.ids.length} 首歌曲及顺序`, customClass: swalClasses });
    return;
  }
  // Legacy snapshots remain usable but must enter the new durable executor.
  const backup = await loadOrderBackup(pid);
  if (!backup) {
    await Swal.fire({ icon: 'info', title: '没有可恢复的记录', customClass: swalClasses });
    return;
  }
  const removed = new Set(backup.removedSongIds);
  const expected = [...backup.songIds.filter(id => !removed.has(id)), ...backup.addedSongIds];
  const current = await readPlaylistSnapshot(pid);
  if (!sameSet(current.ids, expected)) throw new Error('当前歌单与旧版备份不匹配，请先检查歌曲变化');
  const result = await showChangePreview({ title: '恢复旧版备份', playlistName: current.name, beforeIds: current.ids, targetIds: backup.songIds });
  if (!result.isConfirmed) return;
  await commitPlaylistChange({ pid, originalSongIds: current.ids, targetIds: backup.songIds,
    playlistName: current.name, operation: 'restore' });
  await clearOrderBackup();
  await Swal.fire({ icon: 'success', title: '恢复完成，已核验结果', customClass: swalClasses });
}
