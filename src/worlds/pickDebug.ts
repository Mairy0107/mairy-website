import type { PickDiagnostic } from './picking';

type PickState = { selected: string; paused: boolean; tracking: boolean; flying: boolean; takeovers: number };

/** 仅在 ?debug=pick#/galaxy 下显示本次指针诊断，关闭时不创建 DOM 或诊断回调。 */
export function createPickDebug(root: HTMLElement, signal: AbortSignal, state: () => PickState): ((diagnostic: PickDiagnostic) => void) | undefined {
  if (new URLSearchParams(window.location.search).get('debug') !== 'pick') return;
  const overlay = document.createElement('pre');
  overlay.className = 'galaxy-pick-debug';
  overlay.tabIndex = 0;
  overlay.setAttribute('aria-label', '只读拾取诊断，可用方向键滚动');
  overlay.textContent = '拾取诊断 · 只读\n等待本次画布交互';
  root.querySelector('.galaxy-shell')!.append(overlay);
  signal.addEventListener('abort', () => overlay.remove(), { once: true });
  let previousDown: PickDiagnostic['down'];
  let previousTakeovers = 0;
  /** 覆盖同一块文本，只列出白名单技术字段，不记录历史、不打印或发送网络。 */
  return (diagnostic): void => {
    const current = state();
    if (diagnostic.down !== previousDown) {
      previousDown = diagnostic.down;
      previousTakeovers = current.takeovers;
    }
    overlay.textContent = '拾取诊断 · 只读\n' + JSON.stringify({
      pointerId: diagnostic.pointerId, pointerType: diagnostic.pointerType,
      isPrimary: diagnostic.isPrimary, button: diagnostic.button,
      pointerdown: diagnostic.down ?? null, pointerup: diagnostic.up ?? null,
      committed: diagnostic.committed, reason: diagnostic.reason,
      selected: current.selected, paused: current.paused,
      tracking: current.tracking, flying: current.flying,
      cameraTakenOver: current.takeovers > previousTakeovers,
    }, null, 2);
  };
}
