import fs from 'node:fs/promises';
import path from 'node:path';
import lockfile from 'proper-lockfile';
import { createHash } from 'node:crypto';
import { readJson, writeJson } from './files.js';
import { CliError } from './errors.js';
import { validateRecord } from '../settings/operation-history.js';

export const identifier = (value, label = 'ID') => {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) throw new CliError(label + ' 必须为正整数');
  return value;
};
export const pendingRecord = r => r.transferPending || ['pending', 'running', 'failed', 'conflict', 'restoring'].includes(r.status);

export function createState(directory, accountId) {
  identifier(accountId, '账号 ID');
  const root = path.join(directory, 'accounts', accountId);
  const filename = (kind, id) => path.join(root, kind, createHash('sha256').update(String(id)).digest('hex') + '.json');
  async function withLock(key, task) {
    const file = filename('locks', key);
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const handle = await fs.open(file, 'a', 0o600); await handle.close();
    let release;
    try { release = await lockfile.lock(file, { realpath: false, stale: 30000, update: 10000, retries: 0 }); }
    catch (error) {
      if (error.code === 'ELOCKED') throw new CliError('该歌单或本地状态正由另一个 CLI 进程处理', 'locked', 5);
      throw error;
    }
    try { return await task(); } finally { await release(); }
  }
  async function read(kind, id) {
    const data = await readJson(filename(kind, id));
    if (!data) return null;
    if (data.version !== 1 || data.accountId !== accountId) throw new CliError('本地状态版本或账号不匹配', 'storage_error', 8);
    return data;
  }
  async function write(kind, id, value) {
    const data = { ...value, version: 1, accountId };
    await writeJson(filename(kind, id), data);
    if (JSON.stringify(await read(kind, id)) !== JSON.stringify(data)) throw new CliError('本地状态读回核验失败', 'storage_error', 8);
    return data;
  }
  const history = {
    async list(pid) {
      identifier(pid, '歌单 ID');
      const data = await read('history', pid);
      if (!data) return [];
      if (!Array.isArray(data.records)) throw new CliError('历史记录格式损坏', 'storage_error', 8);
      const records = data.records.map(validateRecord);
      if (records.some(r => r.pid !== pid) || new Set(records.map(r => r.id)).size !== records.length) {
        throw new CliError('历史记录包含其他歌单或重复编号', 'storage_error', 8);
      }
      return records;
    },
    async save(record) {
      validateRecord(record);
      const old = await history.list(record.pid);
      const next = [...old.filter(r => r.id !== record.id), structuredClone(record)];
      const terminal = next.filter(r => !pendingRecord(r));
      const retained = new Set(terminal.slice(-50).map(r => r.id));
      await write('history', record.pid, { records: next.filter(r => pendingRecord(r) || retained.has(r.id)) });
    }
  };
  return {
    root, accountId, filename, read, write, withLock, history,
    async remove(kind, id) { await fs.rm(filename(kind, id), { force: true }); },
    async assertReady(pids) {
      for (const pid of pids) {
        const pending = (await history.list(pid)).find(pendingRecord);
        if (pending) {
          const error = new CliError('歌单 ' + pid + ' 有未完成任务；请使用 resume、restore 或 abandon 处理', 'needs_recovery', 4);
          error.recordId = pending.id;
          throw error;
        }
      }
    }
  };
}
