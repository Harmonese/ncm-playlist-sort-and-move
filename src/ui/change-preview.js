import { escapeHtml } from '../utils/text.js';
import { swalClasses } from './styles.js';

export function describeChanges(beforeIds, targetIds) {
  const before = new Map(beforeIds.map((id, index) => [String(id), index + 1]));
  const after = new Map(targetIds.map((id, index) => [String(id), index + 1]));
  return [...new Set([...before.keys(), ...after.keys()])].flatMap(id => {
    const from = before.get(id) ?? null, to = after.get(id) ?? null;
    if (from === to) return [];
    return [{ id, from, to, kind: from === null ? '新增' : to === null ? '删除' : '移动' }];
  });
}

export function showChangePreview({ beforeIds, targetIds, items = [], playlistName = '',
  title = '确认歌单变更', warning = '', cancelButtonText = '取消', confirmButtonText = '确认写回' }) {
  const changes = describeChanges(beforeIds, targetIds);
  const names = new Map(items.map(item => [String(item.id), item]));
  let page = 0;
  let filter = '';
  return Swal.fire({ title, html: `<p>${escapeHtml(playlistName)} · ${beforeIds.length} → ${targetIds.length} 首</p>
    ${warning ? `<p class="ncm-sort-script-warning">${escapeHtml(warning)}</p>` : ''}
    <p>新增 ${changes.filter(row => row.kind === '新增').length} · 删除 ${changes.filter(row => row.kind === '删除').length} · 位置变化 ${changes.filter(row => row.kind === '移动').length}</p>
    <input id="ncm-change-filter" type="search" placeholder="筛选歌名、ID 或新增/删除/移动" aria-label="筛选变更">
    <div id="ncm-change-rows" class="ncm-change-rows"></div>
    <div class="ncm-editor-toolbar"><button id="ncm-change-prev" type="button">上一页</button><span id="ncm-change-page"></span><button id="ncm-change-next" type="button">下一页</button></div>`,
    showConfirmButton: true, showCancelButton: true, confirmButtonText, cancelButtonText,
    focusConfirm: false, customClass: { ...swalClasses, popup: 'ncm-sort-popup ncm-sort-script-popup' },
    didOpen: () => {
      const get = id => document.getElementById(id);
      const render = () => {
        const selected = changes.filter(row => {
          const item = names.get(row.id);
          return !filter || [row.id, row.kind, item?.title, item?.artist, item?.album]
            .some(value => String(value || '').toLocaleLowerCase().includes(filter));
        });
        page = Math.min(page, Math.max(0, Math.ceil(selected.length / 100) - 1));
        get('ncm-change-rows').innerHTML = selected.slice(page * 100, (page + 1) * 100).map(row => {
          const item = names.get(row.id);
          return `<div class="ncm-change-row" data-kind="${row.kind}"><strong>${row.kind}</strong> ${row.from ?? '—'} → ${row.to ?? '—'} · ${escapeHtml(item?.title || `歌曲 ${row.id}`)} <small>${escapeHtml(item?.artist || '')} · ID ${row.id}</small></div>`;
        }).join('') || `<p class="ncm-empty-state">${changes.length ? '没有匹配的变更，请更换关键词。' : '歌曲和顺序均无变化。'}</p>`;
        get('ncm-change-page').textContent = `${page + 1}/${Math.max(1, Math.ceil(selected.length / 100))} 页`;
        get('ncm-change-prev').disabled = page === 0;
        get('ncm-change-next').disabled = (page + 1) * 100 >= selected.length;
      };
      get('ncm-change-filter').addEventListener('input', event => { filter = event.target.value.toLocaleLowerCase().trim(); page = 0; render(); });
      get('ncm-change-prev').addEventListener('click', () => { page--; render(); get('ncm-change-rows').scrollTop = 0; });
      get('ncm-change-next').addEventListener('click', () => { page++; render(); get('ncm-change-rows').scrollTop = 0; });
      render();
    }
  });
}
