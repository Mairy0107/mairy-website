export type SceneFactory = (signal: AbortSignal) => Promise<() => void>;

/** 单槽位管理异步场景，切换先销毁旧场景，晚到的结果立即回收。 */
export class SceneSlot {
  private controller: AbortController | undefined;
  private cleanup: (() => void) | undefined;

  /** 工厂在异步等待后检查 signal，再创建 WebGL。 */
  async switchTo(factory: SceneFactory): Promise<void> {
    this.dispose();
    const controller = new AbortController();
    this.controller = controller;
    const cleanup = await factory(controller.signal);
    if (controller.signal.aborted) cleanup();
    else this.cleanup = cleanup;
  }

  /** 取消尚未完成的创建，并且只释放当前场景一次。 */
  dispose(): void {
    this.controller?.abort();
    this.controller = undefined;
    const cleanup = this.cleanup;
    this.cleanup = undefined;
    cleanup?.();
  }
}
