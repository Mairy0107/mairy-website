import * as THREE from 'three';
import type { BodyDefinition } from './catalog';

/** 画布和底部按钮共享资料写入，防止只更新按钮或只更新标题。 */
export function showBodyInfo(root: HTMLElement, bodies: readonly BodyDefinition[], id: string): void {
  const body = bodies.find((item) => item.id === id);
  if (!body) return;
  const fields: Record<string, string> = {
    '.info-summary': body.name + ' · ' + body.english,
    '.body-type': body.type,
    '.body-diameter': body.diameter,
    '.body-period': body.period,
    '.body-description': body.description,
  };
  for (const [selector, value] of Object.entries(fields)) root.querySelector(selector)!.textContent = value;
  root.querySelectorAll<HTMLButtonElement>('[data-body]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.body === id)));
}

/** 仅供显式诊断开关使用的本次指针技术字段。 */
export interface PickDiagnostic {
  pointerId: number;
  pointerType: string;
  isPrimary: boolean;
  button: number;
  down?: PickPoint;
  up?: PickPoint;
  committed: boolean;
  reason: string;
}

/** 坐标全部使用 CSS 像素，NDC 与生产射线共享同一计算。 */
interface PickPoint {
  screen: [number, number];
  client: [number, number];
  canvas: { left: number; top: number; width: number; height: number };
  ndc: [number, number] | null;
  bodyId: string;
}

/** 绑定真实球面射线与按钮入口；捕获阶段记录手势，不依赖 OrbitControls 的 click。 */
export function bindBodyPicking(
  root: HTMLElement, canvas: HTMLCanvasElement, camera: THREE.Camera,
  surfaces: THREE.Mesh[], select: (id: string) => void, signal: AbortSignal,
  report?: (diagnostic: PickDiagnostic) => void,
): void {
  const events = { signal };
  const pointers = new Set<number>();
  const ray = new THREE.Raycaster();
  let pointerId: number | undefined;
  let x = 0, y = 0, dragged = false;
  let pressedBody: string | undefined;
  let diagnostic: PickDiagnostic | undefined;
  /** 显式开关开启后才取技术快照，不保存历史、账号或 URL。 */
  function snapshot(event: PointerEvent, bodyId?: string): PickPoint {
    const rect = canvas.getBoundingClientRect();
    return {
      screen: [event.screenX, event.screenY], client: [event.clientX, event.clientY],
      canvas: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      ndc: rect.width > 0 && rect.height > 0 ? [(event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1] : null,
      bodyId: bodyId ?? 'miss',
    };
  }
  /** 取消原因保留到抬起；已提交后的正常捕获释放不得覆盖结果。 */
  function reject(reason: string): void {
    cancel();
    if (diagnostic && !diagnostic.committed) { diagnostic.reason = reason; report?.(diagnostic); }
  }
  /** 按下时记录用户看到的表面；控制器接管及后续惯性不能改变此次点击目标。 */
  function pick(clientX: number, clientY: number): string | undefined {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return;
    camera.updateWorldMatrix(true, false);
    // 只允许可见层级里的真实表面，云层、大气、星点和轨道不参与遮挡。
    const visible = surfaces.filter((surface) => {
      for (let object: THREE.Object3D | null = surface; object; object = object.parent) if (!object.visible) return false;
      surface.updateWorldMatrix(true, false);
      return true;
    });
    // client 坐标与 rect 都是 CSS 像素，不能再次乘 DPR 或使用 backing store 尺寸。
    ray.setFromCamera(new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1), camera);
    return ray.intersectObjects(visible, false).find((item) => typeof item.object.userData.bodyId === 'string')?.object.userData.bodyId;
  }
  /** 整个多指序列、失焦或意外丢失捕获均不能成为点击。 */
  function cancel(): void { pointerId = undefined; pressedBody = undefined; }
  root.querySelectorAll<HTMLButtonElement>('[data-body]').forEach((button) => {
    button.addEventListener('click', () => select(button.dataset.body!), events);
  });
  canvas.addEventListener('pointerdown', (event) => {
    pointers.add(event.pointerId);
    if (report && pointers.size === 1) diagnostic = { pointerId: event.pointerId, pointerType: event.pointerType, isPrimary: event.isPrimary, button: event.button, down: snapshot(event, pick(event.clientX, event.clientY)), committed: false, reason: 'pending' };
    if (pointers.size > 1 || !event.isPrimary || event.button !== 0) {
      reject(pointers.size > 1 ? 'multiple-pointers' : !event.isPrimary ? 'non-primary' : 'button'); return;
    }
    pointerId = event.pointerId; x = event.clientX; y = event.clientY; dragged = false;
    pressedBody = pick(x, y);
    if (diagnostic && report) { diagnostic.down = snapshot(event, pressedBody); report(diagnostic); }
  }, { signal, capture: true });
  canvas.addEventListener('pointermove', (event) => {
    if (pointerId === event.pointerId && Math.hypot(event.clientX - x, event.clientY - y) > 6) {
      dragged = true;
      if (diagnostic) { diagnostic.reason = 'movement-over-6px (controls-drag)'; report?.(diagnostic); }
    }
  }, { signal, capture: true });
  canvas.addEventListener('pointerup', (event) => {
    const click = pointerId === event.pointerId && !dragged && pointers.size === 1 && Math.hypot(event.clientX - x, event.clientY - y) <= 6;
    const id = pressedBody;
    const rect = canvas.getBoundingClientRect();
    const inside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
    // 隐藏后的目标不能通过按下时缓存继续选中；镜头接管本身不算拖动。
    const visible = id && surfaces.some((surface) => {
      if (surface.userData.bodyId !== id) return false;
      for (let object: THREE.Object3D | null = surface; object; object = object.parent) if (!object.visible) return false;
      return true;
    });
    if (diagnostic && diagnostic.pointerId === event.pointerId && report) {
      diagnostic.up = snapshot(event, pick(event.clientX, event.clientY));
      diagnostic.committed = Boolean(click && inside && visible && id);
      if (diagnostic.committed) diagnostic.reason = 'committed';
      else if (diagnostic.reason === 'pending' || diagnostic.reason.startsWith('movement-')) {
        if (!inside) diagnostic.reason = 'outside-canvas';
        else if (dragged || Math.hypot(event.clientX - x, event.clientY - y) > 6) diagnostic.reason = 'movement-over-6px (controls-drag)';
        else if (!id) diagnostic.reason = 'down-miss';
        else diagnostic.reason = !visible ? 'target-hidden' : 'no-active-pointer';
      }
    }
    pointers.delete(event.pointerId);
    if (pointerId === event.pointerId) cancel();
    if (click && inside && visible && id) select(id);
    if (diagnostic && diagnostic.pointerId === event.pointerId) report?.(diagnostic);
  }, { signal, capture: true });
  // 捕获释放属于具体指针，其他指针的迟到事件不能清掉当前待提交命中。
  canvas.addEventListener('pointercancel', (event) => {
    pointers.delete(event.pointerId);
    if (pointerId === event.pointerId) reject('cancel');
  }, events);
  canvas.addEventListener('lostpointercapture', (event) => {
    pointers.delete(event.pointerId);
    if (pointerId === event.pointerId) reject('lostcapture');
  }, events);
  window.addEventListener('blur', () => { reject('blur'); pointers.clear(); }, events);
}
