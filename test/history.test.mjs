import test from 'node:test';
import assert from 'node:assert/strict';
import { persistOperationRecord, listOperationHistory, exportOperationHistory, HISTORY_PREFIX } from '../src/settings/operation-history.js';
let storage;
test.beforeEach(() => {
  storage = new Map();
  globalThis.GM_getValue = key => structuredClone(storage.get(key));
  globalThis.GM_setValue = (key, value) => storage.set(key, structuredClone(value));
});
const record = (pid, id) => ({ version: 1, id, pid, beforeIds: [], targetIds: ['1'], lastVerifiedIds: [],
  status: 'pending', createdAt: 1, updatedAt: 1 });

test('empty snapshots and histories for separate playlists survive round-trip and export', async () => {
  await persistOperationRecord(record('A', '1'));
  await persistOperationRecord(record('B', '2'));
  assert.deepEqual((await listOperationHistory('A'))[0].beforeIds, []);
  assert.equal((await listOperationHistory('B'))[0].id, '2');
  assert.equal(JSON.parse(await exportOperationHistory('A')).records.length, 1);
});

test('write acknowledgement without durable content is rejected', async () => {
  globalThis.GM_setValue = () => undefined;
  await assert.rejects(persistOperationRecord(record('A', '1')), /校验失败/);
});

test('malformed or foreign records fail closed rather than erase existing backups', async () => {
  storage.set(HISTORY_PREFIX + 'A', [record('B', '1')]);
  await assert.rejects(listOperationHistory('A'), /错误歌单/);
  storage.set(HISTORY_PREFIX + 'A', [{ ...record('A', '1'), step: 'delete', stepBeforeIds: ['1'] }]);
  await assert.rejects(listOperationHistory('A'), /步骤记录/);
});

test('retention never evicts interrupted work or incomplete cross-playlist tasks', async () => {
  await persistOperationRecord(record('A', 'pending'));
  for (let i = 0; i < 55; i++) await persistOperationRecord({ ...record('A', String(i)), status: 'completed' });
  const records = await listOperationHistory('A');
  assert.equal(records.length, 51);
  assert.ok(records.some(item => item.id === 'pending'));
});
