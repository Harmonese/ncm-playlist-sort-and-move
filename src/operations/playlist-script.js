import {
  fetchAlbumDetail
} from '../ncm/api.js';
import {
  buildPlaylistScript,
  parsePlaylistScript,
  parseSongOnlyPlaylistScript
} from '../data/playlist-script-protocol.js';
import {
  getPlaylistScriptState,
  resolveCommand,
  resolvePlaylistCommands,
  resolveSortConfig
} from '../data/playlist-plan.js';
import { clearHeatCaches, ensureHeatMetric } from '../data/heat.js';
import { getAllSongs } from '../data/playlist.js';
import { clearPublishTimeCache, ensurePublishTimes } from '../data/publish-time.js';
import { fetchSongItems } from '../data/song-details.js';
import { loadArtistSortSettings } from '../settings/artist-sort.js';
import { loadDateSortSettings, saveDateSortSettings } from '../settings/date-sort.js';
import { loadHeatSortConfig } from '../settings/heat-sort.js';
import { loadPlaylistScript, savePlaylistScript, exportRawPlaylistScript, discardPlaylistScriptChanges } from '../settings/playlist-script.js';
import { commitPlaylistChange } from '../services/playlist-writer.js';
import { loadTitleSortConfig } from '../settings/title-sort.js';
import {
  showPlaylistScriptDialog
} from '../ui/dialogs.js';
import { swalClasses } from '../ui/styles.js';
import { showToast } from '../utils/dom.js';
import { showChangePreview } from '../ui/change-preview.js';
import { runProgressTask } from '../ui/progress.js';
import { downloadText } from '../utils/text.js';

async function reviewInvalidDraft(pid, error) {
  const result = await Swal.fire({ icon: 'error', title: '已保存草稿需要检查', text: error.message,
    showCancelButton: true, confirmButtonText: '导出原始草稿', cancelButtonText: '取消', customClass: swalClasses });
  if (result.isConfirmed) downloadText(`歌单-${pid}-原始草稿.json`, await exportRawPlaylistScript(pid), 'application/json');
}

function normalizeIds(ids) {
  return ids.map(id => String(id));
}

function showOperationError(title, error) {
  return Swal.fire({
    icon: 'error',
    title,
    text: error?.message || String(error),
    customClass: swalClasses
  });
}

function getDriftWarning(state) {
  if (!state.currentChanged) return '';
  if (state.conflicted) {
    return '当前歌单和本地脚本都已发生变化。继续应用会以本地脚本覆盖当前歌单变化。';
  }
  return '当前歌单已偏离上次应用后的状态。继续应用会以本地脚本覆盖当前歌单变化。';
}

async function getEditorScript(saved, currentIds, resolveScript) {
  if (!saved) return buildPlaylistScript(currentIds);
  if (!saved.scriptText.trim()) return '';

  let commands;
  try {
    commands = parsePlaylistScript(saved.scriptText);
  } catch (error) {
    throw new Error(`已保存的歌单编排脚本无法解析，已停止操作：${error.message || String(error)}`);
  }

  if (!commands.some(command => command.type === 'album')) {
    return buildPlaylistScript(commands.map(command => command.id));
  }

  try {
    showToast('正在将旧版专辑命令展开为歌曲命令...');
    const expanded = await resolveScript(commands);
    return buildPlaylistScript(expanded.songIds);
  } catch (error) {
    throw new Error(`已保存的专辑命令无法安全展开，已停止操作：${error.message || String(error)}`);
  }
}

