import './style.css';
import './worlds/worlds.css';
import { parseRoute, selectorHash } from './app/route';
import { SceneSlot } from './app/sceneSlot';
import { waitForFirstFrame } from './app/firstFrame';
import type { MountedScene } from './app/firstFrame';

const root = document.createElement('main');
root.id = 'world-app';
document.body.append(root);
const slot = new SceneSlot();
const controller = new AbortController();

/** 按 hash 懒加载世界，旧场景先释放，过期请求不得创建场景。 */
async function navigate(): Promise<void> {
  const route = parseRoute(location.hash);
  if (!location.hash || route.normalized !== location.hash) history.replaceState(null, '', route.normalized);
  await slot.switchTo(async (signal) => {
    // 加载层独立于挂载根节点，覆盖便利店挂在 body 的画布及面板。
    const loading = document.createElement('div');
    loading.className = 'world-loading';
    loading.setAttribute('role', 'status');
    loading.innerHTML = '<span class="loading-orbit" aria-hidden="true"></span><p>正在准备下一段旅程</p><small>构建光影与空间…</small>';
    document.body.append(loading);
    root.replaceChildren();
    root.inert = true;
    let mounted: MountedScene | undefined;
    let disposed = false;
    /** 即使工厂仍在等首帧，切换时也立即释放场景和自己的加载层。 */
    function dispose(): void {
      if (disposed) return;
      disposed = true;
      signal.removeEventListener('abort', dispose);
      mounted?.dispose();
      loading.remove();
    }
    /** 错误详情用文本写入，兼顾首帧及就绪后失败，保留原重试路由。 */
    function showFailure(error: unknown): void {
      if (signal.aborted || disposed) return;
      const details = mounted?.diagnostics?.() ?? '';
      dispose();
      root.inert = false;
      console.error('场景准备失败', error, details);
      root.removeAttribute('aria-busy');
      root.innerHTML = '<div class="world-loading" role="alert"><h1>暂时无法打开这个世界</h1><p class="scene-error-reason"></p><small class="scene-error-details"></small><button type="button" class="world-button">重新加载场景</button><a href="#/select">返回世界选择</a></div>';
      const reason = error instanceof Error ? error.message : String(error);
      root.querySelector('.scene-error-reason')!.textContent = /Error creating WebGL context/i.test(reason) ? 'WebGL 上下文创建失败，未能取得绘图资源。' : reason;
      root.querySelector('.scene-error-details')!.textContent = details;
      root.querySelector('button')!.addEventListener('click', () => { void navigate(); }, { once: true });
    }
    signal.addEventListener('abort', dispose, { once: true });
    root.setAttribute('aria-busy', 'true');
    document.title = (route.page === 'select' ? '世界之间' : route.page === 'galaxy' ? '宇宙漫游' : '街角便利店') + ' · Mairy';
    try {
      if (route.page === 'store') {
        const [{ createScene }, { loadSceneSettings }] = await Promise.all([import('./scene/createScene'), import('./scene/settings')]);
        const settings = await loadSceneSettings(signal);
        if (signal.aborted) return () => {};
        root.replaceChildren();
        mounted = createScene(settings);
        const back = document.createElement('a');
        back.className = 'world-back store-back';
        back.href = selectorHash('store');
        back.textContent = '← 返回世界选择';
        // 保留世界选择入口，另设可直接返回漫游的同站链接。
        const galaxy = document.createElement('a');
        galaxy.className = 'world-back store-galaxy';
        galaxy.href = '#/galaxy';
        galaxy.textContent = '回到宇宙';
        const links = document.createElement('nav');
        links.className = 'store-links';
        links.setAttribute('aria-label', '离开街角');
        links.append(back, galaxy);
        root.append(links);
      } else {
        const module = route.page === 'galaxy' ? await import('./worlds/galaxy') : await import('./worlds/selector');
        if (signal.aborted) return () => {};
        root.replaceChildren();
        mounted = module.mount(root, route.world);
      }
      if (mounted.failure) void mounted.failure.catch(showFailure);
      await waitForFirstFrame(mounted.ready, signal, mounted.diagnostics);
      if (signal.aborted || disposed) return dispose;
      loading.remove();
      root.inert = false;
      root.removeAttribute('aria-busy');
      root.querySelector<HTMLElement>('[data-initial-focus], .world-back')?.focus({ preventScroll: true });
      return dispose;
    } catch (error) {
      showFailure(error);
      return () => {};
    }
  });
}

/** Escape 将子场景送回对应入口，选择页不执行破坏性操作。 */
function keyboard(event: KeyboardEvent): void {
  const route = parseRoute(location.hash);
  if (event.key === 'Escape' && route.page !== 'select') location.hash = selectorHash(route.page);
}
window.addEventListener('hashchange', () => { void navigate(); }, { signal: controller.signal });
window.addEventListener('keydown', keyboard, { signal: controller.signal });
void navigate();
if (import.meta.hot) {
  /** 热更新统一停止请求、监听及当前世界。 */
  import.meta.hot.dispose(() => {
    controller.abort();
    slot.dispose();
    root.remove();
  });
}
