import { readStoredValue, writeStoredValue } from './storage.js';
import { listOperationHistory, getLatestHistoryPlaylist } from './operation-history.js';

export const ORDER_BACKUP_KEY = 'ncm-playlist-sort:last-order-backup';
const ORDER_BACKUP_OPERATIONS = new Set(['sort', 'move', 'delete', 'script']);

function normalizeBackup(backup) {
  if (!backup || typeof backup !== 'object') return null;
  if (backup.pid === null || backup.pid === undefined) return null;
  if (!Array.isArray(backup.songIds)) return null;

  const operation = ORDER_BACKUP_OPERATIONS.has(backup.operation)
    ? backup.operation
    : 'sort';
  const songIds = backup.songIds.map(id => String(id));
  const songIdSet = new Set(songIds);
  const removedSongIds = [...new Set((backup.removedSongIds || []).map(id => String(id)))]
    .filter(id => songIdSet.has(id));
  const addedSongIds = operation === 'script'
    ? [...new Set((backup.addedSongIds || []).map(id => String(id)))].filter(id => !songIdSet.has(id))
    : [];

  return {
    pid: String(backup.pid),
    playlistName: typeof backup.playlistName === 'string' ? backup.playlistName : '',
    operation,
    songIds,
    removedSongIds: operation === 'delete' || operation === 'script' ? removedSongIds : [],
    addedSongIds,
    createdAt: Number.isFinite(backup.createdAt) ? backup.createdAt : 0
  };
}

export async function loadOrderBackup(pid = null) {
  try {
    const historyPid = pid ?? await getLatestHistoryPlaylist();
    if (historyPid != null) {
      const records = await listOperationHistory(historyPid);
      const record = records.filter(item => item.status !== 'restored').at(-1);
      if (record) {
        return { ...record, recordId: record.id, songIds: record.beforeIds,
          removedSongIds: record.beforeIds.filter(id => !record.targetIds.includes(id)),
          addedSongIds: record.targetIds.filter(id => !record.beforeIds.includes(id)) };
      }
    }
    const stored = await Promise.resolve(readStoredValue(ORDER_BACKUP_KEY));
    const legacy = normalizeBackup(stored);
    return legacy && (pid == null || legacy.pid === String(pid)) ? legacy : null;
  } catch (error) {
    console.warn('[NCM-SORT] 读取排序备份失败', error);
    return null;
  }
}

export async function saveOrderBackup(
  pid,
  songIds,
  playlistName = '',
  { operation = 'sort', removedSongIds = [], addedSongIds = [] } = {}
) {
  const backup = normalizeBackup({
    pid,
    playlistName,
    operation,
    songIds,
    removedSongIds,
    addedSongIds,
    createdAt: Date.now()
  });

  if (!backup) return false;

  try {
    return await Promise.resolve(writeStoredValue(ORDER_BACKUP_KEY, backup));
  } catch (error) {
    console.warn('[NCM-SORT] 保存排序备份失败', error);
    return false;
  }
}

export async function clearOrderBackup() {
  try {
    return await Promise.resolve(writeStoredValue(ORDER_BACKUP_KEY, null));
  } catch (error) {
    console.warn('[NCM-SORT] 清除排序备份失败', error);
    return false;
  }
}
