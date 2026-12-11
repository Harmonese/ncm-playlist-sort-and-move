import * as pinyinPro from 'pinyin-pro';
import { PlaylistEditorModel } from '../editor/model.js';
import { buildSongScript } from '../data/playlist-script-protocol.js';
import { resolveCommand, resolveSortConfig } from '../data/playlist-plan.js';
import { fetchAlbumDetail } from '../ncm/api.js';
import { fetchSongItems } from '../data/song-details.js';
import { ensurePublishTimes } from '../data/publish-time.js';
import { ensureHeatMetric } from '../data/heat.js';
import { normalizeTitleSortConfig } from '../sort/title.js';
import { normalizeDateSortSettings } from '../settings/date-sort.js';
import { normalizeArtistSortConfig } from '../sort/artist.js';
import { normalizeHeatSortConfig } from '../sort/heat.js';
globalThis.pinyinPro = pinyinPro;

export function normalizeSettings(value = {}) {
  return {
    title: normalizeTitleSortConfig(value.title),
    date: normalizeDateSortSettings(value.date),
    artist: normalizeArtistSortConfig(value.artist),
    heat: normalizeHeatSortConfig(value.heat)
  };
}
export function seededRandom(seed) {
  if (seed == null) return Math.random;
  let x = 2166136261;
  for (const c of String(seed)) x = Math.imul(x ^ c.charCodeAt(0), 16777619);
  return () => { x += 0x6D2B79F5; let t = Math.imul(x ^ x >>> 15, 1 | x); t ^= t + Math.imul(t ^ t >>> 7, 61 | t); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
export function createEditor(ids, { settings, seed, signal, progress = () => {} } = {}) {
  settings = normalizeSettings(settings);
  const cache = new Map();
  const albums = new Map();
  const options = () => ({ signal, onProgress: progress });
  const songs = async requested => {
    const missing = [...new Set(requested.map(String))].filter(id => !cache.has(id));
    if (missing.length) for (const item of await fetchSongItems(missing, options())) cache.set(String(item.id), item);
    return requested.map((id, i) => ({ ...cache.get(String(id)), originalIndex: i }));
  };
  const album = async id => {
    if (!albums.has(String(id))) albums.set(String(id), await fetchAlbumDetail(id, options()));
    return albums.get(String(id));
  };
  const randomFn = seededRandom(seed);
  const model = new PlaylistEditorModel(buildSongScript(ids), {
    resolveSongItems: songs,
    resolveCommand: async (command, plan) => {
      if (command.type !== 'sort') return resolveCommand(command, { fetchAlbum: album });
      const config = resolveSortConfig(command, settings);
      if (command.key === 'random') return resolveCommand(command, { sortConfig: { ...config, randomFn } });
      const items = await songs(plan.songIds);
      let quality = '';
      if (command.key === 'date' || (command.key === 'artist' && config.artist.sortSameArtistByDate)) {
        const summary = await ensurePublishTimes(items, options());
        quality = summary.missing ? summary.missing + ' 首歌曲缺少发行日期' : '';
      }
      if (command.key === 'heat') {
        const summary = await ensureHeatMetric(items, config.heat.metric, options());
        quality = summary.missing ? summary.missing + ' 首歌曲缺少热度指标' : '';
      }
      return { ...await resolveCommand(command, { sortConfig: config, sortItems: items, fetchAlbum: album }), quality };
    }
  });
  const cancel = () => model.cancel();
  signal?.addEventListener('abort', cancel);
  return { model, refresh: () => { cache.clear(); albums.clear(); },
    close: () => signal?.removeEventListener('abort', cancel) };
}
export function serializeEditor(model) {
  return { snapshot: model.snapshot(), initialIds: model.initialIds,
    undoStack: model.undoStack, redoStack: model.redoStack, duplicatePolicy: model.duplicatePolicy };
}
export function restoreEditor(model, value) {
  model.restore(value.snapshot);
  model.initialIds = value.initialIds;
  model.undoStack = value.undoStack || [];
  model.redoStack = value.redoStack || [];
  model.duplicatePolicy = value.duplicatePolicy || 'reject';
}
