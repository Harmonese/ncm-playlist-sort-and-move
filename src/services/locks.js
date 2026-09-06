const active = new Set();

export function withPlaylistLocks(pids, task, lock = withPlaylistLock) {
  const ordered = [...new Set(pids.map(String))].sort();
  const acquire = index => index === ordered.length ? task() : lock(ordered[index], () => acquire(index + 1));
  return acquire(0);
}

export async function withPlaylistLock(pid, task) {
  const name = `ncm-playlist-write:${String(pid)}`;
  const run = async () => {
    if (active.has(name)) throw new Error('这个歌单已有任务正在执行，请等待完成');
    active.add(name);
    try { return await task(); } finally { active.delete(name); }
  };
  if (globalThis.navigator?.locks) {
    return navigator.locks.request(name, { ifAvailable: true }, lock => {
      if (!lock) throw new Error('这个歌单已在其他页面执行任务，请等待完成');
      return run();
    });
  }
  // Browsers without cross-tab locking cannot safely perform account writes.
  throw new Error('当前浏览器不支持跨页面任务锁，请使用支持 Web Locks 的浏览器');
}
