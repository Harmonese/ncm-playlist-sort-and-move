#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { realpathSync, readFileSync } from 'node:fs';
import { dataDirectory } from './files.js';
import { credentialStore } from './credentials.js';
import { login, status } from './auth.js';
import { authenticatedClient } from './client.js';
import { configureRequestClient } from '../ncm/request.js';
import { createState } from './state.js';
import { createEngine } from './engine.js';
import { formatResult } from './output.js';
import { CliError, publicError, authRequired } from './errors.js';

const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
const help = [
  'ncm-playlist — 网易云歌单命令行工具',
  '',
  '登录：auth login|status|logout [--browser brave|chromium]',
  '读取：playlist list|show --playlist-id ID；songs list --playlist-id ID [--query TEXT]',
  '排序：sort --playlist-id ID --by title|date|artist|heat|random [--direction asc|desc]',
  '编辑：edit --playlist-id ID --command "move 2 5 0"',
  '文件：script run --playlist-id ID --file commands.nplc',
  '草稿：draft create|show|edit|diff|apply|undo|redo|reload|refresh|discard|import|export --playlist-id ID',
  '预览：plan --playlist-id ID --command "sort date desc" --output plan.json',
  '应用：apply --file plan.json --apply',
  '传送：transfer --source-id ID --destination-id ID --mode copy|move --existing skip|include|reject',
  '历史：history list|show|export|import --playlist-id ID [--record-id ID]',
  '恢复：resume|restore|abandon --playlist-id ID --record-id ID [--output review.json]',
  '配置：config show|import|export [--file settings.json] [--output settings.json]',
  '定时：run --task task.json [--apply]',
  '',
  '写回默认关闭：--dry-run 只预览；--apply 显式授权该次远端写入。',
  '选择：--select 1,3-5 或 --song-ids 123,456；排序只调整所选槽位。',
  '排序：--same-date title|album|album-track --missing-date first|last',
  '      --metric popularity|red|comments --config settings.json --seed TEXT',
  '草稿：--action remove-selected|move-selected [--target N]；--kind snapshot|replay',
  '公共：--data-dir PATH --credential-store keychain|file --proxy URL --json --help',
  '分页：--offset N --limit N；版本：--expected-revision REV',
  '',
  '只在 auth login 打开独立浏览器；凭据默认使用 macOS 钥匙串。',
  '编辑和草稿命令不会自动写回；draft apply 也需要 --apply。',
  '存在未完成任务时停止该歌单的新写入；通过恢复命令明确处理。',
  '详细契约与文件格式：docs/cli.md'
].join('\n');

