import { bindSound } from './sound';
import { savePostcard } from '../scene/postcard';

/** 在场景边界包装原面板，保留天气、样式、保存和绽开业务。 */
export function wrapStorePanel() {
  const controller = new AbortController();
  const { signal } = controller;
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
  // 声音与相机独立于折叠区，收起设置后仍可拍照。
  const tools = document.createElement('div');
  tools.className = 'store-tools';
  tools.innerHTML = '<button type="button" class="sound-toggle">声音关</button><button type="button" class="postcard">存明信片</button><span role="status"></span>';
  details.after(tools);
  const sound = bindSound(tools.querySelector<HTMLButtonElement>('.sound-toggle')!, 'clear', signal);
  const shutter = tools.querySelector<HTMLButtonElement>('.postcard')!;
  const status = tools.querySelector<HTMLElement>('[role="status"]')!;
  let pending = false;
  shutter.addEventListener('click', () => {
    pending = true;
    shutter.disabled = true;
    status.textContent = '';
  }, { signal });

  /** 在下一次有效渲染后只读取一帧，不将设置面板拍进画面。 */
  function afterRender(frame: HTMLCanvasElement): void {
    if (!pending) return;
    pending = false;
    void savePostcard(frame, signal).catch(() => {
      status.textContent = '明信片保存失败，请重试';
    }).finally(() => { shutter.disabled = false; });
  }

  /** 一并撤销音频、下载回调及窄屏监听。 */
  function dispose(): void {
    controller.abort();
    narrow.removeEventListener('change', resize);
    tools.remove();
  }
  return { sound, afterRender, dispose };
}
