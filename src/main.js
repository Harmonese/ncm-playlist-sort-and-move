import { q } from './utils/dom.js';
import { getPlaylistIdFromLocation } from './utils/playlist-url.js';
import { showFunctionMenu } from './ui/menu.js';
import { installStyles } from './ui/styles.js';

function injectButton() {
  const pid = getPlaylistIdFromLocation();
  if (!pid) { document.querySelectorAll('.ncm-sort-title-btn').forEach(button => button.remove()); return; }
  const op = q('#content-operation');
  if (!op || op.querySelector('.ncm-sort-title-btn')) return;
  const button = document.createElement('a');
  button.className = 'u-btn2 u-btn2-1 ncm-sort-title-btn';
  button.style.marginLeft = '8px';
  button.innerHTML = '<i>歌单排序工具</i>';
  button.href = '#';
  button.addEventListener('click', event => {
    event.preventDefault();
    const currentPid = getPlaylistIdFromLocation();
    if (currentPid) showFunctionMenu(currentPid);
  });
  op.appendChild(button);
}

installStyles();
let frame = 0;
const schedule = () => {
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; injectButton(); });
};
const observer = new MutationObserver(schedule);
const connect = () => { observer.observe(document.documentElement, { childList: true, subtree: true }); schedule(); };
window.addEventListener('hashchange', schedule);
window.addEventListener('popstate', schedule);
window.addEventListener('pageshow', connect);
window.addEventListener('pagehide', () => { observer.disconnect(); cancelAnimationFrame(frame); frame = 0; });
connect();
