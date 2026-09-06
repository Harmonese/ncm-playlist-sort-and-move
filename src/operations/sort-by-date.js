import { loadPlaylist, applyOrder, saveSettings, metricWarning } from './common.js';
import { runProgressTask } from '../ui/progress.js';
import { ensurePublishTimes } from '../data/publish-time.js';
import { cmpByDate } from '../sort/date.js';
import { stableSort } from '../sort/order.js';
import { loadTitleSortConfig } from '../settings/title-sort.js';
import { saveDateSortSettings } from '../settings/date-sort.js';
import { showDateSortDialog } from '../ui/dialogs.js';

export async function sortByPublishDate(pid) {
  const config = await showDateSortDialog();
  if (!config.isConfirmed) return;
  await saveSettings(saveDateSortSettings, config.value);
  return performDateSort(pid, config.value.descending, config.value);
}
export async function performDateSort(pid, descending, config) {
  const snapshot = await loadPlaylist(pid);
  const quality = await runProgressTask('补全发行日期', options => ensurePublishTimes(snapshot.items, options));
  const ordered = stableSort(snapshot.items, cmpByDate(descending, config, await loadTitleSortConfig()));
  return applyOrder(pid, snapshot, ordered.map(item => item.id), { warning: metricWarning(quality, '发行日期', config.missingDatePosition) });
}
