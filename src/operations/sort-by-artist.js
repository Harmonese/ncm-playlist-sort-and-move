import { loadPlaylist, applyOrder, saveSettings, metricWarning } from './common.js';
import { runProgressTask } from '../ui/progress.js';
import { ensurePublishTimes } from '../data/publish-time.js';
import { sortSongsByArtist } from '../sort/artist.js';
import { detectTextCategoryIds } from '../sort/title.js';
import { saveTitleSortConfig } from '../settings/title-sort.js';
import { loadArtistSortSettings, saveArtistSortSettings } from '../settings/artist-sort.js';
import { saveDateSortSettings } from '../settings/date-sort.js';
import { showArtistSortDialog } from '../ui/dialogs.js';

export async function sortByArtist(pid) {
  const snapshot = await loadPlaylist(pid);
  const result = await showArtistSortDialog(detectTextCategoryIds(snapshot.items.map(item => item.artist)), await loadArtistSortSettings());
  if (!result.isConfirmed) return;
  const config = result.value;
  await saveSettings(saveTitleSortConfig, config.textSortConfig);
  await saveSettings(saveArtistSortSettings, config);
  await saveSettings(saveDateSortSettings, config.dateSortConfig);
  const quality = config.sortSameArtistByDate
    ? await runProgressTask('补全发行日期', options => ensurePublishTimes(snapshot.items, options)) : null;
  const sorted = sortSongsByArtist(snapshot.items, config, config.textSortConfig, config.dateSortConfig);
  return applyOrder(pid, snapshot, sorted.map(item => item.id), { warning: metricWarning(quality, '发行日期', config.dateSortConfig.missingDatePosition) });
}
