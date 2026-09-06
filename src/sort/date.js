import { createTitleComparator, createTextComparator } from './title.js';

const collator = new Intl.Collator(undefined, {
  numeric: false,
  sensitivity: 'base',
  usage: 'sort'
});

export const DEFAULT_DATE_SORT_CONFIG = Object.freeze({
  missingDatePosition: 'last',
  sortAlbumsByName: false,
  sortAlbumTracks: false
});

export function normalizeDateSortConfig(config = DEFAULT_DATE_SORT_CONFIG) {
  const source = config && typeof config === 'object' ? config : DEFAULT_DATE_SORT_CONFIG;
  const sortAlbumsByName = Boolean(source.sortAlbumsByName);

  return {
    missingDatePosition: source.missingDatePosition === 'first' ? 'first' : 'last',
    sortAlbumsByName,
    sortAlbumTracks: sortAlbumsByName && Boolean(source.sortAlbumTracks)
  };
}

function compareAlbumTrackOrder(a, b) {
  const discA = a.albumDiscNo || 0;
  const discB = b.albumDiscNo || 0;
  if (discA !== discB) {
    if (!discA) return 1;
    if (!discB) return -1;
    return discA - discB;
  }

  const trackA = a.albumTrackNo || 0;
  const trackB = b.albumTrackNo || 0;
  if (trackA !== trackB) {
    if (!trackA) return 1;
    if (!trackB) return -1;
    return trackA - trackB;
  }

  return 0;
}

function albumKey(item) {
  return item.albumId ? `id:${String(item.albumId)}` : `name:${item.album || ''}`;
}

function releaseTime(item) {
  const value = Number(item.publishTime);
  return Number.isFinite(value) && value !== 0 ? value : null;
}

export function cmpByDate(descending, config = DEFAULT_DATE_SORT_CONFIG, textSortConfig) {
  const normalizedConfig = normalizeDateSortConfig(config);
  const compareTitle = createTitleComparator(textSortConfig);
  const compareAlbum = textSortConfig ? createTextComparator(textSortConfig) : collator.compare;

  return (a, b) => {
    // 先按发行时间排序
    const timeA = releaseTime(a);
    const timeB = releaseTime(b);

    if ((timeA === null) !== (timeB === null)) {
      const missingOrder = normalizedConfig.missingDatePosition === 'first' ? -1 : 1;
      return timeA === null ? missingOrder : -missingOrder;
    }

    if (timeA !== timeB) {
      return descending ? (timeB - timeA) : (timeA - timeB);
    }

    if (normalizedConfig.sortAlbumsByName) {
      const albumResult = compareAlbum(a.album || '', b.album || '');
      if (albumResult) return albumResult;

      if (normalizedConfig.sortAlbumTracks) {
        // Establish a total album order before using a within-album track key.
        const keyA = albumKey(a);
        const keyB = albumKey(b);
        if (keyA !== keyB) return keyA < keyB ? -1 : 1;
        const trackResult = compareAlbumTrackOrder(a, b);
        if (trackResult) return trackResult;
      }
    }

    // 发行时间相同则按标题排序
    return compareTitle(a, b);
  };
}
