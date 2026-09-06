import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlaylistExecutor } from '../src/services/playlist-executor.js';

function fixture(initial = ['1', '2']) {
  const state = { ids: [...initial], records: [], calls: [], fail: null, reads: 0, saving: false };
  const mutate = kind => async (pid, ids) => {
    state.calls.push(kind);
    if (state.fail === kind) throw new Error(`failed ${kind}`);
    if (state.lie !== kind) {
      if (kind === 'add') state.ids.push(...ids);
      if (kind === 'delete') state.ids = state.ids.filter(id => !ids.includes(id));
      if (kind === 'order') state.ids = [...ids];
    }
    if (state.afterMutation) state.afterMutation(kind);
    if (state.timeout === kind) throw new Error('timeout after server applied write');
    return { code: 200 };
  };
  const executor = createPlaylistExecutor({
    repository: { read: async () => {
      state.reads++;
      state.onRead?.(state.reads);
      return { ids: [...state.ids], name: 'Test' };
    }, add: mutate('add'), delete: mutate('delete'), order: mutate('order') },
    history: {
      list: async () => structuredClone(state.records),
      save: async record => {
        if (state.saving) throw new Error('storage unavailable');
        state.records = [...state.records.filter(r => r.id !== record.id), structuredClone(record)];
      }
    },
    withLock: async (pid, run) => {
      if (state.locked) throw new Error('locked');
      state.locked = true;
      try { return await run(); } finally { state.locked = false; }
    },
    newId: () => `record-${state.records.length}`
  });
  const execute = targetIds => executor.execute({ pid: 'p', beforeIds: initial, targetIds });
  const recover = mode => executor.recover({ pid: 'p', recordId: state.records.at(-1).id, mode });
  return { state, executor, execute, recover };
}

test('partial apply can restore original songs after a failed delete', async () => {
  const { state, execute, recover } = fixture();
  state.fail = 'delete';
  await assert.rejects(execute(['2', '3']), /failed delete/);
  assert.deepEqual(state.ids, ['1', '2', '3']);
  state.fail = null;
  await recover('restore');
  assert.deepEqual(state.ids, ['1', '2']);
  assert.equal(state.records[0].status, 'restored');
});

test('partial apply can resume to the target instead of reverting', async () => {
  const { state, execute, recover } = fixture();
  state.fail = 'delete';
  await assert.rejects(execute(['2', '3']));
  state.fail = null;
  await recover('resume');
  assert.deepEqual(state.ids, ['2', '3']);
});

test('partial restore can be retried after originals were re-added', async () => {
  const { state, execute, recover } = fixture();
  await execute(['2', '3']);
  state.fail = 'delete';
  await assert.rejects(recover('restore'));
  assert.deepEqual(state.ids, ['2', '3', '1']);
  state.fail = null;
  await recover('restore');
  assert.deepEqual(state.ids, ['1', '2']);
});

test('restore can retry a failed final reorder after membership was restored', async () => {
  const { state, execute, recover } = fixture();
  await execute(['2', '3']);
  state.fail = 'order';
  await assert.rejects(recover('restore'));
  assert.deepEqual(state.ids, ['2', '1']);
  state.fail = null;
  await recover('restore');
  assert.deepEqual(state.ids, ['1', '2']);
});

test('a server-applied write with a lost response is verified without repeating the write', async () => {
  const { state, execute } = fixture();
  state.timeout = 'add';
  await execute(['2', '3']);
  assert.deepEqual(state.ids, ['2', '3']);
  assert.equal(state.calls.filter(kind => kind === 'add').length, 1);
});

test('code 200 without the promised mutation is not success', async () => {
  const { state, execute } = fixture();
  state.lie = 'add';
  await assert.rejects(execute(['2', '3']), /实际结果/);
  assert.equal(state.records[0].status, 'failed');
  assert.deepEqual(state.calls, ['add']);
});

test('backup failure stops before the first write', async () => {
  const { state, execute } = fixture();
  state.saving = true;
  await assert.rejects(execute(['2', '1']), /storage/);
  assert.deepEqual(state.calls, []);
});

test('a no-op neither writes nor replaces operation history', async () => {
  const { state, execute } = fixture();
  assert.equal((await execute(['1', '2'])).changed, false);
  assert.deepEqual(state.calls, []);
  assert.deepEqual(state.records, []);
});

