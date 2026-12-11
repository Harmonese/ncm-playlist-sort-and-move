import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { CliError } from './errors.js';

export function dataDirectory(value) {
  return path.resolve(value || process.env.NCM_PLAYLIST_DATA_DIR || path.join(os.homedir(), '.local/share/ncm-playlist'));
}
export async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    const handle = await fs.open(temporary, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(value) + '\n'); await handle.sync(); }
    finally { await handle.close(); }
    await fs.rename(temporary, file);
  } finally { await fs.rm(temporary, { force: true }); }
}
export async function readJson(file) {
  if (typeof file !== 'string' || !file.trim()) throw new CliError('需要有效的文件路径');
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new CliError('本地状态文件无法读取或格式损坏：' + path.basename(file), 'storage_error', 8);
  }
}
