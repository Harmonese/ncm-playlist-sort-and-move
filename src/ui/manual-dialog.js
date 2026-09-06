import { escapeHtml } from '../utils/text.js';
import { createDragHandle, bindSortableList } from './sortable-list.js';
import { swalClasses } from './styles.js';
import { parseIntegerInput } from '../utils/input.js';
import { moveSongRange } from '../data/playlist-plan.js';

function createManualSongList(items, offset = 0) {
  return items.map((item, index) => `
    <li class="ncm-sort-priority-item ncm-sort-song-item" data-song-id="${escapeHtml(item.id)}">
      <span class="ncm-sort-priority-name ncm-sort-song-name">
        <span class="ncm-sort-priority-index">${offset + index + 1}</span>
        <span class="ncm-sort-song-details">
          <span class="ncm-sort-song-title">${escapeHtml(item.title || '未命名歌曲')}</span>
          <span class="ncm-sort-song-meta">${escapeHtml(item.artist || '未知歌手')}${item.album ? ` · ${escapeHtml(item.album)}` : ''}</span>
        </span>
      </span>
      <span class="ncm-sort-priority-actions">
        ${createDragHandle()}
      </span>
    </li>
  `).join('');
}

export function showManualSortDialog(items) {
  let ids = items.map(item => String(item.id));
  const itemMap = new Map(items.map(item => [String(item.id), item]));
  let page = 0;
  let dispose;
  return Swal.fire({ title: '手动排序',
    html: `<p>拖动或聚焦手柄后按上下键调整顺序；每页显示 100 首。</p>
      <div class="ncm-editor-toolbar"><button id="manual-prev" type="button">上一页</button><span id="manual-page"></span><button id="manual-next" type="button">下一页</button></div>
      <div class="ncm-sort-scroll-container"><ol id="manual-song-list" class="ncm-sort-priority-list ncm-sort-song-list"></ol></div>
      <div class="ncm-editor-toolbar"><input id="manual-source" type="number" min="1" placeholder="歌曲序号" aria-label="移动歌曲序号"><input id="manual-target" type="number" min="0" placeholder="移到序号之后，0 为最前" aria-label="手动移动目标"><button id="manual-move" type="button">跨页移动</button></div>
      <p id="manual-error" role="alert"></p>`,
    showConfirmButton: true, showCancelButton: true, confirmButtonText: '预览排序', cancelButtonText: '取消', focusConfirm: false,
    customClass: { ...swalClasses, popup: 'ncm-sort-popup ncm-sort-manual-popup' },
    didOpen: () => {
      const get = id => document.getElementById(id);
      const list = get('manual-song-list');
      const render = () => {
        page = Math.min(page, Math.max(0, Math.ceil(ids.length / 100) - 1));
        list.dataset.indexOffset = String(page * 100);
        list.innerHTML = createManualSongList(ids.slice(page * 100, (page + 1) * 100).map(id => itemMap.get(id)), page * 100);
        get('manual-page').textContent = `${page + 1}/${Math.max(1, Math.ceil(ids.length / 100))} 页 · ${ids.length} 首`;
        get('manual-prev').disabled = page === 0;
        get('manual-next').disabled = (page + 1) * 100 >= ids.length;
      };
      dispose = bindSortableList(list, () => {
        const visible = [...list.querySelectorAll('[data-song-id]')].map(row => row.dataset.songId);
        ids.splice(page * 100, visible.length, ...visible);
      });
      get('manual-prev').addEventListener('click', () => { page--; render(); });
      get('manual-next').addEventListener('click', () => { page++; render(); });
      get('manual-move').addEventListener('click', () => {
        try {
          const source = parseIntegerInput(get('manual-source').value, { minimum: 1 });
          const target = parseIntegerInput(get('manual-target').value);
          ids = moveSongRange(ids, source, source, target);
          get('manual-error').textContent = ''; render();
        } catch (error) { get('manual-error').textContent = error.message; }
      });
      render();
    },
    preConfirm: () => ({ orderedSongIds: ids }),
    willClose: () => dispose?.()
  });
}
