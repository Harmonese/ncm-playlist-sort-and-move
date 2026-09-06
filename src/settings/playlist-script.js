import { readStoredValue, writeStoredValue } from './storage.js';

export const PLAYLIST_SCRIPT_SETTINGS_PREFIX = 'ncm-playlist-sort:playlist-script:';

function getKey(pid) {
  return `${PLAYLIST_SCRIPT_SETTINGS_PREFIX}${String(pid)}`;
}

function normalizeIds(ids) {
  return Array.isArray(ids) ? ids.map(id => String(id)) : [];
}

function normalizeSavedScript(pid, value) {
  if (!value || typeof value !== 'object' || typeof value.scriptText !== 'string') return null;

  const scriptText = value.scriptText.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  const appliedScriptText = typeof value.appliedScriptText === 'string'
    ? value.appliedScriptText.replaceAll('\r\n', '\n').replaceAll('\r', '\n')
    : scriptText;

  return {
    pid: String(pid),
    scriptText,
    appliedScriptText,
    appliedSongIds: normalizeIds(value.appliedSongIds),
    updatedAt: Number.isFinite(value.updatedAt) ? value.updatedAt : 0
  };
}

export async function loadPlaylistScript(pid) {
  const raw = await readStoredValue(getKey(pid));
  if (raw == null) return null;
  const value = normalizeSavedScript(pid, raw);
  if (!value) throw new Error('已保存草稿格式损坏，请先检查或导出原始存储');
  return value;
}

export async function exportRawPlaylistScript(pid) {
  // Do not normalize or validate: this export must preserve damaged records.
  let raw;
  if (typeof globalThis.GM_getValue !== 'function' && typeof globalThis.GM?.getValue !== 'function'
    && globalThis.localStorage) {
    raw = globalThis.localStorage.getItem(getKey(pid));
  } else {
    raw = await readStoredValue(getKey(pid));
  }
  return JSON.stringify({ format: 'ncm-playlist-raw-draft', version: 1, pid: String(pid), raw: raw ?? null }, null, 2);
}

const draftQueues = new Map();
async function withDraftLock(pid, task) {
  const key = getKey(pid);
  if (globalThis.navigator?.locks) return navigator.locks.request(key, task);
  const previous = draftQueues.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  draftQueues.set(key, next);
  try { return await next; } finally { if (draftQueues.get(key) === next) draftQueues.delete(key); }
}

export async function savePlaylistScript(pid, {
  scriptText, appliedSongIds, appliedScriptText = scriptText
}, options = {}) {
  return withDraftLock(pid, async () => {
    try {
      const existing = await loadPlaylistScript(pid);
      const conflict = Object.hasOwn(options, 'expectedUpdatedAt')
        && options.expectedUpdatedAt !== (existing?.updatedAt ?? null);
      if (conflict && !options.preserveNewerDraft) {
        const error = new Error('其他编辑窗口已修改草稿。请先导出当前结果，再重新打开检查。');
        error.name = 'DraftConflictError'; throw error;
      }
      const value = normalizeSavedScript(pid, {
        scriptText: conflict ? existing.scriptText : scriptText,
        appliedSongIds, appliedScriptText,
        updatedAt: Math.max(Date.now(), (existing?.updatedAt || 0) + 1)
      });
      if (!value || !await writeStoredValue(getKey(pid), value)) return false;
      const stored = await loadPlaylistScript(pid);
      if (JSON.stringify(stored) !== JSON.stringify(value)) throw new Error('草稿保存校验失败');
      options.onSaved?.(value);
      return true;
    } catch (error) {
      if (error.name === 'DraftConflictError') throw error;
      console.warn('[NCM-SORT] 保存歌单草稿失败', error);
      return false;
    }
  });
}

export async function clearPlaylistScript(pid) {
  try {
    return await Promise.resolve(writeStoredValue(getKey(pid), null));
  } catch (error) {
    console.warn('[NCM-SORT] 清除歌单编排脚本失败', error);
    return false;
  }
}

// Restore a session's baseline only while it still owns the latest draft.
export async function discardPlaylistScriptChanges(pid, baseline, expectedUpdatedAt) {
  return withDraftLock(pid, async () => {
    const existing = await loadPlaylistScript(pid);
    if ((existing?.updatedAt ?? null) !== expectedUpdatedAt) {
      throw new Error('其他编辑窗口已修改草稿，无法撤回本次自动保存。请导出当前结果后关闭，另一窗口的草稿会保留。');
    }
    const value = baseline == null ? null : {
      ...baseline, updatedAt: Math.max(Date.now(), (existing?.updatedAt || 0) + 1)
    };
    if (!await writeStoredValue(getKey(pid), value)
      || JSON.stringify(await loadPlaylistScript(pid)) !== JSON.stringify(value)) {
      throw new Error('撤回自动保存失败，请重试或导出当前结果');
    }
  });
}
