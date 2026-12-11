import { fetchAccount } from '../ncm/api.js';
import { collectHistoryExchange, validateHistoryExchange, assertHistoryMerge, assertExchangeAccount } from '../data/exchange.js';
import { listOperationHistory, persistOperationRecord } from '../settings/operation-history.js';
import { withPlaylistLocks } from '../services/locks.js';
import { loadTitleSortConfig, saveTitleSortConfig } from '../settings/title-sort.js';
import { loadDateSortSettings, saveDateSortSettings } from '../settings/date-sort.js';
import { loadArtistSortSettings, saveArtistSortSettings } from '../settings/artist-sort.js';
import { loadHeatSortConfig, saveHeatSortConfig } from '../settings/heat-sort.js';
import { downloadText } from '../utils/text.js';
import { swalClasses } from '../ui/styles.js';

export async function exchangeFiles(pid) {
  const account = await fetchAccount();
  const accountId = String(account.account?.id || account.profile?.userId || '');
  if (!/^[1-9]\d*$/.test(accountId)) throw new Error('请先登录后交换文件');
  const choice = await Swal.fire({ title: '与 CLI 交换文件',
    input: 'select', inputOptions: { settings: '导出排序设置', history: '导出操作历史（含跨歌单配对记录）', import: '导入设置或历史 JSON' },
    inputValue: 'settings', showCancelButton: true, confirmButtonText: '继续', customClass: swalClasses });
  if (!choice.isConfirmed) return;
  if (choice.value === 'settings') {
    const [title,date,artist,heat] = await Promise.all([loadTitleSortConfig(),loadDateSortSettings(),loadArtistSortSettings(),loadHeatSortConfig()]);
    downloadText('ncm-playlist-settings.json', JSON.stringify({ format:'ncm-playlist-settings',version:1,accountId,settings:{title,date,artist,heat} },null,2),'application/json');
    return;
  }
  if (choice.value === 'history') {
    const value = await collectHistoryExchange(String(pid),accountId,listOperationHistory);
    validateHistoryExchange(value,accountId);
    downloadText('ncm-playlist-history.json',JSON.stringify(value,null,2),'application/json');
    return;
  }
  const selection = await Swal.fire({ title:'选择交换文件', input:'file', inputAttributes:{accept:'.json,application/json'},
    showCancelButton:true, confirmButtonText:'检查文件', customClass:swalClasses });
  if (!selection.isConfirmed || !selection.value) return;
  const file = selection.value;
  if (file.size > 50 * 1024 * 1024) throw new Error('交换文件超过 50 MB，请拆分后导入');
  const value = JSON.parse(await file.text());
  assertExchangeAccount(value,accountId);
  if (value.format === 'ncm-playlist-settings') {
    if (!value.settings || typeof value.settings !== 'object') throw new Error('排序设置格式无效');
    const confirmed = await Swal.fire({ title:'导入排序设置', text:'将更新当前浏览器中的排序偏好，不修改远端歌单。',
      showCancelButton:true,confirmButtonText:'导入',customClass:swalClasses });
    if (!confirmed.isConfirmed) return;
    const results = await Promise.all([saveTitleSortConfig(value.settings.title),saveDateSortSettings(value.settings.date),
      saveArtistSortSettings(value.settings.artist),saveHeatSortConfig(value.settings.heat)]);
    if (results.some(result => !result)) throw new Error('部分排序设置未保存，请检查后重新导入');
  } else {
    const pids = validateHistoryExchange(value,accountId);
    if (!pids.includes(String(pid))) throw new Error('文件不包含当前歌单');
    const confirmed = await Swal.fire({ title:'导入操作历史',text:'将合并 ' + pids.length + ' 份歌单的本地历史，不修改远端歌单。未完成记录会阻止后续新任务。',
      showCancelButton:true,confirmButtonText:'合并历史',customClass:swalClasses });
    if (!confirmed.isConfirmed) return;
    await withPlaylistLocks(pids,async()=>{
      for (const next of pids) assertHistoryMerge(await listOperationHistory(next),value.histories[next]);
      for (const next of pids) for (const record of value.histories[next]) await persistOperationRecord(record);
    });
  }
  await Swal.fire({icon:'success',title:'导入完成',text:'远端歌单没有改变。',customClass:swalClasses});
}
