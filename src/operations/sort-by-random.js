import { loadPlaylist, applyOrder } from './common.js';
import { shuffleItems } from '../sort/random.js';
export async function sortByRandom(pid) {
  const snapshot = await loadPlaylist(pid);
  return applyOrder(pid, snapshot, shuffleItems(snapshot.items).map(item => item.id), { title: '随机排序完成' });
}
