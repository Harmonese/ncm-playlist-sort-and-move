export function createDragHandle() {
  return `
    <span
      class="ncm-sort-drag-handle"
      role="button"
      tabindex="0"
      title="拖动调整顺序"
      aria-label="拖动调整顺序"
    >⋮⋮</span>
  `;
}

function refreshPriorityIndexes(list) {
  [...list.querySelectorAll('.ncm-sort-priority-item')].forEach((item, index) => {
    item.querySelector('.ncm-sort-priority-index').textContent = index + 1 + Number(list.dataset.indexOffset || 0);
  });
}

function movePriorityItem(list, item, direction) {
  const sibling = direction === 'up'
    ? item.previousElementSibling
    : item.nextElementSibling;

  if (!sibling) return;

  if (direction === 'up') {
    list.insertBefore(item, sibling);
  } else {
    list.insertBefore(sibling, item);
  }
  refreshPriorityIndexes(list);
  item.querySelector('.ncm-sort-drag-handle').focus();
}

export function bindSortableList(list, onChange = () => {}) {
  const dragThreshold = 5;
  let pendingDrag = null;
  let draggedItem = null;
  let dropPlaceholder = null;
  let dragFrame = 0;
  let latestDragPosition = null;
  let originalNextSibling = null;

  const cancelDragFrame = () => {
    if (!dragFrame) return;
    cancelAnimationFrame(dragFrame);
    dragFrame = 0;
  };

  const scheduleDragFrame = () => {
    if (!dragFrame) {
      dragFrame = requestAnimationFrame(updateDropPlaceholder);
    }
  };

  const updateDropPlaceholder = () => {
    dragFrame = 0;
    if (!draggedItem || !dropPlaceholder || !latestDragPosition) return;

    const { clientX, clientY } = latestDragPosition;
    const scrollContainer = list.closest('.ncm-sort-scroll-container');
    let didScroll = false;
    if (scrollContainer) {
      const rect = scrollContainer.getBoundingClientRect();
      const edgeSize = 44;
      const previousScrollTop = scrollContainer.scrollTop;
      if (clientY < rect.top + edgeSize) {
        scrollContainer.scrollTop -= 14;
      } else if (clientY > rect.bottom - edgeSize) {
        scrollContainer.scrollTop += 14;
      }
      didScroll = scrollContainer.scrollTop !== previousScrollTop;
    }

    const target = document.elementFromPoint(clientX, clientY)
      ?.closest('.ncm-sort-priority-item');
    if (target?.parentElement === list) {
      const rect = target.getBoundingClientRect();
      const insertBefore = clientY < rect.top + rect.height / 2;
      if (insertBefore) {
        if (dropPlaceholder.nextElementSibling !== target) {
          list.insertBefore(dropPlaceholder, target);
        }
      } else if (target.nextElementSibling !== dropPlaceholder) {
        list.insertBefore(dropPlaceholder, target.nextSibling);
      }
    } else {
      const listRect = list.getBoundingClientRect();
      if (clientY <= listRect.top) {
        list.prepend(dropPlaceholder);
      } else if (clientY >= listRect.bottom) {
        list.append(dropPlaceholder);
      }
    }

    if (didScroll) {
      scheduleDragFrame();
    }
  };

  const startDrag = (item) => {
    draggedItem = item;
    originalNextSibling = item.nextElementSibling;
    dropPlaceholder = document.createElement('li');
    dropPlaceholder.className = 'ncm-sort-drag-placeholder';
    dropPlaceholder.setAttribute('aria-hidden', 'true');
    dropPlaceholder.style.height = `${item.getBoundingClientRect().height}px`;
    list.insertBefore(dropPlaceholder, item);
    item.classList.add('is-dragging', 'is-drag-source-hidden');
    document.body.classList.add('ncm-sort-is-pointer-dragging');
  };

  const removePointerListeners = () => {
    window.removeEventListener('pointermove', handlePointerMove, true);
    window.removeEventListener('pointerup', handlePointerUp, true);
    window.removeEventListener('pointercancel', handlePointerCancel, true);
    window.removeEventListener('blur', handlePointerCancel);
    window.removeEventListener('keydown', handleDragKeydown, true);
  };

  const finishDrag = (commit) => {
    if (commit && dragFrame) {
      cancelDragFrame();
      updateDropPlaceholder();
    }
    cancelDragFrame();
    latestDragPosition = null;

    if (draggedItem && dropPlaceholder?.parentElement === list) {
      if (commit) {
        list.insertBefore(draggedItem, dropPlaceholder);
      } else if (originalNextSibling?.parentElement === list) {
        list.insertBefore(draggedItem, originalNextSibling);
      } else {
        list.append(draggedItem);
      }
      dropPlaceholder.remove();
      draggedItem.classList.remove('is-dragging', 'is-drag-source-hidden');
      refreshPriorityIndexes(list);
    }

    document.body.classList.remove('ncm-sort-is-pointer-dragging');
    pendingDrag = null;
    draggedItem = null;
    dropPlaceholder = null;
    originalNextSibling = null;
    removePointerListeners();
    if (commit) onChange();
  };

  function handlePointerMove(event) {
    if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return;

    if (!draggedItem) {
      const distance = Math.hypot(
        event.clientX - pendingDrag.startX,
        event.clientY - pendingDrag.startY
      );
      if (distance < dragThreshold) return;
      startDrag(pendingDrag.item);
    }

    event.preventDefault();
    latestDragPosition = {
      clientX: event.clientX,
      clientY: event.clientY
    };
    scheduleDragFrame();
  }

  function handlePointerUp(event) {
    if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return;
    finishDrag(Boolean(draggedItem));
  }

  function handlePointerCancel(event) {
    if (event?.pointerId != null && pendingDrag && event.pointerId !== pendingDrag.pointerId) return;
    finishDrag(false);
  }

  function handleDragKeydown(event) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    finishDrag(false);
  }

  const onPointerDown = (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    if (list.closest('fieldset')?.disabled) return;

    const item = event.target.closest('.ncm-sort-priority-item');
    if (!item || item.parentElement !== list) return;
    if (event.pointerType !== 'mouse' && !event.target.closest('.ncm-sort-drag-handle')) return;

    event.preventDefault();
    event.target.closest('.ncm-sort-drag-handle')?.focus({ preventScroll: true });
    pendingDrag = {
      item,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY
    };
    window.addEventListener('pointermove', handlePointerMove, { capture: true, passive: false });
    window.addEventListener('pointerup', handlePointerUp, true);
    window.addEventListener('pointercancel', handlePointerCancel, true);
    window.addEventListener('blur', handlePointerCancel);
    window.addEventListener('keydown', handleDragKeydown, true);
  };

  const onKeydown = (event) => {
    const handle = event.target.closest('.ncm-sort-drag-handle');
    if (!handle) return;
    if (list.closest('fieldset')?.disabled) return;

    const item = handle.closest('.ncm-sort-priority-item');
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      movePriorityItem(list, item, 'up'); onChange();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      movePriorityItem(list, item, 'down'); onChange();
    }
  };
  list.addEventListener('pointerdown', onPointerDown);
  list.addEventListener('keydown', onKeydown);
  return () => {
    finishDrag(false);
    list.removeEventListener('pointerdown', onPointerDown);
    list.removeEventListener('keydown', onKeydown);
  };
}
