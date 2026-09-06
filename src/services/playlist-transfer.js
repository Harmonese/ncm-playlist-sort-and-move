import { createPlaylistExecutor, normalizeSongIds, sameOrder } from './playlist-executor.js';
import { withPlaylistLocks } from './locks.js';

export function planTransfer({ sourceIds, destinationIds, selectedIds, mode = 'copy', existingPolicy = 'skip' }) {
  if (!['copy', 'move'].includes(mode) || !['skip', 'include', 'reject'].includes(existingPolicy)) throw new Error('无效的传送方式');
  const source = normalizeSongIds(sourceIds), destination = normalizeSongIds(destinationIds);
  const selected = normalizeSongIds(selectedIds);
  const sourceSet = new Set(source), destinationSet = new Set(destination);
  if (!selected.length || selected.some(id => !sourceSet.has(id))) throw new Error('请选择源歌单中存在的歌曲');
  const duplicates = selected.filter(id => destinationSet.has(id));
  if (duplicates.length && existingPolicy === 'reject') throw new Error(`目标已有 ${duplicates.length} 首所选歌曲`);
  const additions = selected.filter(id => !destinationSet.has(id));
  const moved = new Set(mode === 'move' ? (existingPolicy === 'include' ? selected : additions) : []);
  return { sourceTarget: source.filter(id => !moved.has(id)), destinationTarget: [...destination, ...additions],
    additions, duplicates, removed: [...moved] };
}

