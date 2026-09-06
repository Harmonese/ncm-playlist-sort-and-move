import { loadPlaylist, applyOrder, saveSettings } from './common.js';
import { createTitleComparator, detectTextCategoryIds } from '../sort/title.js';
import { stableSort } from '../sort/order.js';
import { saveTitleSortConfig } from '../settings/title-sort.js';
import { showTitleSortDialog } from '../ui/dialogs.js';

export async function sortByTitle(pid) {
  const snapshot = await loadPlaylist(pid);
  const config = await showTitleSortDialog(detectTextCategoryIds(snapshot.items.map(item => item.title)));
  if (!config.isConfirmed) return;
  await saveSettings(saveTitleSortConfig, config.value);
  return applyOrder(pid, snapshot, stableSort(snapshot.items, createTitleComparator(config.value)).map(item => item.id));
}
