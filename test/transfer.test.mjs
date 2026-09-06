import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransferManager, planTransfer } from '../src/services/playlist-transfer.js';

function fixture() {
  const state = { playlists: { source: ['1', '2'], destination: ['3'] }, records: [], calls: [], fail: null };
  const manager = createTransferManager({
    repository: {
      read: async pid => ({ ids: [...state.playlists[pid]], name: pid }),
      ...Object.fromEntries(['add', 'delete', 'order'].map(kind => [kind, async (pid, ids) => {
        state.calls.push(`${pid}:${kind}`);
        if (state.fail === `${pid}:${kind}`) throw new Error('injected failure');
        if (kind === 'add') state.playlists[pid].push(...ids);
        if (kind === 'delete') state.playlists[pid] = state.playlists[pid].filter(id => !ids.includes(id));
        if (kind === 'order') state.playlists[pid] = [...ids];
        state.afterMutation?.(pid, kind);
        return { code: 200 };
      }]))
    },
    history: { list: async pid => structuredClone(state.records.filter(record => record.pid === pid)),
      save: async record => {
        if (state.failStorage === record.pid) throw new Error('storage failure');
        state.records = [...state.records.filter(r => r.id !== record.id), structuredClone(record)];
      } },
    withLock: async (pid, task) => task(), newId: () => 'transfer'
  });
  const execute = () => manager.execute({ sourcePid: 'source', destinationPid: 'destination',
    sourceIds: ['1', '2'], destinationIds: ['3'], selectedIds: ['1'], mode: 'move' });
  const recover = mode => manager.recover({ transfer: state.records[0].transfer, mode });
  return { state, manager, execute, recover };
}

test('copy/move duplicate policies are explicit and preserve order', () => {
  const options = { sourceIds: ['1', '2'], destinationIds: ['2', '3'], selectedIds: ['1', '2'], mode: 'move' };
  assert.deepEqual(planTransfer(options).sourceTarget, ['2']);
  assert.deepEqual(planTransfer({ ...options, existingPolicy: 'include' }).sourceTarget, []);
  assert.deepEqual(planTransfer({ ...options, mode: 'copy' }).destinationTarget, ['2', '3', '1']);
  assert.throws(() => planTransfer({ ...options, existingPolicy: 'reject' }), /目标已有/);
});

test('failed destination addition never removes source songs; transfer can resume', async () => {
  const { state, execute, recover } = fixture();
  state.fail = 'destination:add';
  await assert.rejects(execute());
  assert.deepEqual(state.playlists.source, ['1', '2']);
  assert.ok(!state.calls.includes('source:delete'));
  state.fail = null;
  await recover('resume');
  assert.deepEqual(state.playlists, { source: ['2'], destination: ['3', '1'] });
  assert.ok(state.records.every(record => !record.transferPending));
});

test('source delete failure keeps a recoverable copy in both playlists', async () => {
  const { state, execute, recover } = fixture();
  state.fail = 'source:delete';
  await assert.rejects(execute());
  assert.deepEqual(state.playlists, { source: ['1', '2'], destination: ['3', '1'] });
  state.fail = null;
  await recover('restore');
  assert.deepEqual(state.playlists, { source: ['1', '2'], destination: ['3'] });
});

test('failed transfer restore retains destination until source recovery succeeds', async () => {
  const { state, execute, recover } = fixture();
  await execute();
  state.fail = 'source:add';
  await assert.rejects(recover('restore'));
  assert.deepEqual(state.playlists.destination, ['3', '1']);
  state.fail = null;
  await recover('restore');
  assert.deepEqual(state.playlists, { source: ['1', '2'], destination: ['3'] });
});

test('both journals are durable before the first mutation', async () => {
  const { state, execute } = fixture();
  state.failStorage = 'source';
  await assert.rejects(execute(), /storage/);
  assert.deepEqual(state.calls, []);
});

test('unrelated destination changes block source deletion', async () => {
  const { state, execute } = fixture();
  state.afterMutation = (pid, kind) => { if (pid === 'destination' && kind === 'add') state.playlists.destination.push('4'); };
  await assert.rejects(execute());
  assert.deepEqual(state.playlists.source, ['1', '2']);
});
