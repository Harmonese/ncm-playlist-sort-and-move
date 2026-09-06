import { PlaylistEditorModel } from '../editor/model.js';
import { swalClasses } from './styles.js';
import { getCommandManualHtml, bindCommandManual } from './command-help.js';
import { getPlaylistScriptDiff } from '../data/playlist-plan.js';
import { escapeHtml, downloadText } from '../utils/text.js';
import { parseIntegerInput } from '../utils/input.js';

export function showPlaylistEditor(scriptText, {
  playlistName = '当前歌单', currentItems = [], currentCount = currentItems.length,
  resolveCommand, resolveSongItems, onSave, onDiscard, onRefresh, onReload, onReloadAccepted, warning = '',
  missingDatePosition = 'last', onMissingDateChange
} = {}) {
  const model = new PlaylistEditorModel(scriptText, { resolveCommand, resolveSongItems, onSave });
  let render = () => {};
  let initialized = false;
  let refreshing = false;
  let actionPending = false;
  let actionController = null;
  let error = '';
  let page = 0;
  let filter = '';
  const pageSize = 100;
  return Swal.fire({
    title: '歌单编辑器',
    html: `<div class="ncm-sort-script-editor">
      ${getCommandManualHtml()}
      <p id="playlist-current-summary">${escapeHtml(playlistName)} · 当前歌单 ${currentCount} 首</p>
      ${warning ? `<p class="ncm-sort-script-warning">${escapeHtml(warning)}</p>` : ''}
      <div class="ncm-editor-toolbar">
        <button id="playlist-undo" type="button">撤销</button><button id="playlist-redo" type="button">重做</button>
        <button id="playlist-refresh" type="button">刷新歌曲数据</button>
        <button id="playlist-reload" type="button">载入当前歌单</button>
        <button id="playlist-cancel-command" type="button" disabled>取消当前命令</button><span id="playlist-draft-status" role="status"></span>
      </div>
      <div class="ncm-editor-toolbar">
        <input id="playlist-search" type="search" placeholder="搜索歌名、歌手、专辑或 ID" aria-label="搜索歌曲">
        <input id="playlist-jump" type="number" min="1" placeholder="歌曲序号" aria-label="跳转序号">
        <button id="playlist-jump-button" type="button">跳转</button>
      </div>
      <div id="playlist-script-live-summary" class="ncm-sort-script-live-summary" role="status"></div>
      <div id="playlist-data-quality" role="status"></div>
      <div id="playlist-editor-error" role="alert" class="ncm-sort-script-warning"></div>
      <p class="ncm-sort-help">点击歌曲设置插入位置；勾选可多选。排序所选只调整选中歌曲占据的位置。</p>
      <div class="ncm-editor-toolbar">
        <button id="playlist-select-page" type="button">选择本页</button><button id="playlist-clear-selection" type="button">取消选择</button>
        <button id="playlist-remove-selected" type="button">删除所选</button>
        <input id="playlist-move-target" type="number" min="0" placeholder="移到序号之后，0 为最前" aria-label="移动目标">
        <button id="playlist-move-selected" type="button">移动所选</button>
        <select id="playlist-sort-type" aria-label="排序方式"><option value="title">标题</option><option value="date">日期</option><option value="artist">歌手</option><option value="heat popularity">热度</option><option value="random">随机</option></select>
        <button id="playlist-sort-selected" type="button">排序全部</button>
      </div>
      <div class="ncm-editor-toolbar ncm-editor-sort-options">
        <label for="playlist-missing-position">缺失发行日期</label>
        <select id="playlist-missing-position"><option value="last" ${missingDatePosition !== 'first' ? 'selected' : ''}>放在最后</option><option value="first" ${missingDatePosition === 'first' ? 'selected' : ''}>放在最前</option></select>
        <small>日期排序与歌手内日期排序共用；修改后需重新排序。</small>
      </div>
      <div id="playlist-script-live-preview" class="ncm-sort-script-live-preview" role="listbox" aria-multiselectable="true"></div>
      <div class="ncm-editor-toolbar"><button id="playlist-prev" type="button">上一页</button><span id="playlist-page-status"></span><button id="playlist-next" type="button">下一页</button></div>
      <label>重复歌曲处理 <select id="playlist-duplicate-policy"><option value="reject">报错并保留原结果</option><option value="skip">跳过已存在歌曲</option></select></label>
      <div class="ncm-sort-script-command-line">
        <div class="ncm-sort-script-command-heading"><span>命令行</span>
          <div class="ncm-sort-script-command-actions">
            <button id="playlist-script-upload" type="button">上传 .nplc</button>
            <button id="playlist-script-download" type="button">下载完整结果</button>
            <button id="playlist-replay-download" type="button">下载可重放命令</button>
          </div>
        </div>
        <div class="ncm-sort-script-command-input-row">
          <input id="playlist-script-command-input" type="text" disabled aria-label="歌单命令" class="ncm-sort-script-command-input" placeholder="例如：song 123 或 sort title" autocomplete="off">
          <button id="playlist-script-command-append" type="button" aria-label="执行命令">↵</button>
        </div>
        <input id="playlist-script-file-input" type="file" accept=".nplc,text/plain" hidden>
      </div>
    </div>`,
    showConfirmButton: true, showCancelButton: true, showDenyButton: true,
    denyButtonText: '关闭但不保存',
    confirmButtonText: '查看写回差异', cancelButtonText: '保存草稿并关闭', focusConfirm: false,
    customClass: { ...swalClasses, denyButton: 'ncm-sort-cancel', popup: 'ncm-sort-popup ncm-sort-script-popup' },
    allowOutsideClick: () => !model.busy && !refreshing && !actionPending && initialized,
    allowEscapeKey: () => !model.busy && !refreshing && !actionPending && initialized,
    didOpen: () => {
      bindCommandManual();
      const get = id => document.getElementById(id);
      const preview = get('playlist-script-live-preview');
      const input = get('playlist-script-command-input');
      const actionIds = ['playlist-undo', 'playlist-redo', 'playlist-refresh', 'playlist-reload', 'playlist-remove-selected',
        'playlist-move-selected', 'playlist-sort-selected', 'playlist-script-command-append', 'playlist-script-upload',
        'playlist-script-download', 'playlist-replay-download', 'playlist-select-page', 'playlist-clear-selection', 'playlist-jump-button'];
      const filtered = () => {
        const map = new Map(model.items.map(item => [String(item.id), item]));
        return model.ids.map((id, index) => ({ ...map.get(id), id, index }))
          .filter(item => !filter || [item.title, item.artist, item.album, item.id].some(text => String(text || '').toLocaleLowerCase().includes(filter)));
      };
      render = () => {
        if (model.closed) return;
        const busy = model.busy || refreshing || actionPending || !initialized;
        get('playlist-current-summary').textContent = `${playlistName} · 当前歌单 ${currentCount} 首`;
        const diff = getPlaylistScriptDiff(currentItems.map(item => item.id), model.ids);
        const rows = filtered();
        page = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
        const visible = rows.slice(page * pageSize, (page + 1) * pageSize);
        preview.innerHTML = !rows.length ? `<p class="ncm-empty-state">${filter ? '没有匹配的歌曲，请更换关键词。' : '当前结果为空。可输入 song 歌曲ID，或上传 .nplc 文件添加歌曲。'}</p>` : `<ol class="ncm-editor-song-list">${visible.map(item => {
          const selected = model.selectedIds.has(item.id);
          return `<li data-source-line="${item.index + 1}" data-song-id="${item.id}" class="ncm-sort-script-preview-group ${selected ? 'is-selected' : ''}" tabindex="0" role="option" aria-selected="${selected}" aria-label="选择歌曲 ${item.index + 1}">
            <div class="ncm-sort-script-preview-row"><input type="checkbox" data-select="${item.id}" aria-label="选择第 ${item.index + 1} 首" ${selected ? 'checked' : ''}>
            <strong class="ncm-editor-index">${item.index + 1}</strong><span class="ncm-sort-script-preview-details"><span>${escapeHtml(item.title || `歌曲 ${item.id}`)}</span><small>${escapeHtml([item.artist, item.album].filter(Boolean).join(' · '))}</small></span><code>${item.id}</code></div></li>`;
        }).join('')}</ol>`;
        get('playlist-script-live-summary').textContent = `目标 ${model.ids.length} 首 · 新增 ${diff.addedIds.length} · 移除 ${diff.removedIds.length} · 已选 ${model.selectedIds.size} · 插入位置：${model.anchorId && model.ids.includes(model.anchorId) ? `第 ${model.ids.indexOf(model.anchorId) + 1} 首之后` : '末尾'}`;
        get('playlist-editor-error').textContent = error || model.error || '';
        get('playlist-data-quality').textContent = model.quality;
        get('playlist-cancel-command').disabled = !model.controller && !actionController;
        get('playlist-duplicate-policy').disabled = busy;
        get('playlist-missing-position').disabled = busy || !onMissingDateChange;
        get('playlist-page-status').textContent = `${page + 1} / ${Math.max(1, Math.ceil(rows.length / pageSize))} 页 · 匹配 ${rows.length} 首`;
        get('playlist-prev').disabled = page === 0;
        get('playlist-next').disabled = (page + 1) * pageSize >= rows.length;
        for (const id of actionIds) get(id).disabled = busy;
        input.disabled = busy;
        get('playlist-undo').disabled = busy || !model.undoStack.length;
        get('playlist-redo').disabled = busy || !model.redoStack.length;
        get('playlist-remove-selected').disabled = busy || !model.selectedIds.size;
        get('playlist-move-selected').disabled = busy || !model.selectedIds.size;
        get('playlist-clear-selection').disabled = busy || (!model.selectedIds.size && !model.anchorId);
        get('playlist-select-page').disabled = busy || !visible.length;
        get('playlist-sort-selected').disabled = busy || !model.ids.length;
        get('playlist-sort-selected').textContent = model.selectedIds.size ? `排序所选（${model.selectedIds.size} 首）` : `排序全部（${model.ids.length} 首）`;
        get('playlist-refresh').disabled = busy || !onRefresh;
        get('playlist-reload').disabled = busy || !onReload;
        const confirm = Swal.getConfirmButton?.() || document.getElementById('test-confirm');
        const cancel = Swal.getCancelButton?.() || document.getElementById('test-cancel');
        if (confirm) confirm.disabled = busy || Boolean(error || model.error);
        if (cancel) { cancel.disabled = busy; cancel.textContent = error || model.error ? '关闭（保留已保存草稿）' : '保存草稿并关闭'; }
        const discard = Swal.getDenyButton?.();
        if (discard) discard.disabled = busy;
        get('playlist-draft-status').textContent = busy ? '正在处理…' : (error || model.error) ? '请处理错误' : '草稿已保存';
      };
      model.onProgress = progress => {
        const node = get('playlist-draft-status');
        if (node) node.textContent = `正在处理 ${progress.completed ?? ''}/${progress.total ?? ''}`;
      };
      get('playlist-cancel-command').addEventListener('click', () => { model.cancel(); actionController?.abort(); });
      get('playlist-duplicate-policy').addEventListener('change', event => { model.duplicatePolicy = event.target.value; });
      const run = async action => {
        if (model.busy || refreshing || actionPending || !initialized) return;
        error = ''; actionPending = true; actionController = new AbortController();
        try {
          const pending = action(); render(); await pending;
        } catch (caught) { error = caught.message || String(caught); }
        finally { actionPending = false; actionController = null; render(); if (!model.closed) input.focus(); }
      };
      const bind = (id, action) => get(id).addEventListener('click', () => run(action));
      bind('playlist-script-command-append', async () => { await model.execute(input.value); input.value = ''; });
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault(); run(async () => { await model.execute(input.value); input.value = ''; });
        }
      });
      get('playlist-missing-position').addEventListener('change', () => run(async () => {
        const selected = get('playlist-missing-position').value;
        try { await onMissingDateChange(selected); missingDatePosition = selected; model.quality = ''; }
        catch (caught) { get('playlist-missing-position').value = missingDatePosition; throw caught; }
      }));
      bind('playlist-undo', () => model.undo());
      bind('playlist-redo', () => model.redo());
      bind('playlist-remove-selected', () => model.removeSelected());
      bind('playlist-move-selected', () => model.moveSelected(parseIntegerInput(get('playlist-move-target').value)));
      bind('playlist-sort-selected', () => model.sortSelected(`sort ${get('playlist-sort-type').value}`));
      bind('playlist-refresh', async () => {
        refreshing = true;
        try { await onRefresh(); await model.validate({ signal: actionController.signal }); } finally { refreshing = false; }
      });
      bind('playlist-reload', async () => {
        refreshing = true;
        try {
          const snapshot = await onReload({ signal: actionController.signal, onProgress: model.onProgress });
          const ids = Array.isArray(snapshot) ? snapshot : snapshot.originalSongIds;
          if (actionController.signal.aborted) throw new Error('任务已取消');
          await model.importFile(`# ncm-playlist-command: 2\nclear\n${ids.map(id => `song ${id}`).join('\n')}`);
          if (!Array.isArray(snapshot)) {
            currentItems = snapshot.items; currentCount = ids.length; playlistName = snapshot.playlist.name;
          }
          await onReloadAccepted?.(snapshot);
        } finally { refreshing = false; }
      });
      get('playlist-search').addEventListener('input', event => { filter = event.target.value.toLocaleLowerCase().trim(); page = 0; render(); });
      get('playlist-jump-button').addEventListener('click', () => {
        try {
          const index = parseIntegerInput(get('playlist-jump').value, { minimum: 1 }) - 1;
          if (index >= model.ids.length) throw new Error('歌曲序号超出范围');
          filter = ''; get('playlist-search').value = ''; page = Math.floor(index / pageSize);
          model.select(model.ids[index]); error = ''; render();
          preview.querySelector(`[data-source-line="${index + 1}"]`)?.scrollIntoView({ block: 'nearest' });
        } catch (caught) { error = caught.message; render(); }
      });
      get('playlist-prev').addEventListener('click', () => { page--; render(); preview.scrollTop = 0; });
      get('playlist-next').addEventListener('click', () => { page++; render(); preview.scrollTop = 0; });
      get('playlist-select-page').addEventListener('click', () => {
        for (const item of filtered().slice(page * pageSize, (page + 1) * pageSize)) model.selectedIds.add(item.id);
        render();
      });
      get('playlist-clear-selection').addEventListener('click', () => { model.selectedIds.clear(); model.anchorId = null; render(); });
      preview.addEventListener('click', event => {
        const row = event.target.closest('[data-song-id]');
        if (!row || model.busy || actionPending || refreshing) return;
        model.select(row.dataset.songId, { toggle: Boolean(event.target.dataset.select) || event.metaKey || event.ctrlKey, range: event.shiftKey });
        render();
      });
      preview.addEventListener('keydown', event => {
        if (!['Enter', ' '].includes(event.key)) return;
        const row = event.target.closest('[data-song-id]');
        if (!row || model.busy || actionPending || refreshing || event.target.matches('input')) return;
        event.preventDefault(); model.select(row.dataset.songId, { toggle: event.metaKey || event.ctrlKey, range: event.shiftKey }); render();
        preview.querySelector(`[data-song-id="${row.dataset.songId}"]`)?.focus();
      });
      get('playlist-script-upload').addEventListener('click', () => get('playlist-script-file-input').click());
      get('playlist-script-file-input').addEventListener('change', event => {
        const file = event.target.files?.[0]; event.target.value = '';
        if (file) run(async () => {
          if (file.size > 10 * 1024 * 1024) throw new Error('命令文件超过 10 MB');
          const text = await file.text();
          if (actionController.signal.aborted) throw new Error('任务已取消');
          await model.importFile(text);
        });
      });
      get('playlist-script-download').addEventListener('click', () => downloadText(`${playlistName}.nplc`, model.exportSnapshot()));
      get('playlist-replay-download').addEventListener('click', () => downloadText(`${playlistName}-命令.nplc`, model.exportReplay()));
      render();
      model.validate().then(() => { if (!model.closed) return model.onSave(model.scriptText); }).catch(caught => { error = caught.message; })
        .finally(() => { initialized = true; render(); });
    },
    preDeny: async () => {
      if (!initialized || model.busy || refreshing || actionPending) return false;
      refreshing = true; render();
      try { await onDiscard?.(); return true; }
      catch (caught) { error = caught.message; Swal.showValidationMessage(error); return false; }
      finally { refreshing = false; render(); }
    },
    preConfirm: async () => {
      if (!initialized || model.busy || refreshing || actionPending) { Swal.showValidationMessage('请等待当前任务完成'); return false; }
      if (error || model.error) { Swal.showValidationMessage(error || model.error); return false; }
      refreshing = true; render();
      try { await model.validate(); await model.onSave(model.scriptText); return { scriptText: model.scriptText }; }
      catch (caught) { error = caught.message; Swal.showValidationMessage(error); return false; }
      finally { refreshing = false; render(); }
    },
    willClose: () => { model.closed = true; model.cancel(); actionController?.abort(); }
  });
}