export async function editPlaylistScript(pid) {
  showToast('开始获取歌单歌曲...');
  let { playlist, items, originalSongIds } = await runProgressTask('读取歌单歌曲', options => getAllSongs(pid, options));
  let saved;
  try { saved = await loadPlaylistScript(pid); }
  catch (error) { await reviewInvalidDraft(pid, error); return; }
  let currentIds = normalizeIds(originalSongIds);
  const albumResponses = new Map();
  const songItemsById = new Map(items.map(item => [String(item.id), item]));
  const fetchAlbum = async (albumId, options = {}) => {
    if (!albumResponses.has(albumId)) {
      albumResponses.set(albumId, await fetchAlbumDetail(albumId, options));
    }
    return albumResponses.get(albumId);
  };
  const resolveScript = commands => resolvePlaylistCommands(commands, { fetchAlbum });
  const resolveSongItems = async (ids, options = {}) => {
    const missingIds = [...new Set(ids.map(id => String(id)))].filter(id => !songItemsById.has(id));
    if (missingIds.length) {
      for (const item of await fetchSongItems(missingIds, options)) {
        songItemsById.set(String(item.id), item);
      }
    }
    const missingAfterFetch = ids
      .map(id => String(id))
      .filter(id => !songItemsById.has(id));
    if (missingAfterFetch.length) {
      throw new Error(`歌曲详情不完整，缺少：${missingAfterFetch.slice(0, 5).join('、')}`);
    }
    return ids.map(id => songItemsById.get(String(id)));
  };
  const sortSettingsPromise = Promise.all([
    loadTitleSortConfig(),
    loadDateSortSettings(),
    loadArtistSortSettings(),
    loadHeatSortConfig()
  ]).then(([title, date, artist, heat]) => ({ title, date, artist, heat }));
  const resolveCommandWithCache = async (command, plan, options = {}) => {
    if (command.type !== 'sort') return resolveCommand(command, { fetchAlbum: id => fetchAlbum(id, options) });
    if (!plan || !Array.isArray(plan.songIds)) {
      throw new Error('排序命令缺少当前执行方案');
    }

    if (command.key === 'random') {
      return resolveCommand(command, {
        fetchAlbum,
        sortConfig: { random: true, randomFn: Math.random }
      });
    }

    const sortItems = await resolveSongItems(plan.songIds, options);
    let quality = '';
    const settings = await sortSettingsPromise;
    const sortConfig = resolveSortConfig(command, settings);
    if (command.key === 'date'
      || (command.key === 'artist' && sortConfig.artist.sortSameArtistByDate)) {
      const summary = await ensurePublishTimes(sortItems, options);
      if (summary.missing) quality = `${summary.missing} 首歌曲缺少发行日期，将排在${sortConfig.date.missingDatePosition === 'first' ? '最前' : '最后'}。`;
    }
    if (command.key === 'heat') {
      const metricResult = await ensureHeatMetric(sortItems, sortConfig.heat.metric, options);
      if (metricResult.missing) quality = `${metricResult.missing} 首歌曲缺少排序指标，将排在末尾。`;
    }
    return { ...await resolveCommand(command, { fetchAlbum, sortConfig, sortItems }), quality };
  };
  let initialScript;
  try { initialScript = await getEditorScript(saved, currentIds, resolveScript); }
  catch (error) { await reviewInvalidDraft(pid, error); return; }
  const state = getPlaylistScriptState(currentIds, saved);

  let draftRevision = saved?.updatedAt ?? null;
  const savedRevision = value => { draftRevision = value.updatedAt; };
  const saveDraft = async scriptText => {
    const success = await savePlaylistScript(pid, { scriptText,
      appliedSongIds: saved?.appliedSongIds || currentIds,
      appliedScriptText: saved?.appliedScriptText ?? buildPlaylistScript(currentIds) },
    { expectedUpdatedAt: draftRevision, onSaved: savedRevision });
    if (!success) throw new Error('草稿保存失败，请导出编辑结果后重试');
  };
  let scriptText, commands, expanded;
  while (true) {
  const editorResult = await showPlaylistScriptDialog(initialScript, {
    playlistName: playlist.name,
    currentCount: currentIds.length,
    currentItems: items,
    resolveScript,
    resolveCommand: resolveCommandWithCache,
    resolveSongItems,
    onSave: saveDraft,
    onDiscard: () => discardPlaylistScriptChanges(pid, saved, draftRevision),
    missingDatePosition: (await sortSettingsPromise).date.missingDatePosition,
    onMissingDateChange: async position => {
      const next = { ...await loadDateSortSettings(), missingDatePosition: position };
      if (!await saveDateSortSettings(next)) throw new Error('排序设置保存失败，请重试');
      (await sortSettingsPromise).date = next;
    },
    onRefresh: async () => { songItemsById.clear(); albumResponses.clear(); clearHeatCaches(); clearPublishTimeCache(); },
    onReload: async options => {
      const latest = await getAllSongs(pid, options);
      for (const item of latest.items) songItemsById.set(String(item.id), item);
      return latest;
    },
    onReloadAccepted: latest => {
      playlist = latest.playlist; items = latest.items; currentIds = normalizeIds(latest.originalSongIds);
    },
    warning: getDriftWarning(state)
  });
  if (!editorResult.isConfirmed) return;

  scriptText = editorResult.value.scriptText
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n');
  commands = parseSongOnlyPlaylistScript(scriptText);

  try {
    showToast('正在展开歌单编排脚本...');
    expanded = await resolveScript(commands);
  } catch (error) {
    await showOperationError('脚本展开失败', error);
    return;
  }

  await saveDraft(scriptText);
  const previewResult = await showChangePreview({
    playlistName: playlist.name, beforeIds: currentIds, targetIds: expanded.songIds,
    items: [...items, ...await resolveSongItems(expanded.songIds)], cancelButtonText: '返回编辑',
    warning: getDriftWarning(state)
  });
  if (!previewResult.isConfirmed) { initialScript = scriptText; continue; }

  break;
  }

  let backupSaved;
  let changed = false;
  try {
    const result = await runProgressTask('正在写回并核验歌单', options => commitPlaylistChange({ pid, originalSongIds: currentIds,
      targetIds: expanded.songIds, playlistName: playlist.name, operation: 'script', ...options }));
    backupSaved = Boolean(result.record);
    changed = result.changed;
  } catch (error) {
    await showOperationError('歌单编排未完成（可从操作历史处理）', error);
    return;
  }

  const scriptSaved = await savePlaylistScript(pid, {
    scriptText,
    appliedSongIds: expanded.songIds,
    appliedScriptText: scriptText
  }, { expectedUpdatedAt: draftRevision, preserveNewerDraft: true, onSaved: savedRevision });
  await Swal.fire({
    icon: 'success',
    title: changed ? '歌单编排完成' : '歌单没有变化',
    text: `${playlist.name}\n共 ${expanded.songIds.length} 首歌曲\n${backupSaved ? '可从工具菜单恢复写回前顺序\n' : ''}${scriptSaved ? '脚本已保存到当前歌单\n' : ''}刷新页面查看新顺序`,
    customClass: swalClasses
  });
}
