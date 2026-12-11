import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createPlaylistExecutor, normalizeSongIds, sameOrder, sameSet } from '../services/playlist-executor.js';
import { createTransferManager, planTransfer } from '../services/playlist-transfer.js';
import { withPlaylistLocks } from '../services/locks.js';
import { validateHistoryExchange, collectHistoryExchange, assertHistoryMerge } from '../data/exchange.js';
import { getPlaylistTrackIds, getAllSongs } from '../data/playlist.js';
import { getPlaylistScriptDiff } from '../data/playlist-plan.js';
import { fetchSongItems } from '../data/song-details.js';
import { createEditor, serializeEditor, restoreEditor, normalizeSettings } from './editor.js';
import { identifier, pendingRecord } from './state.js';
import { readJson, writeJson } from './files.js';
import { CliError } from './errors.js';

export function selection(ids, options = {}) {
  if (options['song-ids'] && options.select) throw new CliError('select 与 song-ids 不能同时使用');
  if (options['song-ids']) {
    const requested = options['song-ids'].split(',').map(id => identifier(id.trim(), '歌曲 ID'));
    if (new Set(requested).size !== requested.length || requested.some(id => !ids.includes(id))) throw new CliError('所选歌曲不存在或重复');
    return ids.filter(id => requested.includes(id));
  }
  if (!options.select) return [...ids];
  const indexes = new Set();
  for (const token of options.select.split(',')) {
    const match = token.trim().match(/^([1-9]\d*)(?:-([1-9]\d*))?$/);
    if (!match) throw new CliError('select 应为 1,3-5 这样的序号，序号从 1 开始');
    const start = Number(match[1]), end = Number(match[2] || match[1]);
    if (!Number.isSafeInteger(end) || start > end || end > ids.length) throw new CliError('选区超出歌曲范围');
    for (let index = start; index <= end; index++) indexes.add(index - 1);
  }
  return ids.filter((id, index) => indexes.has(index));
}

function ids(value) {
  try { return normalizeSongIds(value); }
  catch { throw new CliError('计划或草稿中的歌曲 ID 无效或重复'); }
}
function assertEnvelope(value, accountId) {
  if (!value || value.version !== 1 || value.accountId !== accountId) throw new CliError('文件版本或账号不匹配');
}
function sortCommand(options, settings) {
  if (options.command) {
    if (!options.command.startsWith('sort ')) throw new CliError('sort 的 command 必须是排序命令');
    return options.command;
  }
  const by = options.by;
  if (!['title', 'date', 'artist', 'heat', 'random'].includes(by)) throw new CliError('by 必须为 title、date、artist、heat 或 random');
  const direction = options.direction;
  if (direction && !['asc', 'desc'].includes(direction)) throw new CliError('direction 必须为 asc 或 desc');
  const parts = ['sort', by];
  if (by === 'date') {
    parts.push(direction || (settings.date.descending ? 'desc' : 'asc'));
    if (options['same-date']) {
      if (!['title', 'album', 'album-track'].includes(options['same-date'])) throw new CliError('same-date 必须为 title、album 或 album-track');
      settings.date.sortAlbumsByName = options['same-date'] !== 'title';
      settings.date.sortAlbumTracks = options['same-date'] === 'album-track';
    }
  }
  if (by === 'artist' && direction) parts.push('date', direction);
  if (by === 'heat') {
    parts.push(options.metric || ({ redCount: 'red', commentCount: 'comments' }[settings.heat.metric] || 'popularity'));
    parts.push(direction || (settings.heat.descending ? 'desc' : 'asc'));
  }
  return parts.join(' ');
}

