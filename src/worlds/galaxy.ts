import * as THREE from 'three';
import type { MountedScene } from '../app/firstFrame';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { selectorHash } from '../app/route';
import { createRuntime } from './runtime';
import { BODIES } from './catalog';
import { createGalaxyField } from './galaxyField';
import { createPlanet } from './planet';
import { updateFlightPose } from './flight';
import { bindBodyPicking, showBodyInfo } from './picking';
import { bindSound } from './sound';
import { createPickDebug } from './pickDebug';

type Flight = { approach?: 'night' | 'store'; from: THREE.Vector3; targetFrom: THREE.Vector3; offset: THREE.Vector3; distance: number; elapsed: number; duration: number; bodyId?: string; target: THREE.Vector3 };

/** 构建连续尺度的太阳系与旋臂银河，统一处理飞行、追踪、控制及卸载。 */
export function mount(root: HTMLElement): MountedScene {
  root.innerHTML = `
    <section class="galaxy-shell" aria-label="宇宙漫游">
      <header class="galaxy-header"><a class="world-back" href="${selectorHash('galaxy')}">← 返回世界选择</a><h1>宇宙漫游</h1><span>可视化，非真实比例</span><button type="button" class="world-back sound-toggle">声音关</button>
        <button type="button" class="world-back earth-landing">飞向夜面</button>
      </header>
      <div class="galaxy-viewport"></div>
      <nav class="scale-nav" aria-label="观察尺度"><button type="button" data-scale="earth" data-initial-focus>地球近景</button><button type="button" data-scale="solar">太阳系</button><button type="button" data-scale="galaxy">银河</button></nav>
      <aside class="body-info"><details><summary><span class="info-summary">地球 · Earth</span><span aria-hidden="true">＋</span></summary><div class="info-content"><p class="body-type"></p><dl><dt>直径</dt><dd class="body-diameter"></dd><dt>公转周期</dt><dd class="body-period"></dd></dl><p class="body-description"></p><p class="texture-credit">行星贴图 © <a href="https://www.solarsystemscope.com/textures/" target="_blank" rel="noopener noreferrer">Solar System Scope</a> / INOVE · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a></p></div></details></aside>
      <div class="flight-status" role="status" aria-live="polite"></div>
      <div class="galaxy-toolbar" role="group" aria-label="漫游控制">
        <button type="button" class="pause-time" aria-pressed="false">暂停</button>
        <button type="button" class="toggle-orbits" aria-pressed="true">轨道</button>
        <label>速度 <select class="time-speed" aria-label="时间速度"><option value="0.25">0.25 ×</option><option value="1" selected>1 ×</option><option value="5">5 ×</option><option value="20">20 ×</option></select></label>
        <button type="button" class="focus-body">飞近所选</button><button type="button" class="cancel-flight">取消追踪</button>
        <button type="button" class="toggle-help" aria-expanded="false" aria-controls="galaxy-help">操作说明</button>
      </div>
      <nav class="body-nav" aria-label="选择天体">${BODIES.map((body) => `<button type="button" data-body="${body.id}">${body.name}</button>`).join('')}</nav>
      <p class="galaxy-help" id="galaxy-help" hidden>拖拽旋转 · 双指缩放/平移 · 点击天体飞近<br>空格 暂停 · H 帮助 · F 飞近 · I 资料 · +/− 缩放 · Esc 返回<br>靠近地球夜面后，可降落到街角便利店<br>拖拽、缩放或取消追踪立即接管镜头</p>
    </section>`;
  const viewport = root.querySelector<HTMLElement>('.galaxy-viewport')!;
  const runtime = createRuntime(viewport, true);
  let controls: OrbitControls | undefined;
  try {
    const { scene, camera, renderer, signal, reduced } = runtime;
    const events = { signal };
    bindSound(root.querySelector<HTMLButtonElement>('.sound-toggle')!, 'galaxy', signal);
    const landing = root.querySelector<HTMLButtonElement>('.earth-landing')!;
    scene.background = new THREE.Color('#000000');
    scene.add(new THREE.AmbientLight('#91a6c3', 0.12));
    const sunLight = new THREE.PointLight('#fff0da', 3, 0, 0);
    scene.add(sunLight);
    const planets = BODIES.map((definition) => {
      const model = createPlanet(definition, signal, definition.id === 'earth'); scene.add(model.root);
      return { definition, ...model };
    });
    const byId = new Map(planets.map((planet) => [planet.definition.id, planet]));
    const earth = byId.get('earth')!;
    const orbits = new THREE.Group(); scene.add(orbits);
    for (const body of BODIES.filter((body) => body.orbit > 0 && body.id !== 'moon')) {
      const points = Array.from({ length: 193 }, (_, index) => new THREE.Vector3(Math.cos(index / 192 * Math.PI * 2) * body.orbit, 0, Math.sin(index / 192 * Math.PI * 2) * body.orbit));
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color: '#66839e', transparent: true, opacity: 0.25 }));
      orbits.add(line);
    }
    const moonOrbit = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 97 }, (_, i) => new THREE.Vector3(Math.cos(i / 96 * Math.PI * 2) * 3.4, Math.sin(i / 96 * Math.PI * 2) * 0.2, Math.sin(i / 96 * Math.PI * 2) * 3.4))), new THREE.LineBasicMaterial({ color: '#7d9bad', transparent: true, opacity: 0.3 }));
    orbits.add(moonOrbit);

    // 连续星盘、尘埃与核球沿用 runtime 的统一释放。
    const galaxyField = createGalaxyField(matchMedia('(max-width: 700px)').matches);
    scene.add(galaxyField.root);
    controls = new OrbitControls(camera, renderer.domElement);
    const orbitControls = controls;
    orbitControls.enableDamping = !reduced.matches;
    orbitControls.dampingFactor = 0.07;
    orbitControls.minDistance = 1.6;
    orbitControls.maxDistance = 26000;
    orbitControls.zoomSpeed = 1.15;
    orbitControls.screenSpacePanning = true;
    renderer.domElement.tabIndex = 0;
    renderer.domElement.setAttribute('aria-label', '宇宙三维画布：拖拽旋转，滚轮或双指缩放。使用底部天体按钮也可飞近。');

    const info = root.querySelector<HTMLDetailsElement>('.body-info details')!;
    info.open = !matchMedia('(max-width: 700px)').matches;
    const status = root.querySelector<HTMLElement>('.flight-status')!;
    const pause = root.querySelector<HTMLButtonElement>('.pause-time')!;
    const orbitButton = root.querySelector<HTMLButtonElement>('.toggle-orbits')!;
    const speed = root.querySelector<HTMLSelectElement>('.time-speed')!;
    const help = root.querySelector<HTMLElement>('.galaxy-help')!;
    const helpButton = root.querySelector<HTMLButtonElement>('.toggle-help')!;
    const cancel = root.querySelector<HTMLButtonElement>('.cancel-flight')!;
    const scaleButtons = [...root.querySelectorAll<HTMLButtonElement>('[data-scale]')];
    let selected = 'earth';
    let tracking: string | undefined;
    let followNight = false;
    let flight: Flight | undefined;
    let simulation = 0;
    let paused = reduced.matches;
    let speedValue = 1;
    let takeovers = 0; // 仅用于显式点选诊断，start 不代表拖拽超过阈值。
    const previousTarget = new THREE.Vector3();
    const bodyPosition = new THREE.Vector3();
    const offset = new THREE.Vector3();
    const direction = new THREE.Vector3();
    const origin = new THREE.Vector3();

    /** 根据模拟时间更新八大行星，月球使用地球的同一参考坐标。 */
    function updatePositions(): void {
      for (const planet of planets) {
        const body = planet.definition;
        if (body.id === 'sun' || body.id === 'moon') continue;
        const angle = simulation * 0.12 / body.year + BODIES.indexOf(body) * 0.8;
        planet.root.position.set(Math.cos(angle) * body.orbit, 0, Math.sin(angle) * body.orbit);
      }
      const earth = byId.get('earth')!.root.position;
      const moon = byId.get('moon')!.root.position;
      const angle = simulation * 0.12 / 0.075;
      moon.set(Math.cos(angle) * 3.4, Math.sin(angle) * 0.2, Math.sin(angle) * 3.4).add(earth);
      moonOrbit.position.copy(earth);
    }

    /** 面板和按钮同步真实数据，所有天体均有键盘可达的等价入口。 */
    function showBody(id: string): void {
      selected = id;
      showBodyInfo(root, BODIES, id);
    }

    /** 一次接管同时取消飞行和追踪，不再拉回用户镜头。 */
    function takeOver(): void {
      takeovers++;
      if (flight || tracking) status.textContent = '自由观察 · 已由你接管镜头';
      flight = undefined; tracking = undefined; followNight = false;
      orbitControls.minDistance = 0.2;
      orbitControls.enableDamping = !reduced.matches;
      cancel.disabled = true;
      scaleButtons.forEach((button) => button.setAttribute('aria-pressed', 'false'));
    }

    /** 以目标为中心沿安全半径连续缩放，不沿直线穿过目标球体。 */
    function fly(target: THREE.Vector3, distance: number, bodyId?: string): void {
      orbitControls.enableDamping = false;
      orbitControls.update();
      offset.copy(camera.position).sub(target);
      if (offset.lengthSq() < 0.01) offset.set(1, 0.5, 1);
      flight = { from: camera.position.clone(), targetFrom: orbitControls.target.clone(), offset: offset.clone().normalize(), distance, elapsed: 0, duration: reduced.matches ? 0 : 1.35, bodyId, target: target.clone() };
      tracking = bodyId;
      followNight = false;
      orbitControls.minDistance = bodyId ? byId.get(bodyId)!.definition.radius * (bodyId === 'saturn' ? 2.8 : 1.3) : 0.2;
      cancel.disabled = false;
    }

    /** 平滑飞近并跟随所选天体，移动端窄视口增加安全距离。 */
    function focusBody(id: string): void {
      showBody(id);
      const planet = byId.get(id)!;
      planet.loadTextures();
      const framing = camera.aspect < 1 ? 1.5 : 1;
      fly(planet.root.position, planet.definition.radius * (id === 'saturn' ? 8 : 4.8) * framing, id);
      status.textContent = '正在飞近' + planet.definition.name + ' · 拖拽或缩放可接管';
      scaleButtons.forEach((button) => button.setAttribute('aria-pressed', 'false'));
    }

    /** 用地心到相机方向和背日方向判断近景，平移看向别处时也不误判。 */
    function nearNight(): boolean {
      const center = earth.root.position;
      offset.subVectors(camera.position, center);
      return offset.length() <= earth.definition.radius * 3
        && offset.dot(center) > offset.length() * center.length() * 0.35
        && camera.getWorldDirection(direction).dot(offset.normalize()) < -0.86;
    }

    /** 以太阳为原点取背日方向，略偏北避开月球轨道。 */
    function nightDirection(target: THREE.Vector3): THREE.Vector3 {
      return target.copy(earth.root.position).normalize().setY(0.28).normalize();
    }

    /** 先飞向背日半球，再由访客明确选择降落；沿用接管和取消追踪机制。 */
    function approachEarth(): void {
      const descend = nearNight();
      showBody('earth');
      fly(earth.root.position, earth.definition.radius * (descend ? 1.32 : 2.35), 'earth');
      flight!.approach = descend ? 'store' : 'night';
      if (descend) flight!.duration = reduced.matches ? 0 : 0.85;
      landing.disabled = true;
      status.textContent = descend ? '正降落到街角便利店 · 拖拽可取消' : '飞向地球夜面 · 拖拽可取消';
      scaleButtons.forEach((button) => button.setAttribute('aria-pressed', 'false'));
    }
    landing.addEventListener('click', approachEarth, events);

    /** 三个尺度共享一套模型和控制器，镜头可连续穿越全部尺度。 */
    function preset(scale: string): void {
      if (scale === 'earth') focusBody('earth');
      else {
        planets.forEach((planet) => planet.loadTextures());
        const distance = scale === 'solar' ? 350 : 17500;
        fly(origin, distance * (camera.aspect < 1 ? 1.3 : 1));
        if (flight) flight.offset.set(0.45, 0.78, 0.65).normalize();
        status.textContent = scale === 'solar' ? '太阳系全景 · 滚轮可连续缩放' : '银河全景 · 旋臂、尘埃与温暖核球';
      }
      scaleButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.scale === scale)));
    }

    /** 在实心天体和土星环外约束相机，用户平移后也不会穿模。 */
    function avoidCollisions(): void {
      for (const planet of planets) {
        const safe = planet.definition.radius * (planet.definition.id === 'saturn' ? 2.55 : 1.18);
        offset.copy(camera.position).sub(planet.root.position);
        if (offset.length() < safe) {
          if (offset.lengthSq() < 0.0001) offset.set(0, 0.4, 1);
          camera.position.copy(planet.root.position).add(offset.setLength(safe));
        }
      }
    }

    /** 暂停只停止天体时间，镜头操作始终可用。 */
    function syncPause(): void {
      pause.textContent = paused ? '继续' : '暂停'; pause.setAttribute('aria-pressed', String(paused));
    }

    /** 帮助框显式同步展开状态，提供快捷键说明。 */
    function toggleHelp(): void { help.hidden = !help.hidden; helpButton.setAttribute('aria-expanded', String(!help.hidden)); }

    /** 输入控件保持原生键盘行为，空格和缩放只在漫游区域生效。 */
    function keyboard(event: KeyboardEvent): void {
      if (event.ctrlKey || event.metaKey || event.altKey || event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) return;
      const key = event.key.toLowerCase();
      if (key === ' ' && !(event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement || event.target instanceof HTMLElement && event.target.tagName === 'SUMMARY')) { event.preventDefault(); paused = !paused; syncPause(); }
      if (key === 'h') toggleHelp();
      if (key === 'i') info.open = !info.open;
      if (key === 'f') focusBody(selected);
      if (['+', '=', '-', '_'].includes(key)) {
        event.preventDefault(); takeOver();
        offset.copy(camera.position).sub(orbitControls.target).multiplyScalar(key === '-' || key === '_' ? 1.2 : 1 / 1.2);
        offset.clampLength(0.2, orbitControls.maxDistance);
        camera.position.copy(orbitControls.target).add(offset); avoidCollisions(); orbitControls.update();
      }
    }
    scaleButtons.forEach((button) => button.addEventListener('click', () => preset(button.dataset.scale!), events));
    const pickDebug = createPickDebug(root, signal, () => ({ selected, paused, tracking: Boolean(tracking), flying: Boolean(flight), takeovers }));
    bindBodyPicking(root, renderer.domElement, camera, planets.map((planet) => planet.surface), focusBody, signal, pickDebug);
    root.querySelector('.focus-body')!.addEventListener('click', () => focusBody(selected), events);
    cancel.addEventListener('click', takeOver, events);
    pause.addEventListener('click', () => { paused = !paused; syncPause(); }, events);
    speed.addEventListener('change', () => { speedValue = Number(speed.value); }, events);
    orbitButton.addEventListener('click', () => { orbits.visible = !orbits.visible; orbitButton.setAttribute('aria-pressed', String(orbits.visible)); }, events);
    helpButton.addEventListener('click', toggleHelp, events);
    orbitControls.addEventListener('start', takeOver);
    renderer.domElement.addEventListener('wheel', takeOver, { signal, passive: true });
    window.addEventListener('keydown', keyboard, events);
    reduced.addEventListener('change', () => {
      if (reduced.matches) { paused = true; syncPause(); if (flight) flight.duration = 0; }
      orbitControls.enableDamping = !reduced.matches && !flight;
    }, events);

    updatePositions();
    showBody('earth'); syncPause();
    bodyPosition.copy(byId.get('earth')!.root.position);
    orbitControls.target.copy(bodyPosition);
    camera.position.copy(bodyPosition).add(new THREE.Vector3(3.2, 1.5, 5.2).multiplyScalar(camera.aspect < 1 ? 1.4 : 1));
    orbitControls.update();
    tracking = 'earth'; previousTarget.copy(bodyPosition); cancel.disabled = false;
    status.textContent = '地球近景 · 拖拽旋转，缩放探索更远处';
    scaleButtons[0].setAttribute('aria-pressed', 'true');
    runtime.start((delta) => {
      if (!paused) simulation += delta * speedValue;
      updatePositions();
      for (const planet of planets) {
        direction.copy(planet.root.position).negate();
        planet.update(paused ? 0 : delta * speedValue, direction);
      }
      if (flight) {
        const current = flight;
        current.elapsed += delta;
        const t = current.duration === 0 ? 1 : Math.min(current.elapsed / current.duration, 1);
        bodyPosition.copy(current.bodyId ? byId.get(current.bodyId)!.root.position : current.target);
        // 共享纯逻辑插值，避免跨尺度飞行在最后一段突然加速。
        // 高倍速公转时也随背日方向转动，略偏北避开月球轨道。
        if (current.approach) nightDirection(current.offset);
        updateFlightPose(current, bodyPosition, t, camera.position, orbitControls.target);
        previousTarget.copy(bodyPosition);
        if (t === 1) {
          flight = undefined;
          orbitControls.enableDamping = !reduced.matches;
          status.textContent = tracking ? '跟随' + byId.get(tracking)!.definition.name + ' · 拖拽或缩放可接管' : '自由观察 · 滚轮连续缩放';
          cancel.disabled = !tracking;
          followNight = current.approach === 'night';
          if (followNight) status.textContent = '地球夜面 · 选择「降落街角」进入便利店';
          if (current.approach === 'store') window.location.hash = '#/store';
        }
      } else if (tracking) {
        bodyPosition.copy(byId.get(tracking)!.root.position);
        // 到达后跟随夜面，避免高速公转把尚未点击的访客带回日面。
        if (followNight) camera.position.copy(bodyPosition).addScaledVector(nightDirection(offset), earth.definition.radius * 2.35);
        else camera.position.add(offset.copy(bodyPosition).sub(previousTarget));
        orbitControls.target.copy(bodyPosition); previousTarget.copy(bodyPosition);
      }
      orbitControls.update();
      avoidCollisions();
      camera.lookAt(orbitControls.target);
      if (landing.disabled !== Boolean(flight?.approach)) landing.disabled = Boolean(flight?.approach);
      const label = nearNight() ? '降落街角' : '飞向夜面';
      if (landing.textContent !== label) landing.textContent = label;
      galaxyField.update(camera, renderer.domElement.height);
      // 自由缩放也触发按需加载，不只依赖预设按钮。
      if (camera.position.length() > 150) planets.forEach((planet) => planet.loadTextures());
    });
    return { ready: runtime.ready, failure: runtime.failure, dispose: () => { orbitControls.removeEventListener('start', takeOver); orbitControls.dispose(); runtime.dispose(); } };
  } catch (error) {
    controls?.dispose(); runtime.dispose(); throw error;
  }
}
