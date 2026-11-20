import { CONFIG } from './config';

// 总像素预算约 144 万，避免 CSS 视口与 DPR 同时放大所有半浮点后处理目标。
const MAX_RENDER_PIXELS = 1600 * 900;

/** 保留 CSS 取景尺寸，仅限制实际绘制像素及设备支持的目标边长。 */
export function storePixelRatio(width: number, height: number, dpr: number, maxTextureSize: number): number {
  return Math.min(dpr || 1, CONFIG.maxPixelRatio, Math.sqrt(MAX_RENDER_PIXELS / (width * height)), maxTextureSize / Math.max(width, height));
}

/** 入场按前台真实时间推进，物理模拟仍使用限幅步长，恢复后台时重新取起点。 */
export function createStoreClock() {
  let last: number | undefined;
  let elapsed = 0;
  return {
    /** 慢帧不会把五秒入场拉长为必须渲染一百帧。 */
    frame(now: number): { delta: number; elapsed: number } {
      const seconds = last === undefined ? 0 : Math.max(0, (now - last) / 1000);
      last = now;
      elapsed += seconds;
      return { delta: Math.min(seconds, 0.05), elapsed };
    },
    /** 隐藏及恢复均清掉上一帧起点，后台时间不推进入场。 */
    reset(): void { last = undefined; },
  };
}
