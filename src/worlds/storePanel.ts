/** 在场景边界包装原面板，保留天气、样式、保存和绽开业务。 */
export function wrapStorePanel(): () => void {
  const panel = document.querySelector<HTMLElement>('.interaction-overlay .interaction-panel')!;
  const details = document.createElement('details');
  details.className = 'store-settings';
  const summary = document.createElement('summary');
  summary.textContent = '场景设置';
  summary.setAttribute('aria-controls', 'store-settings-content');
  panel.id = 'store-settings-content';
  panel.before(details);
  details.append(summary, panel);
  const narrow = matchMedia('(max-width: 700px)');
  /** 跨越断点时重置默认状态，收起前将焦点还给可见标题。 */
  function resize(): void {
    if (narrow.matches && panel.contains(document.activeElement)) summary.focus({ preventScroll: true });
    details.open = !narrow.matches;
  }
  narrow.addEventListener('change', resize);
  resize();
  return () => narrow.removeEventListener('change', resize);
}
