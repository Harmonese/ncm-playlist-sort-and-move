import { validateRecord } from '../settings/operation-history.js';
import { sameOrder } from '../services/playlist-executor.js';

const id = value => typeof value === 'string' && /^[1-9]\d*$/.test(value);
export function assertExchangeAccount(value, accountId) {
  if (!value || value.version !== 1 || value.accountId !== accountId) throw new Error('交换文件版本或账号不匹配');
}
export function validateHistoryExchange(value, accountId) {
  assertExchangeAccount(value, accountId);
  if (value.format !== 'ncm-playlist-exchange' || value.kind !== 'history'
    || !value.histories || typeof value.histories !== 'object' || Array.isArray(value.histories)) throw new Error('历史交换文件格式无效');
  const pids = Object.keys(value.histories).sort();
  if (!pids.length) throw new Error('历史交换文件为空');
  for (const pid of pids) {
    if (!id(pid) || !Array.isArray(value.histories[pid])) throw new Error('历史歌单 ID 或列表格式无效');
    const names = new Set();
    for (const record of value.histories[pid]) {
      validateRecord(record);
      if (record.pid !== pid || names.has(record.id)) throw new Error('历史歌单不匹配或编号重复');
      names.add(record.id);
      if (record.transfer) {
        const t = record.transfer, source = pid === t.sourcePid;
        if (record.id !== t.id + (source ? ':source' : ':destination')) throw new Error('跨歌单历史记录编号无效');
        if (!id(t.sourcePid) || !id(t.destinationPid)
          || !sameOrder(record.beforeIds, source ? t.sourceBefore : t.destinationBefore)
          || !sameOrder(record.targetIds, source ? t.sourceTarget : t.destinationTarget)) throw new Error('跨歌单记录与传送内容不一致');
        const other = source ? t.destinationPid : t.sourcePid;
        const mate = value.histories[other]?.find(r => r.transfer?.id === t.id);
        if (!mate || !['sourceBefore','destinationBefore','sourceTarget','destinationTarget'].every(key => sameOrder(mate.transfer[key], t[key]))
          || mate.transfer.mode !== t.mode || mate.transfer.sourcePid !== t.sourcePid || mate.transfer.destinationPid !== t.destinationPid) {
          throw new Error('跨歌单历史缺少匹配的配对记录');
        }
      }
    }
  }
  return pids;
}
export function isPendingHistory(record) {
  return record.transferPending || ['pending','running','failed','conflict','restoring'].includes(record.status);
}
export function assertHistoryMerge(existing, incoming) {
  if (existing.some(isPendingHistory)) throw new Error('本地有未完成历史，拒绝导入覆盖');
  for (const record of incoming) {
    const duplicate = existing.find(r => r.id === record.id);
    if (duplicate && JSON.stringify(duplicate) !== JSON.stringify(record)) throw new Error('历史编号冲突');
  }
}
export async function collectHistoryExchange(pid, accountId, list) {
  const histories = {}, pending = [pid];
  while (pending.length) {
    const next = pending.shift();
    if (histories[next]) continue;
    histories[next] = await list(next);
    for (const record of histories[next]) if (record.transfer) pending.push(record.transfer.sourcePid, record.transfer.destinationPid);
  }
  return { format: 'ncm-playlist-exchange', version: 1, accountId, kind: 'history', histories };
}
