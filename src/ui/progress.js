import { swalClasses } from './styles.js';

export async function runProgressTask(title, task) {
  const controller = new AbortController();
  let active = true;
  const modal = Swal.fire({ title, html: '<p id="ncm-task-progress" role="status">正在处理…</p>',
    showConfirmButton: false, showCancelButton: true, cancelButtonText: '取消任务',
    allowOutsideClick: false, allowEscapeKey: false, customClass: swalClasses,
    didOpen: popup => {
      if (!active || !popup.isConnected) return;
      const cancel = popup.querySelector('.swal2-cancel');
      cancel.addEventListener('click', event => {
        event.preventDefault(); event.stopImmediatePropagation();
        controller.abort();
        cancel.disabled = true;
        cancel.textContent = '正在取消…';
        popup.querySelector('#ncm-task-progress').textContent = '正在等待已发出的请求结束并确认实际状态，请稍候。';
      }, { capture: true });
    }
  });
  modal.then(result => { if (active && !result.isConfirmed) controller.abort(); });
  const onProgress = progress => {
    const node = document.getElementById('ncm-task-progress');
    if (node && !controller.signal.aborted) node.textContent = progress.total != null ? `${progress.completed}/${progress.total}`
      : `${({ add: '加入歌曲', delete: '移除歌曲', order: '调整顺序' })[progress.phase] || '处理'} ${progress.count ?? ''}`;
  };
  try { return await task({ signal: controller.signal, onProgress }); }
  finally { active = false; if (document.getElementById('ncm-task-progress')) Swal.close(); }
}