export function createTransferManager({ repository, history, withLock, newId = () => crypto.randomUUID() }) {
  const snapshot = async pid => { const value = await repository.read(pid); return { ...value, ids: normalizeSongIds(value.ids) }; };
  const recordFor = (transfer, role) => {
    const source = role === 'source';
    return { version: 1, id: `${transfer.id}:${role}`, pid: source ? transfer.sourcePid : transfer.destinationPid,
      playlistName: source ? transfer.sourceName : transfer.destinationName, operation: `transfer-${transfer.mode}`,
      beforeIds: source ? transfer.sourceBefore : transfer.destinationBefore,
      targetIds: source ? transfer.sourceTarget : transfer.destinationTarget,
      lastVerifiedIds: source ? transfer.sourceBefore : transfer.destinationBefore,
      status: 'pending', createdAt: transfer.createdAt, updatedAt: Date.now(),
      transferPending: true, transfer, step: null };
  };
  const process = async (transfer, mode, options = {}) => {
    if (options.reviewedSnapshots) {
      for (const pid of [transfer.sourcePid, transfer.destinationPid]) {
        const current = await snapshot(pid);
        if (!sameOrder(current.ids, normalizeSongIds(options.reviewedSnapshots[pid]))) {
          throw new Error('歌单在跨歌单恢复预览期间发生变化，请重新检查');
        }
      }
    }
    // Both locks are held by the caller, throughout destination verification and source deletion.
    const guardedRepository = { ...repository, delete: async (pid, ids, requestOptions) => {
      const protectingPid = mode === 'resume' ? transfer.destinationPid : transfer.sourcePid;
      const expected = mode === 'resume' ? transfer.destinationTarget : transfer.sourceBefore;
      if (String(pid) !== protectingPid) {
        const protectedSnapshot = await snapshot(protectingPid);
        if (!sameOrder(protectedSnapshot.ids, expected)) throw new Error('另一份歌单已变化，已停止删除歌曲');
      }
      return repository.delete(pid, ids, requestOptions);
    } };
    const executor = createPlaylistExecutor({ repository: guardedRepository, history, withLock: async (pid, run) => run() });
    const getRecord = async role => {
      const base = recordFor(transfer, role);
      let record = (await history.list(base.pid)).find(item => item.id === base.id);
      if (!record) { await history.save(base); record = base; }
      return record;
    };
    await getRecord('destination');
    await getRecord('source');
    for (const role of ['source', 'destination']) {
      const record = await getRecord(role);
      await history.save({ ...record, transferPending: true, updatedAt: Date.now() });
    }
    const run = async role => {
      const record = await getRecord(role);
      return executor.recover({ pid: record.pid, recordId: record.id, mode, ...options,
        reviewedIds: options.reviewedSnapshots?.[record.pid] });
    };
    if (mode === 'resume') {
      await run('destination');
      const destination = await snapshot(transfer.destinationPid);
      if (!sameOrder(destination.ids, transfer.destinationTarget)) throw new Error('目标歌单核验失败，源歌曲未删除');
      await run('source');
    } else {
      // Restore source first so a failed recovery cannot strand songs in neither list.
      await run('source');
      await run('destination');
    }
    const sourceFinal = await snapshot(transfer.sourcePid), destinationFinal = await snapshot(transfer.destinationPid);
    if (!sameOrder(sourceFinal.ids, mode === 'resume' ? transfer.sourceTarget : transfer.sourceBefore)
      || !sameOrder(destinationFinal.ids, mode === 'resume' ? transfer.destinationTarget : transfer.destinationBefore)) {
      throw new Error('跨歌单最终核验失败，任务记录已保留');
    }
    for (const role of ['source', 'destination']) {
      const record = await getRecord(role);
      await history.save({ ...record, transferPending: false, updatedAt: Date.now() });
    }
    return { transfer, mode };
  };
  return {
    async execute({ sourcePid, destinationPid, sourceIds, destinationIds, selectedIds, mode = 'copy', existingPolicy = 'skip', ...options }) {
      sourcePid = String(sourcePid); destinationPid = String(destinationPid);
      if (sourcePid === destinationPid) throw new Error('源歌单和目标歌单不能相同');
      const plan = planTransfer({ sourceIds, destinationIds, selectedIds, mode, existingPolicy });
      return withPlaylistLocks([sourcePid, destinationPid], async () => {
        for (const pid of [sourcePid, destinationPid]) {
          const records = await history.list(pid);
          if (records.some(record => record.transferPending || !['completed', 'restored', 'abandoned'].includes(record.status))) {
            throw new Error('源或目标歌单有未完成任务，请先处理操作历史');
          }
        }
        const source = await snapshot(sourcePid), destination = await snapshot(destinationPid);
        if (!sameOrder(source.ids, sourceIds.map(String)) || !sameOrder(destination.ids, destinationIds.map(String))) {
          throw new Error('源或目标歌单已变化，请重新预览');
        }
        if (sameOrder(source.ids, plan.sourceTarget) && sameOrder(destination.ids, plan.destinationTarget)) return { changed: false };
        const transfer = { id: newId(), createdAt: Date.now(), sourcePid, destinationPid,
          sourceName: source.name, destinationName: destination.name, mode, existingPolicy,
          sourceBefore: source.ids, destinationBefore: destination.ids, ...plan };
        await process(transfer, 'resume', options);
        return { changed: true, transfer };
      }, withLock);
    },
    async recover({ transfer, mode = 'resume', ...options }) {
      if (!['resume', 'restore'].includes(mode)) throw new Error('无效的恢复方式');
      return withPlaylistLocks([transfer.sourcePid, transfer.destinationPid], () => process(transfer, mode, options), withLock);
    },
    async keepCurrent({ transfer, reviewedSnapshots }) {
      return withPlaylistLocks([transfer.sourcePid, transfer.destinationPid], async () => {
        for (const pid of [transfer.sourcePid, transfer.destinationPid]) {
          const current = await snapshot(pid);
          if (!sameOrder(current.ids, normalizeSongIds(reviewedSnapshots[pid]))) throw new Error('歌单在预览后发生变化，请重新检查');
        }
        for (const role of ['source', 'destination']) {
          const base = recordFor(transfer, role);
          const record = (await history.list(base.pid)).find(item => item.id === base.id) || base;
          await history.save({ ...record, status: 'abandoned', transferPending: false,
            lastVerifiedIds: reviewedSnapshots[base.pid], resolvedIds: reviewedSnapshots[base.pid],
            step: null, error: null, updatedAt: Date.now() });
        }
      }, withLock);
    }
  };
}
