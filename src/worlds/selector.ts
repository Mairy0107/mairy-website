import * as THREE from 'three';
import type { MountedScene } from '../app/firstFrame';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { createStore } from '../objects/store';
import { createBase } from '../objects/base';
import { WORLDS, selectorHash } from '../app/route';
import type { World } from '../app/route';
import { createRuntime } from './runtime';
import { BODIES } from './catalog';
import { createPlanet } from './planet';

const ENTRIES = [
  { title: '宇宙星系', caption: '从一颗蓝色星球出发', description: '掠过昼夜的边界，穿行太阳系，直到银河展开。', action: '进入宇宙漫游', detail: '昼夜地球 · 太阳系 · 旋涡银河' },
  { title: '街角便利店', caption: '在屋檐下，歇一会儿', description: '阳光落在街角。转动这座小小世界，或推门去聊聊天。', action: '进入便利店', detail: '天气 · 物件 · 街角光影' },
  { title: '通信之所', caption: '让对话，有一个抵达之处', description: '穿过通信舱的光环，前往 Mairy 聊天室。', action: '进入聊天室', detail: '连接现有 Mairy 聊天室' },
];

/** 以双脊、环形天线与发光核心构成独立通信建筑，而非聊天界面。 */
function createTerminal(): THREE.Group {
  const root = new THREE.Group();
  const shell = new THREE.MeshStandardMaterial({ color: '#deded6', metalness: 0.65, roughness: 0.3 });
  const dark = new THREE.MeshStandardMaterial({ color: '#28333c', metalness: 0.75, roughness: 0.25 });
  const signal = new THREE.MeshStandardMaterial({ color: '#bce8d9', emissive: '#83cfb6', emissiveIntensity: 1.8, metalness: 0.1, roughness: 0.3 });
  const bronze = new THREE.MeshStandardMaterial({ color: '#8d9288', metalness: 0.8, roughness: 0.4 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.1, 0.55, 64), dark);
  root.add(base);
  for (const x of [-1.65, 1.65]) {
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.65, 5.2, 1.1), shell);
    spine.position.set(x, 2.75, 0); spine.rotation.z = -Math.sign(x) * 0.12; root.add(spine);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.055, 3.8, 1.13), signal);
    strip.position.set(x - Math.sign(x) * 0.35, 2.8, 0); root.add(strip);
  }
  for (const [radius, y, tilt] of [[1.85, 3.2, 0], [2.2, 3.2, 0.4], [1.25, 5.5, Math.PI / 2]]) {
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.09, 12, 80), bronze);
    hoop.position.y = y; hoop.rotation.y = tilt; root.add(hoop);
  }
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75, 1), signal);
  core.position.y = 3.2; core.name = 'signal-core'; root.add(core);
  const stairs = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.2, 2.3), shell);
  stairs.position.set(0, 0.35, 1.2); root.add(stairs);
  const console = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.8, 0.6), dark);
  console.position.set(0, 1, 1.4); console.rotation.x = -0.2; root.add(console);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.3, 0.03), signal);
  plate.position.set(0, 1.15, 1.75); plate.rotation.x = -0.2; root.add(plate);
  return root;
}

/** 合并静态店铺预览的同材质网格，保留原建筑细节并减少移动端绘制调用。 */
function batchPreview(scene: THREE.Scene): void {
  scene.updateMatrixWorld(true);
  const batches = new Map<THREE.Material, THREE.Mesh[]>();
  const originals = new Set<THREE.BufferGeometry>();
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh || Array.isArray(object.material)) return;
    const list = batches.get(object.material) ?? [];
    list.push(object); batches.set(object.material, list);
  });
  for (const [material, meshes] of batches) {
    const copies = meshes.map((mesh) => mesh.geometry.clone().applyMatrix4(mesh.matrixWorld));
    const geometry = mergeGeometries(copies);
    copies.forEach((copy) => copy.dispose());
    if (!geometry) continue;
    const merged = new THREE.Mesh(geometry, material);
    scene.add(merged);
    meshes.forEach((mesh) => { originals.add(mesh.geometry); mesh.removeFromParent(); });
  }
  originals.forEach((geometry) => geometry.dispose());
}

