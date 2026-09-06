import { readStoredValue, writeStoredValue } from './storage.js';

export const HISTORY_PREFIX = 'ncm-playlist-sort:operation-history:';
const latestKey = 'ncm-playlist-sort:latest-history-playlist';
const statuses = new Set(['pending', 'running', 'failed', 'conflict', 'completed', 'restoring', 'restored', 'abandoned']);

function validateIds(ids) {
  return Array.isArray(ids) && ids.every(id => typeof id === 'string' && /^[1-9]\d*$/.test(id))
    && new Set(ids).size === ids.length;
}

export function validateRecord(record) {
  if (!record || record.version !== 1 || typeof record.id !== 'string'
    || typeof record.pid !== 'string' || !statuses.has(record.status)
    || !validateIds(record.beforeIds) || !validateIds(record.targetIds)
    || !validateIds(record.lastVerifiedIds)
    || !Number.isFinite(record.createdAt) || !Number.isFinite(record.updatedAt)) {
    throw new Error('操作历史损坏，已停止写回。请先导出并检查备份');
  }
  if (record.step != null && (!['add', 'delete', 'order'].includes(record.step)
    || !validateIds(record.stepBeforeIds) || !validateIds(record.stepExpectedIds))) {
    throw new Error('操作步骤记录损坏，已停止写回');
  }
  if (record.transfer) {
    const transfer = record.transfer;
    if (typeof transfer.id !== 'string' || typeof transfer.sourcePid !== 'string'
      || typeof transfer.destinationPid !== 'string' || transfer.sourcePid === transfer.destinationPid
      || ![transfer.sourcePid, transfer.destinationPid].includes(record.pid)
      || !['copy', 'move'].includes(transfer.mode)
      || !['sourceBefore', 'destinationBefore', 'sourceTarget', 'destinationTarget'].every(key => validateIds(transfer[key]))) {
      throw new Error('跨歌单记录损坏，已停止写回');
    }
  }
  return record;
}

export async function listOperationHistory(pid) {
  const stored = await readStoredValue(HISTORY_PREFIX + String(pid));
  if (stored == null) return [];
  if (!Array.isArray(stored)) throw new Error('操作历史格式不正确，已停止写回');
  const records = stored.map(validateRecord);
  if (records.some(record => record.pid !== String(pid)) || new Set(records.map(record => record.id)).size !== records.length) {
    throw new Error('操作历史包含错误歌单或重复记录');
  }
  return records;
}

export async function persistOperationRecord(record) {
  validateRecord(record);
  const history = await listOperationHistory(record.pid);
  const next = [...history.filter(item => item.id !== record.id), structuredClone(record)];
  // Never evict interrupted work. Retain the latest 50 terminal snapshots.
  const terminal = next.filter(item => !item.transferPending && ['completed', 'restored', 'abandoned'].includes(item.status));
  const keep = new Set(terminal.slice(-50).map(item => item.id));
  const retained = next.filter(item => item.transferPending || !['completed', 'restored', 'abandoned'].includes(item.status) || keep.has(item.id));
  const key = HISTORY_PREFIX + record.pid;
  if (!await writeStoredValue(key, retained)) throw new Error('无法保存操作备份，已停止写回');
  const verified = await readStoredValue(key);
  if (JSON.stringify(verified) !== JSON.stringify(retained)) {
    throw new Error('备份写入校验失败，已停止写回');
  }
  // This pointer is only for the compatibility UI. Records are keyed by playlist.
  await writeStoredValue(latestKey, record.pid);
  return structuredClone(record);
}

export async function getLatestHistoryPlaylist() {
  return readStoredValue(latestKey);
}

export async function exportOperationHistory(pid) {
  return JSON.stringify({ format: 'ncm-playlist-history', version: 1, pid: String(pid),
    records: await listOperationHistory(pid) }, null, 2);
}

export async function exportRawOperationHistory(pid) {
  return JSON.stringify({ format: 'ncm-playlist-history-raw', version: 1, pid: String(pid),
    data: await readStoredValue(HISTORY_PREFIX + String(pid)) }, null, 2);
}
