export interface MountedScene {
  ready: Promise<void>;
  failure?: Promise<never>;
  diagnostics?: () => string;
  dispose: () => void;
}

/** 只有完整有效的 render 返回后才放行，失败或卸载拒绝等待。 */
export function createFirstFrame() {
  let settled = false;
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  let rejectFailure!: (error: unknown) => void;
  const failure = new Promise<never>((_done, fail) => { rejectFailure = fail; });
  void failure.catch(() => {});
  const ready = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  // 同步挂载失败也可能先于调用方取得 ready，保留拒绝原因且避免未处理拒绝。
  void ready.catch(() => {});
  return {
    ready,
    failure,
    /** 渐显未完成、尺寸无效或上下文丢失时不能报告首帧成功。 */
    rendered(complete: boolean): void {
      if (settled || !complete) return;
      settled = true;
      resolve();
    },
    /** 首帧及就绪后的异常均传回路由错误页，允许重新创建场景。 */
    fail(error: unknown): void {
      rejectFailure(error);
      if (settled) return;
      settled = true;
      reject(error);
    },
    /** 取消旧场景时立即结束等待，避免后台请求占住场景槽。 */
    dispose(): void {
      if (settled) return;
      settled = true;
      reject(new DOMException('场景已卸载', 'AbortError'));
    },
  };
}

/** 仅累计前台等待时间，避免后台暂停被当作超时；始终可取消。 */
export function waitForFirstFrame(ready: Promise<void>, signal: AbortSignal, diagnostics?: () => string): Promise<void> {
  return new Promise((resolve, reject) => {
    let elapsed = 0;
    let settled = false;
    let last = performance.now();
    let hidden = document.hidden;
    /** 按可见性边界结算，避免后台恢复后补算隐藏时间。 */
    function account(): void {
      const now = performance.now();
      if (!hidden) elapsed += now - last;
      last = now;
      hidden = document.hidden;
    }
    /** 所有完成路径都清理计时器及取消监听。 */
    function finish(error?: unknown): void {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      signal.removeEventListener('abort', abort);
      document.removeEventListener('visibilitychange', account);
      if (error) reject(error); else resolve();
    }
    /** 路由切换立即中断首帧等待。 */
    function abort(): void { finish(new DOMException('场景已切换', 'AbortError')); }
    const timer = setInterval(() => {
      account();
      if (elapsed >= 30000) finish(new Error('首帧渲染超时：前台等待已达 30 秒，就绪未完成。' + (diagnostics?.() ?? '')));
    }, 250);
    signal.addEventListener('abort', abort, { once: true });
    document.addEventListener('visibilitychange', account);
    void ready.then(() => finish(), finish);
    if (signal.aborted) abort();
  });
}