/** 构建单画布的三个真实预览舞台，通过镜头巡游而非平面卡片换页。 */
export function mount(root: HTMLElement, initial: World = 'galaxy'): MountedScene {
  root.innerHTML = `
    <section class="selector-shell" aria-label="Mairy 世界选择">
      <header class="selector-header"><span class="wordmark">Mairy<span aria-hidden="true"> / </span></span><span>在世界之间</span></header>
      <div class="selector-viewport" role="group" aria-label="拖拽或滑动切换三维舞台"></div>
      <div class="selector-copy" aria-live="polite">
        ${ENTRIES.map((entry, i) => `<article data-entry="${i}" ${WORLDS[i] === initial ? '' : 'hidden'}><p class="world-caption">${entry.caption}</p><h1>${entry.title}</h1><p class="world-description">${entry.description}</p><button class="world-button enter-world" type="button" ${WORLDS[i] === initial ? 'data-initial-focus' : ''}>${entry.action}<span aria-hidden="true">↗</span></button><small>${entry.detail}</small>${i === 0 ? '<p class="texture-credit">行星贴图 © <a href="https://www.solarsystemscope.com/textures/" target="_blank" rel="noopener noreferrer">Solar System Scope</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a></p>' : ''}</article>`).join('')}
      </div>
      <div class="selector-controls"><button type="button" class="world-arrow previous-world" aria-label="上一个世界">←</button><span class="world-counter" aria-hidden="true"></span><button type="button" class="world-arrow next-world" aria-label="下一个世界">→</button></div>
      <nav class="world-nav" aria-label="选择目的地">${ENTRIES.map((entry, i) => `<button type="button" data-world="${i}"><span class="nav-track"><i></i></span><span class="nav-number">0${i + 1}</span>${entry.title}</button>`).join('')}</nav>
      <p class="selector-hint">拖拽 / 滑动切换 <span>方向键选择 · Enter 进入</span></p>
    </section>`;
  const viewport = root.querySelector<HTMLElement>('.selector-viewport')!;
  const runtime = createRuntime(viewport);
  try {
    const { scene, camera, renderer, signal, reduced } = runtime;
    // 桌面仅增加轻微景深，移动端与减少动态偏好使用清晰、低成本的舞台。
    if (!matchMedia('(max-width: 700px)').matches && !reduced.matches) {
      runtime.composer.insertPass(new BokehPass(scene, camera, { focus: 18.25, aperture: 0.00012, maxblur: 0.003 }), 1);
    }
    const events = { signal };
    scene.background = new THREE.Color('#000000');
    scene.fog = new THREE.Fog('#000000', 22, 65);
    scene.add(new THREE.HemisphereLight('#e1edf3', '#16242e', 2.8));
    const key = new THREE.DirectionalLight('#fff0d5', 4); key.position.set(-8, 12, 8); scene.add(key);
    const rim = new THREE.DirectionalLight('#93bdcc', 2); rim.position.set(10, 6, -8); scene.add(rim);
    const stages = WORLDS.map((_, index) => {
      const group = new THREE.Group(); group.position.x = index * 26; scene.add(group);
      const platform = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 5.6, 0.16, 96), new THREE.MeshStandardMaterial({ color: '#26353d', metalness: 0.65, roughness: 0.32 }));
      platform.position.y = -0.35; group.add(platform);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(5.3, 0.018, 8, 96), new THREE.MeshBasicMaterial({ color: '#91b8b2' }));
      ring.rotation.x = Math.PI / 2; ring.position.y = -0.25; group.add(ring);
      return group;
    });
    const earth = createPlanet({ ...BODIES[3], radius: 2.7 }, signal);
    earth.root.position.y = 3; earth.root.rotation.z = 0.15; stages[0].add(earth.root);
    const moon = createPlanet({ ...BODIES[9], radius: 0.5 }, signal, false); moon.root.position.set(4, 3.4, 0); stages[0].add(moon.root);
    const orbit = new THREE.Mesh(new THREE.TorusGeometry(4.4, 0.012, 6, 100), new THREE.MeshBasicMaterial({ color: '#7a9eab', transparent: true, opacity: 0.6 }));
    orbit.rotation.x = 1.1; orbit.position.y = 3; stages[0].add(orbit);
    // 直接复用原店的精细建筑；预览不运行天气、反射和交互模拟。
    const store = new THREE.Scene(); createBase(store); createStore(store); batchPreview(store); store.scale.setScalar(0.5); stages[1].add(store);
    const terminal = createTerminal(); terminal.rotation.y = -0.22; stages[2].add(terminal);
    const nav = [...root.querySelectorAll<HTMLButtonElement>('[data-world]')];
    const panels = [...root.querySelectorAll<HTMLElement>('[data-entry]')];
    const previous = root.querySelector<HTMLButtonElement>('.previous-world')!;
    const next = root.querySelector<HTMLButtonElement>('.next-world')!;
    const counter = root.querySelector<HTMLElement>('.world-counter')!;
    const canvas = renderer.domElement;
    canvas.tabIndex = 0; canvas.setAttribute('aria-label', '三维舞台：方向键切换，Enter 进入。也可使用下方按钮。');
    let index = WORLDS.indexOf(initial);
    let position = index;
    let drag = 0;
    let pointer: number | undefined;
    const activePointers = new Set<number>();
    let startX = 0, startY = 0, moved = false;
    let wheelSum = 0, wheelTime = 0;

    /** 同步标题、进入按钮、当前位置和 hash，选择变化不增加历史垃圾。 */
    function select(value: number, focus = false): void {
      index = THREE.MathUtils.clamp(value, 0, 2); drag = 0;
      panels.forEach((panel, i) => { panel.hidden = i !== index; });
      nav.forEach((button, i) => button.setAttribute('aria-current', i === index ? 'true' : 'false'));
      previous.disabled = index === 0; next.disabled = index === 2;
      counter.textContent = '0' + (index + 1) + ' / 03';
      history.replaceState(null, '', selectorHash(WORLDS[index]));
      if (focus) nav[index].focus({ preventScroll: true });
    }

    /** 聊天实体与原便利店门均进入已有的同一聊天室地址。 */
    function enter(): void {
      if (WORLDS[index] === 'chat') window.location.assign('/chat/');
      else location.hash = '#/' + WORLDS[index];
    }

    /** 方向键切换，画布上的 Enter 与清晰的进入按钮行为一致。 */
    function keyboard(event: KeyboardEvent): void {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault(); select(index + (event.key === 'ArrowRight' ? 1 : -1), true);
      } else if (event.key === 'Enter' && event.target === canvas) enter();
    }

    /** 取消触控与失焦时回弹，避免手势状态遗留。 */
    function cancelDrag(): void { pointer = undefined; drag = 0; }

    /** 窗口失焦清空整个手势序列，避免触点计数跨会话遗留。 */
    function blur(): void { cancelDrag(); activePointers.clear(); }
    nav.forEach((button, i) => {
      button.addEventListener('click', () => select(i), events);
      button.addEventListener('focus', () => { if (i !== index) select(i); }, events);
    });
    panels.forEach((panel, i) => panel.querySelector('button')!.addEventListener('click', () => { select(i); enter(); }, events));
    previous.addEventListener('click', () => select(index - 1), events);
    next.addEventListener('click', () => select(index + 1), events);
    window.addEventListener('keydown', keyboard, events);
    canvas.addEventListener('pointerdown', (event) => {
      activePointers.add(event.pointerId);
      if (activePointers.size > 1 || !event.isPrimary || event.button !== 0) { cancelDrag(); return; }
      pointer = event.pointerId; startX = event.clientX; startY = event.clientY; moved = false;
      canvas.setPointerCapture(event.pointerId);
    }, events);
    canvas.addEventListener('pointermove', (event) => {
      if (pointer !== event.pointerId) return;
      const dx = event.clientX - startX, dy = event.clientY - startY;
      if (Math.hypot(dx, dy) > 8) moved = true;
      drag = THREE.MathUtils.clamp(-dx / Math.max(viewport.clientWidth * 0.6, 180), -0.85, 0.85);
    }, events);
    canvas.addEventListener('pointerup', (event) => {
      activePointers.delete(event.pointerId);
      if (pointer !== event.pointerId) return;
      const delta = event.clientX - startX;
      if (moved && Math.abs(delta) > Math.max(40, viewport.clientWidth * 0.09)) select(index + (delta < 0 ? 1 : -1));
      else if (!moved && WORLDS[index] === 'chat') {
        // 仅通信建筑本体命中才触发主交互，舞台空白不自动跳走。
        const rect = canvas.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1), camera);
        if (ray.intersectObject(terminal, true).length) enter();
      }
      cancelDrag();
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    }, events);
    canvas.addEventListener('pointercancel', (event) => { activePointers.delete(event.pointerId); cancelDrag(); }, events);
    canvas.addEventListener('lostpointercapture', (event) => { activePointers.delete(event.pointerId); cancelDrag(); }, events);
    window.addEventListener('blur', blur, events);
    canvas.addEventListener('wheel', (event) => {
      if (event.ctrlKey) return;
      event.preventDefault();
      const now = performance.now();
      if (now - wheelTime < 550) return;
      wheelSum += Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (Math.abs(wheelSum) > 45) { select(index + Math.sign(wheelSum)); wheelSum = 0; wheelTime = now; }
    }, { signal, passive: false });
    select(index);
    const direction = new THREE.Vector3(-1, 0.1, 0.6).normalize();
    const look = new THREE.Vector3();
    runtime.start((delta) => {
      const target = THREE.MathUtils.clamp(index + drag, 0, 2);
      position = reduced.matches ? index : THREE.MathUtils.damp(position, target, 6.5, delta);
      const x = position * 26;
      camera.position.set(x + 9, 7.2, 15);
      look.set(x, 2, 0); camera.lookAt(look);
      stages.forEach((stage, i) => { stage.visible = Math.abs(i - position) < 1.15; });
      earth.update(reduced.matches ? 0 : delta * 1.8, direction);
      if (index === 0) moon.loadTextures();
      if (!reduced.matches) {
        terminal.getObjectByName('signal-core')!.rotation.y += delta * 0.22;
      }
    });
    return { ready: runtime.ready, failure: runtime.failure, dispose: () => runtime.dispose() };
  } catch (error) {
    runtime.dispose();
    throw error;
  }
}
