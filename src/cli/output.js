const clean = value => String(value ?? '').replace(/[\x00-\x1f\x7f]/g,' ');
function table(headers, rows) {
  return [headers.join('\t'), ...rows.map(row => row.map(clean).join('\t'))].join('\n');
}
export function formatResult(result) {
  if (result.status === 'authenticated') return '已登录：' + clean(result.account.nickname) + ' (' + result.account.id + ')；凭据：' + result.credentialStore;
  if (result.status === 'logged_out') return result.message;
  if (result.playlists) return table(['ID','歌曲数','本人创建','歌单'],result.playlists.map(p=>[p.id,p.trackCount,p.owned?'是':'否',p.name])) + (result.more ? '\n还有更多歌单；请使用 JSON 检查 more 字段。':'');
  if (result.items) return '匹配 ' + result.total + ' 首\n' + table(['序号','ID','歌曲','歌手','专辑'],result.items.map(p=>[p.position,p.id,p.title,p.artist,p.album]));
  if (result.records) return table(['记录 ID','歌单','状态','操作','原始数','目标数'],result.records.map(r=>[r.id,r.pid,r.status,r.operation,r.beforeIds.length,r.targetIds.length]));
  if (result.status === 'preview' && result.plan?.kind === 'change') {
    const p=result.plan;
    return '预览：' + clean(p.playlistName) + ' (' + p.pid + ')\n原始 ' + p.beforeIds.length + ' 首 → 目标 ' + p.targetIds.length
      + ' 首；新增 ' + p.diff.addedIds.length + '；删除 ' + p.diff.removedIds.length
      + (p.quality ? '\n数据说明：' + clean(p.quality) : '')
      + '\n' + table(['ID','原位置','目标位置','歌曲'],(p.changes || []).map(r=>[r.id,r.from??'-',r.to??'-',r.title]))
      + '\n未写回；加 --apply 才会执行。';
  }
  if (['completed','unchanged'].includes(result.status)) return (result.status==='unchanged'?'无需变化。':'已完成。')
    + (result.record ? '\n记录 ID：' + result.record.id : result.recordId ? '\n记录 ID：'+result.recordId:'')
    + (result.transfer ? '\n跨歌单记录：'+result.transfer.id:'');
  return JSON.stringify(result,null,2);
}