export function createEngine({ api, state, signal, progress = () => {} }) {
  const accountId = state.accountId;
  const requestOptions = () => ({ signal, onProgress: progress });
  const repository = {
    async read(pid) {
      identifier(pid, '歌单 ID');
      // Executor reads also reconcile writes after cancellation; never inherit
      // the cancelled write signal here. Reads remain bounded by transport timeouts.
      const response = await api.fetchPlaylistDetail(pid, { onProgress: progress });
      const playlist = response.playlist;
      if (!playlist) throw new CliError('歌单详情不完整', 'incomplete_data', 8);
      const songIds = ids(getPlaylistTrackIds(playlist).map(String));
      if (Number(playlist.trackCount) !== songIds.length) throw new CliError('歌单索引不完整', 'incomplete_data', 8);
      return { ids: songIds, name: playlist.name || '', playlist };
    },
    add: (...args) => api.addSongsToPlaylist(...args),
    delete: (...args) => api.deleteSongsFromPlaylist(...args),
    order: (...args) => api.updatePlaylistOrder(...args)
  };
  const writer = createPlaylistExecutor({ repository, history: state.history, withLock: state.withLock });
  const transfer = createTransferManager({ repository, history: state.history, withLock: state.withLock });
  const editorOptions = settings => ({ settings, signal, progress });
  const planFor = (pid, before, target, operation, settings) => ({
    format: 'ncm-playlist-plan', version: 1, kind: 'change', id: randomUUID(), accountId, pid,
    playlistName: before.name, beforeIds: before.ids, targetIds: ids(target), operation,
    settings, createdAt: Date.now(), diff: getPlaylistScriptDiff(before.ids, target),
    changes: (() => {
      const positions = new Map(before.ids.map((id, i) => [id, i + 1]));
      const wanted = new Set(target);
      return [...target.map((id, i) => ({ id, from: positions.get(id) || null, to: i + 1 }))
        .filter(row => row.from !== row.to),
        ...before.ids.filter(id => !wanted.has(id)).map(id => ({ id, from: positions.get(id), to: null }))];
    })()
  });
  const preview = async (plan, options) => {
    if (options.output) await writeJson(options.output, plan);
    if (options.apply && !options['dry-run']) return apply(plan);
    return { status: 'preview', plan };
  };
  const getSettings = async options => {
    let settings = (await state.read('settings', 'default'))?.settings || {};
    if (options.config) {
      const value = await readJson(options.config);
      if (!value || value.format !== 'ncm-playlist-settings' || value.version !== 1) throw new CliError('排序配置文件格式或版本无效');
      if (value.accountId && value.accountId !== accountId) throw new CliError('排序配置属于其他账号');
      settings = value.settings;
    }
    settings = normalizeSettings(settings);
    if (options['missing-date']) {
      if (!['first', 'last'].includes(options['missing-date'])) throw new CliError('missing-date 必须为 first 或 last');
      settings.date.missingDatePosition = options['missing-date'];
    }
    return settings;
  };
  async function apply(plan) {
    assertEnvelope(plan, accountId);
    if (plan.format !== 'ncm-playlist-plan') throw new CliError('不是可应用的变更计划文件');
    if (plan.kind === 'change') {
      identifier(plan.pid); ids(plan.beforeIds); ids(plan.targetIds);
      if (plan.operation === 'sort' && !sameSet(plan.beforeIds, plan.targetIds)) throw new CliError('排序计划改变了歌曲集合');
      await state.assertReady([plan.pid]);
      const result = await writer.execute({ pid: plan.pid, beforeIds: plan.beforeIds, targetIds: plan.targetIds,
        playlistName: plan.playlistName, operation: plan.operation, ...requestOptions() });
      return { status: result.changed ? 'completed' : 'unchanged', ...result };
    }
    if (plan.kind === 'transfer') {
      identifier(plan.sourcePid); identifier(plan.destinationPid);
      ids(plan.sourceIds); ids(plan.destinationIds); ids(plan.selectedIds);
      await state.assertReady([plan.sourcePid, plan.destinationPid]);
      return { status: 'completed', ...await transfer.execute({ ...plan, ...requestOptions() }) };
    }
    if (plan.kind === 'recovery') {
      const record = (await state.history.list(identifier(plan.pid))).find(r => r.id === plan.recordId);
      if (!record) throw new CliError('未找到历史记录');
      if (JSON.stringify(record) !== JSON.stringify(plan.record)) throw new CliError('历史记录在预览后已变化', 'conflict', 5);
      if (!['resume', 'restore', 'abandon'].includes(plan.mode)) throw new CliError('恢复方式无效');
      if (record.transfer) {
        for (const pid of [record.transfer.sourcePid, record.transfer.destinationPid]) ids(plan.reviewedSnapshots?.[pid]);
        const result = plan.mode === 'abandon'
          ? await transfer.keepCurrent({ transfer: record.transfer, reviewedSnapshots: plan.reviewedSnapshots })
          : await transfer.recover({ transfer: record.transfer, mode: plan.mode, reviewedSnapshots: plan.reviewedSnapshots, ...requestOptions() });
        return { status: 'completed', result: result || null, recordId: record.id };
      }
      const reviewedIds = ids(plan.reviewedSnapshots?.[record.pid]);
      const result = plan.mode === 'abandon'
        ? await writer.keepCurrent({ pid: record.pid, recordId: record.id, reviewedIds })
        : plan.mode === 'restore' && !pendingRecord(record)
          ? await writer.execute({ pid: record.pid, beforeIds: reviewedIds, targetIds: record.beforeIds,
            operation: 'restore', playlistName: record.playlistName, ...requestOptions() })
          : await writer.recover({ pid: record.pid, recordId: record.id, mode: plan.mode, reviewedIds, ...requestOptions() });
      return { status: 'completed', ...result };
    }
    throw new CliError('计划类型不受支持');
  }

  async function transform(pid, options, operation) {
    await state.assertReady([pid]);
    const before = await repository.read(pid);
    const settings = await getSettings(options);
    const textCommand = operation === 'sort' ? sortCommand(options, settings) : null;
    const holder = createEditor(before.ids, { ...editorOptions(settings), seed: options.seed });
    try {
      const model = holder.model;
      if (options['skip-duplicates']) model.duplicatePolicy = 'skip';
      if (options.select || options['song-ids']) {
        model.selectedIds = new Set(selection(before.ids, options));
        const selected = [...model.selectedIds];
        if (selected.length === 1) model.anchorId = selected[0];
      }
      if (operation === 'sort') await model.sortSelected(textCommand);
      else if (options.file) await model.importFile(await fs.readFile(options.file, 'utf8'));
      else if (options.command) await model.execute(options.command);
      else throw new CliError('需要 --command 或 --file');
      const plan = planFor(pid, before, model.ids, operation, settings);
      plan.quality = model.quality;
      const positions = new Map(before.ids.map((id, i) => [id, i + 1]));
      const titles = new Map(model.items.map(item => [String(item.id), item.title]));
      plan.changes = model.ids.map((id, i) => ({ id, title: titles.get(id) || '',
        from: positions.get(id) || null, to: i + 1 })).filter(row => row.from !== row.to);
      for (const id of plan.diff.removedIds) plan.changes.push({ id, title: '', from: positions.get(id), to: null });
      return preview(plan, options);
    } finally { holder.close(); }
  }

  async function draft(pid, action, options) {
    return state.withLock('draft:' + pid, async () => {
      if (action === 'export' && options.raw) {
        const raw = await fs.readFile(state.filename('drafts', pid), 'utf8');
        const value = { format: 'ncm-playlist-raw-draft', version: 1, accountId, pid, raw };
        if (options.output) await writeJson(options.output, value);
        return { status: 'exported', ...value };
      }
      let saved = await state.read('drafts', pid);
      if (options['expected-revision'] && saved?.revision !== options['expected-revision']) throw new CliError('草稿版本已变化', 'conflict', 5);
      if (action === 'discard') { await state.remove('drafts', pid); return { status: 'discarded' }; }
      if (action === 'create') {
        if (saved) throw new CliError('草稿已存在；可先导出或 discard');
        const before = await repository.read(pid);
        const holder = createEditor(before.ids, editorOptions(await getSettings(options)));
        if (options.file) {
          try {
            if (options['skip-duplicates']) holder.model.duplicatePolicy = 'skip';
            await holder.model.importFile(await fs.readFile(options.file, 'utf8'));
          } catch (error) { holder.close(); throw error; }
        }
        saved = await state.write('drafts', pid, { pid, name: before.name, beforeIds: before.ids,
          editor: serializeEditor(holder.model), revision: randomUUID() });
        holder.close();
        return { status: 'created', draft: saved };
      }
      if (!saved) throw new CliError('没有草稿，请先执行 draft create');
      identifier(saved.pid); ids(saved.beforeIds); ids(saved.editor?.snapshot?.ids);
      if (saved.pid !== pid) throw new CliError('草稿歌单不匹配');
      if (action === 'show') {
        if (options.query || options.offset || options.limit) {
          const items = await fetchSongItems(saved.editor.snapshot.ids, requestOptions());
          const query = (options.query || '').toLowerCase();
          const rows = items.map((item, i) => ({ position: i + 1, ...item }))
            .filter(item => !query || [item.id, item.title, item.artist, item.album].some(v => String(v).toLowerCase().includes(query)));
          const offset = Number(options.offset || 0), limit = Number(options.limit || 100);
          if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new CliError('分页参数无效');
          return { status: 'ok', revision: saved.revision, total: rows.length, offset, items: rows.slice(offset, offset + limit) };
        }
        return { status: 'ok', draft: saved };
      }
      if (['diff', 'apply'].includes(action)) {
        if (action === 'diff' && options.apply) throw new CliError('draft diff 只生成差异；请用 draft apply --apply');
        const plan = planFor(pid, { ids: saved.beforeIds, name: saved.name }, saved.editor.snapshot.ids, 'script');
        const result = await preview(plan, options);
        if (['completed', 'unchanged'].includes(result.status)) {
          await state.write('drafts', pid, { ...saved, beforeIds: [...plan.targetIds], revision: randomUUID() });
        }
        return result;
      }
      const holder = createEditor(saved.editor.snapshot.ids, { ...editorOptions(await getSettings(options)), seed: options.seed });
      try {
        const model = holder.model;
        restoreEditor(model, saved.editor);
        model.selectedIds.clear(); model.anchorId = null;
        if (options['skip-duplicates']) model.duplicatePolicy = 'skip';
        if (options.select || options['song-ids']) {
          model.selectedIds = new Set(selection(model.ids, options));
          model.anchorId = [...model.selectedIds].length === 1 ? [...model.selectedIds][0] : null;
        }
        if (action === 'export') {
          if (!options.output) throw new CliError('导出需要 --output');
          const text = options.kind === 'replay' ? model.exportReplay() : model.exportSnapshot();
          await fs.writeFile(options.output, text, { mode: 0o600 });
          return { status: 'exported', output: options.output };
        }
        if (action === 'undo') await model.undo();
        else if (action === 'redo') await model.redo();
        else if (action === 'reload') {
          const before = await repository.read(pid);
          await model.importFile('# ncm-playlist-command: 2\nclear\n' + before.ids.map(id => 'song ' + id).join('\n'));
          saved.beforeIds = before.ids;
        } else if (action === 'refresh') { holder.refresh(); await model.validate(); }
        else if (action === 'import') {
          if (!options.file) throw new CliError('导入需要 --file');
          await model.importFile(await fs.readFile(options.file, 'utf8'));
        } else if (action === 'edit') {
          if (options.action === 'remove-selected') await model.removeSelected();
          else if (options.action === 'move-selected') {
            if (!/^(0|[1-9]\d*)$/.test(options.target || '')) throw new CliError('target 必须为非负整数');
            await model.moveSelected(Number(options.target));
          } else if (options.file) await model.importFile(await fs.readFile(options.file, 'utf8'));
          else if (options.command?.startsWith('sort ')) await model.sortSelected(options.command);
          else if (options.command) await model.execute(options.command);
          else throw new CliError('编辑需要 --command、--file 或 --action');
        } else throw new CliError('未知草稿操作');
        saved = await state.write('drafts', pid, { ...saved, editor: serializeEditor(model), revision: randomUUID() });
        return { status: 'saved', draft: saved };
      } finally { holder.close(); }
    });
  }

  const historyExport = pid => collectHistoryExchange(pid, accountId, state.history.list);
  async function importHistory(value) {
    const pids = validateHistoryExchange(value, accountId);
    return withPlaylistLocks(pids, async () => {
      for (const pid of pids) assertHistoryMerge(await state.history.list(pid), value.histories[pid]);
      for (const pid of pids) for (const record of value.histories[pid]) await state.history.save(record);
      return { status: 'imported', playlists: pids };
    }, state.withLock);
  }

  return {
    apply, repository, state,
    async run(group, command, options) {
      const pid = options['playlist-id'] ? identifier(options['playlist-id'], '歌单 ID') : null;
      const requirePid = () => { if (!pid) throw new CliError('需要 --playlist-id'); return pid; };
      if (options.apply && options['dry-run']) throw new CliError('apply 与 dry-run 不能同时使用');
      if (group === 'plan' && options.apply) throw new CliError('plan 只生成差异；请用 apply --file --apply');
      if (group === 'sort') return transform(requirePid(), options, 'sort');
      if (group === 'edit' || (group === 'script' && command === 'run') || group === 'plan') return transform(requirePid(), options, 'script');
      if (group === 'apply') {
        if (!options.file) throw new CliError('需要 --file 具体计划');
        const plan = await readJson(options.file);
        if (!options.apply) return { status: 'preview', plan };
        return apply(plan);
      }
      if (group === 'songs' && command === 'list') {
        const data = await getAllSongs(requirePid(), requestOptions());
        const query = (options.query || '').toLowerCase();
        const rows = data.items.map((item, i) => ({ position: i + 1, ...item }))
          .filter(item => !query || [item.id, item.title, item.artist, item.album].some(value => String(value).toLowerCase().includes(query)));
        const offset = Number(options.offset || 0), limit = Number(options.limit || 100);
        if (!/^(0|[1-9]\d*)$/.test(String(offset)) || !/^[1-9]\d*$/.test(String(limit)) || limit > 10000) throw new CliError('分页参数无效');
        return { status: 'ok', total: rows.length, offset, items: rows.slice(offset, offset + limit) };
      }
      if (group === 'draft') return draft(requirePid(), command, options);
      if (group === 'transfer') {
        const sourcePid = identifier(options['source-id'], '源歌单 ID');
        const destinationPid = identifier(options['destination-id'], '目标歌单 ID');
        if (sourcePid === destinationPid) throw new CliError('源歌单与目标歌单不能相同');
        await state.assertReady([sourcePid, destinationPid]);
        const source = await repository.read(sourcePid), destination = await repository.read(destinationPid);
        const selectedIds = selection(source.ids, options);
        const mode = options.mode || 'copy', existingPolicy = options.existing || 'skip';
        const targets = planTransfer({ sourceIds: source.ids, destinationIds: destination.ids, selectedIds, mode, existingPolicy });
        return preview({ format: 'ncm-playlist-plan', version: 1, kind: 'transfer', accountId, id: randomUUID(),
          sourcePid, destinationPid, sourceIds: source.ids, destinationIds: destination.ids,
          selectedIds, mode, existingPolicy, ...targets, createdAt: Date.now() }, options);
      }
      if (group === 'history') {
        if (command === 'export' && options.raw) {
          const raw = await fs.readFile(state.filename('history', requirePid()), 'utf8');
          const value = { format: 'ncm-playlist-history-raw', version: 1, accountId, pid, raw };
          if (options.output) await writeJson(options.output, value);
          return { status: 'exported', ...value };
        }
        if (command === 'import') return importHistory(await readJson(options.file));
        const records = await state.history.list(requirePid());
        if (command === 'list') return { status: 'ok', records };
        if (command === 'show') {
          const record = records.find(r => r.id === options['record-id']);
          if (!record) throw new CliError('未找到历史记录');
          return { status: 'ok', record };
        }
        if (command === 'export') {
          const value = await historyExport(pid);
          if (options.output) await writeJson(options.output, value);
          return { status: 'exported', ...value };
        }
      }
      if (['resume', 'restore', 'abandon'].includes(group)) {
        const record = (await state.history.list(requirePid())).find(r => r.id === options['record-id']);
        if (!record) throw new CliError('未找到历史记录；需要正确的 --record-id');
        const plan = { format: 'ncm-playlist-plan', version: 1, kind: 'recovery', accountId,
          id: randomUUID(), pid, recordId: record.id, record: structuredClone(record),
          mode: group, reviewedSnapshots: {}, targets: {}, createdAt: Date.now() };
        const pids = record.transfer ? [record.transfer.sourcePid, record.transfer.destinationPid] : [pid];
        for (const next of pids) {
          const before = await repository.read(next);
          plan.reviewedSnapshots[next] = before.ids;
          const isSource = next === record.transfer?.sourcePid;
          plan.targets[next] = group === 'abandon' ? before.ids : record.transfer
            ? (group === 'restore' ? (isSource ? record.transfer.sourceBefore : record.transfer.destinationBefore)
              : (isSource ? record.transfer.sourceTarget : record.transfer.destinationTarget))
            : group === 'restore' ? record.beforeIds : record.targetIds;
        }
        // External changes require review of a saved plan, not a one-shot force.
        if (options.apply) {
          for (const next of pids) {
            const related = next === pid ? record : (await state.history.list(next)).find(r => r.transfer?.id === record.transfer.id);
            if (!related || (!sameOrder(plan.reviewedSnapshots[next], related.lastVerifiedIds)
                && !sameOrder(plan.reviewedSnapshots[next], related.stepExpectedIds || [])) || related.status === 'conflict') {
              throw new CliError('当前歌单有外部变化；请先保存恢复预览，再用 apply --file 明确应用', 'conflict', 5);
            }
          }
        }
        return preview(plan, options);
      }
      if (group === 'config') {
        if (command === 'show' || command === 'export') {
          const value = { format: 'ncm-playlist-settings', version: 1, accountId, settings: await getSettings({}) };
          if (options.output) await writeJson(options.output, value);
          return { status: 'ok', ...value };
        }
        if (command === 'import') {
          const value = await readJson(options.file);
          assertEnvelope(value, accountId);
          if (value.format !== 'ncm-playlist-settings') throw new CliError('排序配置格式无效');
          return state.withLock('settings', async () => ({ status: 'saved',
            ...await state.write('settings', 'default', { settings: normalizeSettings(value.settings) }) }));
        }
      }
      if (group === 'run') {
        const task = await readJson(options.task || options.file);
        if (task?.format !== 'ncm-playlist-task' || task.version !== 1 || !['sort', 'script', 'transfer'].includes(task.command)) throw new CliError('任务文件格式或命令无效');
        if (task.accountId !== accountId) throw new CliError('任务绑定的账号不匹配');
        const fields = task.options || {};
        if (typeof fields !== 'object' || Array.isArray(fields)) throw new CliError('任务选项无效');
        // A task file cannot grant itself write permission or override login/storage.
        const allowed = ['playlist-id', 'by', 'direction', 'same-date', 'missing-date', 'metric',
          'command', 'file', 'select', 'song-ids', 'seed', 'config', 'source-id', 'destination-id', 'mode', 'existing'];
        if (Object.keys(fields).some(key => !allowed.includes(key) || typeof fields[key] !== 'string')) throw new CliError('任务包含不支持的选项');
        return this.run(task.command, task.command === 'script' ? 'run' : null,
          { ...fields, apply: options.apply, 'dry-run': options['dry-run'], output: options.output });
      }
      throw new CliError('未知命令或子命令；运行 --help 查看用法');
    }
  };
}