function positive(value, name) {
  if (!/^[1-9]\d*$/.test(value || '')) throw new CliError(name + ' 必须为正整数');
  return value;
}
export async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout || (text => process.stdout.write(text + '\n'));
  const stderr = io.stderr || (text => process.stderr.write(text + '\n'));
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.on('SIGINT', cancel); process.on('SIGTERM', cancel);
  let values = {};
  try {
    let positionals;
    try {
      ({ values, positionals } = parseArgs({ args: argv, allowPositionals: true,
        options: { help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' }, json: { type: 'boolean' },
          'data-dir': { type: 'string' }, 'credential-store': { type: 'string' },
          proxy: { type: 'string' }, browser: { type: 'string', default: 'brave' },
          'login-timeout': { type: 'string', default: '300' }, 'playlist-id': { type: 'string' },
          apply: { type: 'boolean' }, 'dry-run': { type: 'boolean' },
          by: { type: 'string' }, direction: { type: 'string' }, 'same-date': { type: 'string' },
          'missing-date': { type: 'string' }, metric: { type: 'string' },
          command: { type: 'string' }, file: { type: 'string' }, output: { type: 'string' },
          config: { type: 'string' }, select: { type: 'string' }, 'song-ids': { type: 'string' },
          seed: { type: 'string' }, action: { type: 'string' }, target: { type: 'string' },
          kind: { type: 'string' }, raw: { type: 'boolean' }, 'skip-duplicates': { type: 'boolean' },
          'expected-revision': { type: 'string' }, 'record-id': { type: 'string' },
          'source-id': { type: 'string' }, 'destination-id': { type: 'string' },
          mode: { type: 'string' }, existing: { type: 'string' },
          query: { type: 'string' }, offset: { type: 'string' }, limit: { type: 'string' }, task: { type: 'string' } } }));
    } catch { throw new CliError('命令参数不正确；运行 ncm-playlist --help 查看帮助'); }
    if (values.version) { stdout(version); return 0; }
    if (values.help || !positionals.length) { stdout(help); return 0; }
    const [group, command, ...extra] = positionals;
    if (extra.length) throw new CliError('存在多余的位置参数');
    const directory = dataDirectory(values['data-dir']);
    const store = credentialStore(directory, values['credential-store']);
    const proxy = values.proxy;
    if (proxy && !/^https?:\/\//i.test(proxy)) throw new CliError('--proxy 目前仅支持 HTTP(S) 代理地址');
    const common = { store, proxy, signal: controller.signal };
    let result;
    if (group === 'auth' && command === 'login') {
      const timeout = Number(positive(values['login-timeout'], 'login-timeout'));
      if (timeout > 3600) throw new CliError('login-timeout 不得超过 3600 秒');
      result = await login({ ...common, browser: values.browser, timeout, progress: stderr });
    } else if (group === 'auth' && command === 'status') result = await status(common);
    else if (group === 'auth' && command === 'logout') {
      await store.delete();
      result = { status: 'logged_out', message: '已清除 CLI 登录凭据；浏览器账号不受影响' };
    } else if (group === 'playlist' && ['show', 'list'].includes(command)) {
      if (command === 'show') positive(values['playlist-id'], 'playlist-id');
      const client = await authenticatedClient(store, { proxy, signal: controller.signal });
      try {
        if (command === 'show') {
          const response = await client.api.fetchPlaylistDetail(values['playlist-id'], { signal: controller.signal });
          const p = response.playlist;
          if (!p) throw new CliError('歌单详情不完整', 'incomplete_data', 8);
          const ids = (p.trackIds?.length ? p.trackIds : p.tracks || []).map(song => String(song.id));
          if (new Set(ids).size !== ids.length || p.trackCount !== ids.length) throw new CliError('歌单索引不完整', 'incomplete_data', 8);
          result = { status: 'ok', account: client.account, playlist: { id: String(p.id),
            name: p.name, trackCount: p.trackCount, ids } };
        } else {
          const response = await client.api.fetchUserPlaylists(client.account.id, { signal: controller.signal });
          if (!Array.isArray(response.playlist)) throw new CliError('歌单列表不完整', 'incomplete_data', 8);
          result = { status: 'ok', account: client.account, more: Boolean(response.more),
            playlists: response.playlist.map(p => ({ id: String(p.id), name: p.name, trackCount: p.trackCount,
              owned: String(p.creator?.userId) === client.account.id })) };
        }
        await client.persist();
      } finally { await client.close(); }
    } else {
      const commands = ['sort', 'edit', 'script', 'plan', 'apply', 'songs', 'draft', 'transfer', 'history', 'resume', 'restore', 'abandon', 'config', 'run'];
      if (!commands.includes(group)) throw new CliError('未知命令；运行 ncm-playlist --help 查看帮助');
      if (values.apply && values['dry-run']) throw new CliError('apply 与 dry-run 不能同时使用');
      const client = await authenticatedClient(store, { proxy, signal: controller.signal, readOnly: !values.apply });
      configureRequestClient(client.post);
      try {
        const engine = createEngine({ api: client.api, state: createState(directory, client.account.id),
          signal: controller.signal, progress: value => stderr(JSON.stringify({ progress: value })) });
        result = await engine.run(group, command, values);
        await client.persist();
      } finally { configureRequestClient(null); await client.close(); }
    }
    stdout(values.json ? JSON.stringify(result) : formatResult(result));
    return 0;
  } catch (error) {
    if ([301, 302, 401, 403].includes(error.code) || error.kind === 'access') {
      const converted = authRequired(); converted.recordId = error.recordId; error = converted;
    }
    if (!(error instanceof CliError) && !error.kind) {
      const text = String(error.message || '');
      const replacement = /未完成任务/.test(text) ? new CliError('存在未完成任务，请先处理历史记录', 'needs_recovery', 4)
        : /发生变化|已变化|外部变化|预览.*变化|核验.*不一致/.test(text) ? new CliError('歌单状态与预期不一致，请检查变更及历史记录', 'conflict', 5)
        : /无效|超出|请选择|不支持|文件第|需要|不存在|重复|不匹配|格式|版本|配对|编号冲突|必须/.test(text) ? new CliError(text) : null;
      if (replacement) { replacement.recordId = error.recordId; error = replacement; }
    }
    const result = { ...publicError(error), ...(error.recordId ? { recordId: error.recordId } : {}) };
    stderr(values.json ? JSON.stringify(result) : result.status + ': ' + result.message);
    return controller.signal.aborted ? 130 : error.exitCode || (error.kind === 'cancelled' ? 130 : 8);
  } finally {
    process.removeListener('SIGINT', cancel); process.removeListener('SIGTERM', cancel);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = await main();
}
