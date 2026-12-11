import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readJson, writeJson } from './files.js';
import { CliError } from './errors.js';

async function run(command, args, input = '', timeout = 30000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let output = ''; let size = 0;
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new CliError('钥匙串操作超时，请检查本机授权提示', 'credential_error', 8)); }, timeout);
    child.stdout.on('data', data => {
      size += data.length;
      if (size > 1024 * 1024) { child.kill(); return; }
      output += data;
    });
    child.stderr.resume();
    child.on('error', () => { clearTimeout(timer); reject(new CliError('无法启动凭据工具', 'credential_error', 8)); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, output }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

export function credentialStore(directory, mode = process.platform === 'darwin' ? 'keychain' : 'file') {
  if (!['keychain', 'file'].includes(mode)) throw new CliError('credential-store 必须为 keychain 或 file');
  const secretFile = path.join(directory, 'credentials.json');
  const service = 'ncm-playlist';
  const account = createHash('sha256').update(directory).digest('hex').slice(0, 24);
  const helper = path.join(directory, 'keychain-helper');
  const source = fileURLToPath(new URL('./keychain.swift', import.meta.url));
  const helperHashFile = path.join(directory, 'keychain-helper-source.json');
  async function keychain(operation, value) {
    if (process.platform !== 'darwin') throw new CliError('当前平台不支持 macOS 钥匙串', 'credential_error', 8);
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const hash = createHash('sha256').update(await fs.readFile(source)).digest('hex');
    const saved = await readJson(helperHashFile);
    if (saved?.hash !== hash || !await fs.stat(helper).then(() => true, () => false)) {
      const temporary = helper + '.' + process.pid;
      const result = await run('/usr/bin/xcrun', ['swiftc', '-O', source, '-o', temporary], '', 60000);
      if (result.code) throw new CliError('首次使用钥匙串需要可用的 Xcode Command Line Tools', 'credential_error', 8);
      await fs.chmod(temporary, 0o700);
      await fs.rename(temporary, helper);
      await writeJson(helperHashFile, { hash });
    }
    const result = await run(helper, [operation, service, account], value == null ? '' : JSON.stringify(value));
    if (result.code === 4) return null;
    if (result.code) throw new CliError('钥匙串访问失败，请检查是否解锁及是否允许访问', 'credential_error', 8);
    return operation === 'read' ? JSON.parse(result.output) : true;
  }
  return {
    mode,
    read: () => mode === 'file' ? readJson(secretFile) : keychain('read'),
    write: value => mode === 'file' ? writeJson(secretFile, value) : keychain('write', value),
    delete: () => mode === 'file' ? fs.rm(secretFile, { force: true }) : keychain('delete')
  };
}
