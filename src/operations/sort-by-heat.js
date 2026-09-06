import { loadPlaylist, applyOrder, saveSettings, metricWarning } from './common.js';
import { runProgressTask } from '../ui/progress.js';
import { ensureHeatMetric } from '../data/heat.js';
import { sortSongsByHeat, HEAT_SORT_METRICS } from '../sort/heat.js';
import { loadHeatSortConfig, saveHeatSortConfig } from '../settings/heat-sort.js';
import { showHeatSortDialog } from '../ui/dialogs.js';

export async function sortByHeat(pid) {
  const result = await showHeatSortDialog(await loadHeatSortConfig());
  if (!result.isConfirmed) return;
  await saveSettings(saveHeatSortConfig, result.value);
  const snapshot = await loadPlaylist(pid);
  const summary = await runProgressTask('获取热度指标', options => ensureHeatMetric(snapshot.items, result.value.metric, options));
  const label = HEAT_SORT_METRICS.find(item => item.id === result.value.metric).label;
  return applyOrder(pid, snapshot, sortSongsByHeat(snapshot.items, result.value).map(item => item.id), { warning: metricWarning(summary, label) });
}