test('empty original and empty target playlists are recoverable', async () => {
  const first = fixture([]);
  await first.execute(['3']);
  await first.recover('restore');
  assert.deepEqual(first.state.ids, []);
  const second = fixture();
  await second.execute([]);
  await second.recover('restore');
  assert.deepEqual(second.state.ids, ['1', '2']);
});

test('remote changes before or during write stop the operation', async () => {
  const first = fixture();
  first.state.ids.push('4');
  await assert.rejects(first.execute(['2', '1']), /发生变化/);
  assert.deepEqual(first.state.calls, []);
  const second = fixture();
  second.state.afterMutation = () => second.state.ids.push('4');
  await assert.rejects(second.execute(['2', '3']), /预期之外/);
  assert.equal(second.state.records[0].status, 'conflict');
  await assert.rejects(second.recover('restore'), /其他变化/);
});

test('new writes cannot overwrite an interrupted journal', async () => {
  const { state, executor, execute } = fixture();
  state.fail = 'delete';
  await assert.rejects(execute(['2', '3']));
  state.fail = null;
  await assert.rejects(executor.execute({ pid: 'p', beforeIds: state.ids, targetIds: ['3'] }), /未完成/);
  assert.equal(state.records.length, 1);
});

test('concurrent execution is rejected rather than sharing a backup', async () => {
  const { state, execute } = fixture();
  const first = execute(['2', '1']);
  await assert.rejects(execute(['2', '1']), /locked/);
  await first;
  assert.equal(state.records.length, 1);
});

test('cancellation before writing leaves the original playlist untouched', async () => {
  const { state, executor } = fixture();
  const controller = new AbortController(); controller.abort();
  await assert.rejects(executor.execute({ pid: 'p', beforeIds: state.ids, targetIds: [], signal: controller.signal }), /取消/);
  assert.deepEqual(state.calls, []);
});

test('reviewed conflict resolution requires the exact previewed snapshot', async () => {
  const { state, executor, execute } = fixture();
  state.afterMutation = () => { state.ids.push('4'); state.afterMutation = null; };
  await assert.rejects(execute(['2', '3']));
  const recordId = state.records[0].id;
  await assert.rejects(executor.recover({ pid: 'p', recordId, reviewedIds: ['1', '2'], mode: 'restore' }), /预览期间/);
  await executor.recover({ pid: 'p', recordId, reviewedIds: state.ids, mode: 'restore' });
  assert.deepEqual(state.ids, ['1', '2']);
  assert.ok(state.records[0].recoverySnapshots[0].ids.includes('4'));
});

test('keeping current state resolves an interrupted task without mutating the account', async () => {
  const { state, executor, execute } = fixture();
  state.fail = 'delete';
  await assert.rejects(execute(['2', '3']));
  const calls = [...state.calls];
  await executor.keepCurrent({ pid: 'p', recordId: state.records[0].id, reviewedIds: state.ids });
  assert.deepEqual(state.calls, calls);
  assert.equal(state.records[0].status, 'abandoned');
  state.fail = null;
  await executor.execute({ pid: 'p', beforeIds: state.ids, targetIds: ['3', '2', '1'] });
  assert.deepEqual(state.ids, ['3', '2', '1']);
});

test('unacknowledged writes remain recoverable after the post-write read failed', async () => {
  const { state, execute, recover } = fixture();
  state.afterMutation = () => { state.onRead = () => { throw new Error('read unavailable'); }; };
  await assert.rejects(execute(['2', '3']), /read unavailable/);
  state.onRead = null; state.afterMutation = null;
  await recover('restore');
  assert.deepEqual(state.ids, ['1', '2']);
});

test('cancellation after an applied addition records readback and stops deletion until resume', async () => {
  const { state, executor, recover } = fixture();
  const controller = new AbortController();
  state.afterMutation = () => controller.abort();
  await assert.rejects(executor.execute({ pid: 'p', beforeIds: ['1', '2'], targetIds: ['2', '3'], signal: controller.signal }), /取消/);
  assert.deepEqual(state.calls, ['add']);
  assert.deepEqual(state.records[0].lastVerifiedIds, ['1', '2', '3']);
  state.afterMutation = null;
  await recover('resume');
  assert.deepEqual(state.ids, ['2', '3']);
  assert.deepEqual(state.calls, ['add', 'delete']);
});
