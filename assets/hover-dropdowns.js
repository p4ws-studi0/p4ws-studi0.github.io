/* Pointer previews are optional. Click, keyboard and touch keep the page's normal controls. */
(() => {
  'use strict';
  const OPEN_DELAY = 140, LEAVE_DELAY = 240;
  const mouse = event => event.pointerType === 'mouse' && !event.buttons &&
    window.matchMedia('(any-hover: hover)').matches;
  const available = field => field.isConnected && !field.matches(':disabled, [readonly]') &&
    !field.closest('[hidden], [inert], dialog:not([open])') && field.getClientRects().length;
  let preview = null, opening;

  // The trigger and menu may be in completely different parts of the DOM.
  // Only a hover preview closes on leave. A click or typing takes ownership.
  function bind(button, menu, open, close) {
    let leaving;
    const expanded = () => button.getAttribute('aria-expanded') === 'true';
    function takePreview() {
      clearTimeout(leaving);
      if (preview !== control) return false;
      preview = null;
      return expanded();
    }
    function dismiss() {
      if (takePreview()) close();
    }
    const control = {button, menu, dismiss};
    button.addEventListener('pointerenter', event => {
      clearTimeout(leaving);
      if (!mouse(event) || expanded()) return;
      clearTimeout(opening);
      opening = setTimeout(() => {
        if (!available(button) || expanded()) return;
        preview?.dismiss();
        open();
        if (expanded()) preview = control;
      }, OPEN_DELAY);
    });
    function leave() {
      clearTimeout(opening);
      if (preview === control) leaving = setTimeout(dismiss, LEAVE_DELAY);
    }
    button.addEventListener('pointerleave', leave);
    menu.addEventListener('pointerenter', () => clearTimeout(leaving));
    menu.addEventListener('pointerleave', leave);
    menu.addEventListener('pointerdown', takePreview);
    menu.addEventListener('focusin', takePreview);
    return takePreview;
  }
  window.PawsDropdowns = {bind};

  // A native select picker requires an explicit user gesture. Offer the same
  // options to a hovering mouse, leaving the actual field in the tab order.
  let pending, fieldMenu, hideTimer;
  function hideFields() {
    clearTimeout(pending);
    removePanel();
  }
  function removePanel() {
    clearTimeout(hideTimer);
    if (!fieldMenu) return;
    fieldMenu.observer.disconnect();
    fieldMenu.resize.disconnect();
    fieldMenu.panel.remove();
    fieldMenu = null;
  }
  function leaveField() {
    clearTimeout(pending);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(removePanel, LEAVE_DELAY);
  }
  function position(panel, field, selected) {
    const rect = field.getBoundingClientRect();
    const width = Math.min(Math.max(rect.width, 150), innerWidth - 24);
    const above = rect.top - 16, below = innerHeight - rect.bottom - 16;
    const up = below < 250 && above > below;
    panel.style.width = width + 'px';
    panel.style.maxHeight = Math.min(300, up ? above : below) + 'px';
    panel.style.left = Math.max(12, Math.min(rect.left, innerWidth - width - 12)) + 'px';
    panel.style.top = (up ? rect.top - panel.offsetHeight - 4 : rect.bottom + 4) + 'px';
    if (selected) panel.scrollTop = selected.offsetTop - (panel.clientHeight - selected.offsetHeight) / 2;
  }
  function showFields(field) {
    if (!available(field) || field.multiple || (!field.list && field.size > 1)) return;
    if (CSS.supports('selector(:open)') && field.matches(':open')) return;
    const source = field.list || field;
    if (!source.options?.length) return;
    hideFields();
    const panel = document.createElement('div');
    panel.className = 'paws-hover-options';
    panel.setAttribute('aria-hidden', 'true');
    const rows = new Map();
    let selected;
    for (const option of source.options) {
      if (option.hidden || option.parentElement.hidden) continue;
      const row = document.createElement('div');
      row.textContent = option.label || option.value;
      if (option.matches(':disabled')) row.className = 'is-disabled';
      if (field.list ? option.value === field.value : option.selected) {
        row.classList.add('is-selected');
        selected = row;
      }
      rows.set(row, option);
      panel.append(row);
    }
    if (!rows.size) return;
    // Keep nested menus inside their calendar/dialog for outside-click handling.
    // The popover top layer avoids clipping by scrolling tables and dialogs.
    const host = field.closest('#jumpDatePicker, dialog') || document.body;
    if (panel.showPopover) panel.popover = 'manual';
    host.append(panel);
    panel.showPopover?.();
    position(panel, field, selected);
    const observer = new MutationObserver(hideFields);
    observer.observe(source, {childList:true, subtree:true, attributes:true, attributeFilter:['hidden','label','value','disabled']});
    const resize = new ResizeObserver(() => {
      if (!available(field)) removePanel();
    });
    resize.observe(field);
    fieldMenu = {panel, field, observer, resize};
    panel.addEventListener('pointerenter', () => clearTimeout(hideTimer));
    panel.addEventListener('pointerleave', leaveField);
    panel.addEventListener('mousedown', event => event.preventDefault());
    panel.addEventListener('click', event => {
      const option = rows.get(event.target);
      if (!option || option.matches(':disabled')) return;
      hideFields();
      if (!available(field) || !source.contains(option)) return;
      field.focus({preventScroll:true});
      if (field.list ? field.value === option.value : option.selected) return;
      if (field.list) field.value = option.value;
      else field.selectedIndex = option.index;
      field.dispatchEvent(new Event('input', {bubbles:true}));
      field.dispatchEvent(new Event('change', {bubbles:true}));
    });
  }

  const isField = target => target.matches?.('select, input[list]');
  document.addEventListener('pointerover', event => {
    const field = event.target;
    if (!isField(field) || !mouse(event)) return;
    clearTimeout(pending);
    if (fieldMenu?.field === field) { clearTimeout(hideTimer); return; }
    pending = setTimeout(() => showFields(field), OPEN_DELAY);
  });
  document.addEventListener('pointerout', event => {
    if (isField(event.target)) leaveField();
  });
  document.addEventListener('pointerdown', event => {
    clearTimeout(opening);
    if (!fieldMenu?.panel.contains(event.target)) hideFields();
    if (preview && !preview.button.contains(event.target) && !preview.menu.contains(event.target)) preview.dismiss();
  }, true);
  document.addEventListener('keydown', event => {
    clearTimeout(opening);
    const escape = event.key === 'Escape';
    if (escape && (fieldMenu || preview?.button.getAttribute('aria-expanded') === 'true')) {
      event.preventDefault();
      event.stopPropagation();
      if (!fieldMenu) preview.dismiss();
    }
    hideFields();
  }, true);
  document.addEventListener('scroll', event => {
    if (event.target !== fieldMenu?.panel) hideFields();
  }, true);
  document.addEventListener('close', reset, true);
  function reset() {
    clearTimeout(opening);
    hideFields();
    preview?.dismiss();
  }
  for (const type of ['blur','resize','pagehide','paws-access-revoked']) window.addEventListener(type, reset);
})();
