// Account mutation policy, independent of browser UI and transport.
export function normalizeSongIds(ids) {
  if (!Array.isArray(ids)) throw new Error('歌曲列表必须是数组');
  const values = ids.map(id => String(id));
  if (values.some(id => !/^[1-9]\d*$/.test(id)) || new Set(values).size !== values.length) {
    throw new Error('歌曲列表包含无效或重复 ID');
  }
  return values;
}

export const sameOrder = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);
export const sameSet = (a, b) => {
  const set = new Set(b);
  return a.length === b.length && a.every(id => set.has(id));
};
const difference = (a, b) => { const set = new Set(b); return a.filter(id => !set.has(id)); };
const interrupted = record => record.transferPending || ['pending', 'running', 'failed', 'conflict', 'restoring'].includes(record.status);

function abortIfNeeded(signal) {
  if (signal?.aborted) throw new Error('任务已取消；操作历史已保留');
}

export function createPlaylistExecutor({ repository, history, withLock, now = Date.now,
  newId = () => globalThis.crypto.randomUUID() }) {
  const read = async pid => {
    const snapshot = await repository.read(pid);
    return { ...snapshot, ids: normalizeSongIds(snapshot.ids) };
  };
  const persist = async (record, changes) => {
    Object.assign(record, changes, { updatedAt: now() });
    await history.save(record);
  };

  const reconcile = async (record, target, { signal, onProgress = () => {} } = {}) => {
    let current = await read(record.pid);
    if (!sameOrder(current.ids, record.lastVerifiedIds)) {
      throw new Error('歌单在任务期间被其他操作修改，请重新检查差异');
    }
    const apply = async (kind, ids) => {
      abortIfNeeded(signal);
      // Always check against the last verified server state before the next write.
      current = await read(record.pid);
      if (!sameOrder(current.ids, record.lastVerifiedIds)) {
        throw new Error('歌单在任务期间发生变化，已停止后续写入');
      }
      const before = current.ids;
      const expected = kind === 'add' ? [...before, ...ids]
        : kind === 'delete' ? difference(before, ids) : target;
      await persist(record, { step: kind, stepBeforeIds: before, stepExpectedIds: expected });
      onProgress({ phase: kind, count: ids.length });
      let requestError;
      try {
        const response = await repository[kind](record.pid, ids, { signal });
        if (response?.code !== 200) throw new Error(response?.message || `${kind} 接口未确认成功`);
      } catch (error) { requestError = error; }
      // A failed response does not prove the mutation failed. Read without the
      // caller's cancellation signal, so cancellation also preserves evidence.
      const observed = await read(record.pid);
      const completed = kind === 'order' ? sameOrder(observed.ids, expected) : sameSet(observed.ids, expected);
      const touched = new Set(ids);
      const observedSet = new Set(observed.ids);
      const beforeSet = new Set(before);
      const withinStep = kind === 'add'
        ? before.every(id => observedSet.has(id)) && observed.ids.every(id => beforeSet.has(id) || touched.has(id))
        : kind === 'delete'
          ? observed.ids.every(id => beforeSet.has(id)) && before.filter(id => !touched.has(id)).every(id => observedSet.has(id))
          : sameSet(observed.ids, before);
      if (!withinStep) {
        await persist(record, { status: 'conflict', error: '写入后发现预期之外的歌曲变化' });
        throw new Error(record.error);
      }
      await persist(record, { lastVerifiedIds: observed.ids, step: completed ? null : kind });
      if (!completed) throw requestError || new Error('接口返回成功，但歌单实际结果与目标不一致');
      current = observed;
    };
    const add = difference(target, current.ids);
    const remove = difference(current.ids, target);
    // Adding first avoids removing originals when destination additions fail.
    for (let i = 0; i < add.length; i += 500) await apply('add', add.slice(i, i + 500));
    for (let i = 0; i < remove.length; i += 500) await apply('delete', remove.slice(i, i + 500));
    if (!sameOrder(current.ids, target)) await apply('order', target);
    const final = await read(record.pid);
    if (!sameOrder(final.ids, target)) throw new Error('最终顺序校验失败，请在操作历史中继续处理');
    await persist(record, { lastVerifiedIds: final.ids, step: null });
    return final;
  };

  const fail = async (record, error) => {
    try { await persist(record, { status: record.status === 'conflict' ? 'conflict' : 'failed', error: error.message }); }
    catch (storageError) { error.message += `；操作进度保存失败：${storageError.message}`; }
    error.recordId = record.id;
    throw error;
  };

  return {
    async keepCurrent({ pid, recordId, reviewedIds }) {
      pid = String(pid);
      return withLock(pid, async () => {
        const record = (await history.list(pid)).find(item => item.id === recordId);
        if (!record || record.transfer) throw new Error('请通过对应的任务入口处理此记录');
        const current = await read(pid);
        if (!sameOrder(current.ids, normalizeSongIds(reviewedIds))) throw new Error('歌单在预览后发生变化，请重新检查');
        await persist(record, { status: 'abandoned', lastVerifiedIds: current.ids, resolvedIds: current.ids,
          step: null, error: null });
        return { ids: current.ids, record };
      });
    },
    async execute({ pid, beforeIds, targetIds, operation = 'sort', playlistName = '', signal, onProgress }) {
      pid = String(pid);
      const before = normalizeSongIds(beforeIds);
      const target = normalizeSongIds(targetIds);
      return withLock(pid, async () => {
        abortIfNeeded(signal);
        const pending = (await history.list(pid)).find(interrupted);
        if (pending) throw new Error('这个歌单有未完成任务，请先从操作历史继续执行或恢复');
        const current = await read(pid);
        if (!sameOrder(current.ids, before)) throw new Error('歌单已发生变化，请重新打开工具检查差异');
        if (sameOrder(before, target)) return { changed: false, ids: before };
        const record = { version: 1, id: newId(), pid, playlistName: playlistName || current.name,
          operation, beforeIds: before, targetIds: target, lastVerifiedIds: before,
          status: 'pending', createdAt: now(), updatedAt: now(), step: null, error: null };
        await history.save(record); // Mandatory durable checkpoint before any write.
        try {
          await persist(record, { status: 'running', goal: 'target' });
          const final = await reconcile(record, target, { signal, onProgress });
          await persist(record, { status: 'completed', error: null });
          return { changed: true, ids: final.ids, record };
        } catch (error) { return fail(record, error); }
      });
    },
    async recover({ pid, recordId, mode = 'restore', signal, onProgress, reviewedIds }) {
      pid = String(pid);
      if (!['restore', 'resume'].includes(mode)) throw new Error('无效的恢复方式');
      return withLock(pid, async () => {
        const records = await history.list(pid);
        const saved = records.find(item => item.id === recordId);
        if (!saved) throw new Error('没有找到这次操作的备份');
        const record = structuredClone(saved);
        if (records.some(item => item.id !== recordId && interrupted(item))) {
          throw new Error('请先处理这个歌单的其他未完成任务');
        }
        const current = await read(pid);
        const reviewed = reviewedIds != null;
        if (reviewed && !sameOrder(current.ids, normalizeSongIds(reviewedIds))) {
          throw new Error('歌单在恢复预览期间发生变化，请重新检查差异');
        }
        // Allow reconciliation of an unacknowledged in-flight step, but never
        // absorb unrelated remote additions/removals or silently change baselines.
        let allowed = sameOrder(current.ids, record.lastVerifiedIds);
        if (!allowed && record.step && record.stepBeforeIds && record.stepExpectedIds) {
          const before = record.stepBeforeIds;
          const expected = record.stepExpectedIds;
          const currentSet = new Set(current.ids), beforeSet = new Set(before), expectedSet = new Set(expected);
          if (record.step === 'add') allowed = before.every(id => currentSet.has(id))
            && current.ids.every(id => expectedSet.has(id));
          if (record.step === 'delete') allowed = expected.every(id => currentSet.has(id))
            && current.ids.every(id => beforeSet.has(id));
          if (record.step === 'order') allowed = sameOrder(current.ids, expected);
        }
        if ((!allowed || record.status === 'conflict') && !reviewed) throw new Error('当前歌单存在其他变化，不能自动覆盖；请导出备份并检查差异');
        const target = mode === 'restore' ? record.beforeIds : record.targetIds;
        try {
          await persist(record, { status: mode === 'restore' ? 'restoring' : 'running',
            goal: mode === 'restore' ? 'before' : 'target', lastVerifiedIds: current.ids, error: null,
            recoverySnapshots: [...(record.recoverySnapshots || []), { ids: current.ids, createdAt: now(), mode }].slice(-50) });
          const final = await reconcile(record, target, { signal, onProgress });
          await persist(record, { status: mode === 'restore' ? 'restored' : 'completed', error: null });
          return { changed: !sameOrder(current.ids, final.ids), ids: final.ids, record };
        } catch (error) { return fail(record, error); }
      });
    }
  };
}
