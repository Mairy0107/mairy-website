import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const moduleUrls = new Map();
/** 内存编译并递归解析生产模块，测试共享真实源码，不输出构建文件。 */
async function sourceModuleUrl(url, override) {
  if (override === undefined && moduleUrls.has(url.href)) return moduleUrls.get(url.href);
  const source = override ?? await readFile(url, 'utf8');
  let compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  for (const match of [...compiled.matchAll(/from ['"]([^'"]+)['"]/g)]) {
    const name = match[1];
    const resolved = name.startsWith('.') ? await sourceModuleUrl(new URL(name + (name.endsWith('.ts') ? '' : '.ts'), url)) : import.meta.resolve(name);
    compiled = compiled.replace(match[0], 'from ' + JSON.stringify(resolved));
  }
  const result = 'data:text/javascript;base64,' + Buffer.from(compiled).toString('base64');
  if (override === undefined) moduleUrls.set(url.href, result);
  return result;
}
/** 从回归脚本的相对位置导入真实源码。 */
async function sourceModule(path, edit) {
  const url = new URL(path, import.meta.url);
  return import(await sourceModuleUrl(url, edit ? edit(await readFile(url, 'utf8')) : undefined));
}
const { parseRoute, selectorHash } = await sourceModule('../src/app/route.ts');
const { SceneSlot } = await sourceModule('../src/app/sceneSlot.ts');
const { BODIES, spiralPositions, spiralDensity, galaxyStarBudget } = await sourceModule('../src/worlds/catalog.ts');
const { releaseObjects } = await sourceModule('../src/worlds/runtime.ts');
const { updateFlightPose } = await sourceModule('../src/worlds/flight.ts');

test('hash 路由：默认、刷新、选中入口、未知路径及参数白名单', () => {
  assert.equal(parseRoute('').normalized, '#/select?world=galaxy');
  for (const world of ['galaxy', 'store', 'chat']) {
    assert.equal(parseRoute(selectorHash(world)).world, world);
  }
  for (const page of ['store', 'galaxy']) {
    assert.equal(parseRoute('#/' + page).page, page);
    assert.equal(parseRoute('#/' + page + '?untrusted=true').normalized, '#/' + page);
  }
  assert.equal(parseRoute('#/missing?world=evil').normalized, '#/select?world=galaxy');
});

test('场景槽：切换前先释放，最多一个运行实例，反复卸载只释放一次', async () => {
  const slot = new SceneSlot();
  let active = 0, peak = 0, disposed = 0;
  /** 记录真实所有权顺序，禁止新场景先创建再释放旧场景。 */
  const factory = async () => {
    active++; peak = Math.max(peak, active);
    return () => { active--; disposed++; };
  };
  await slot.switchTo(factory);
  await slot.switchTo(factory);
  assert.equal(active, 1); assert.equal(peak, 1); assert.equal(disposed, 1);
  slot.dispose(); slot.dispose();
  assert.equal(active, 0); assert.equal(disposed, 2);
});

test('场景槽：快速后退使旧异步加载失效，迟到结果仍释放', async () => {
  const slot = new SceneSlot();
  let resolve, oldSignal, staleDisposed = 0, currentDisposed = 0;
  const pending = slot.switchTo(async (signal) => {
    oldSignal = signal;
    await new Promise((done) => { resolve = done; });
    return () => { staleDisposed++; };
  });
  await slot.switchTo(async () => () => { currentDisposed++; });
  assert.equal(oldSignal.aborted, true);
  resolve(); await pending;
  assert.equal(staleDisposed, 1); assert.equal(currentDisposed, 0);
  slot.dispose(); assert.equal(currentDisposed, 1);
});

test('天体目录：太阳、八大行星顺序与轨道递增，月球单独绕地球', () => {
  assert.deepEqual(BODIES.slice(0, 9).map((body) => body.id), ['sun', 'mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']);
  BODIES.slice(1, 9).forEach((body, index) => {
    assert.ok(body.orbit > BODIES[index].orbit);
    assert.ok(body.radius > 0 && body.year > 0 && body.description && body.period);
  });
  assert.equal(BODIES[9].id, 'moon');
});

test('银河密度：连续衰减、周期闭合、主臂和臂间都有密度', () => {
  for (const radius of [300, 1800, 4500, 6800]) {
    const samples = Array.from({ length: 360 }, (_, i) => spiralDensity(radius, i * Math.PI / 180));
    assert.ok(Math.min(...samples) > 0);
    assert.ok(Math.max(...samples) / Math.min(...samples) > 3);
    assert.ok(samples.every((v) => Number.isFinite(v) && v < 1.2));
    assert.ok(Math.abs(spiralDensity(radius, 0) - spiralDensity(radius, 2 * Math.PI)) < 1e-12);
    assert.ok(Math.abs(spiralDensity(radius, 1) - spiralDensity(radius, 1.00001)) < 0.0001);
  }
  assert.ok(spiralDensity(12000, 1) < 0.05);
});

test('银河星群：固定种子、臂间连续散布、薄盘及有厚度的核球与晕星', () => {
  const count = 30000, points = spiralPositions(count);
  assert.deepEqual(points, spiralPositions(count));
  assert.notDeepEqual(points, spiralPositions(count, 92));
  let core = 0, halo = 0, disk = 0, maxRadius = 0, oldWireError = 0;
  let armDensity = 0, uniformDensity = 0, outer = 0;
  const sectors = new Uint32Array(48);
  for (let i = 0; i < count; i++) {
    const [x, y, z] = points.slice(i * 3, i * 3 + 3), radius = Math.hypot(x, z), angle = Math.atan2(z, x);
    assert.ok(Number.isFinite(x + y + z)); maxRadius = Math.max(maxRadius, radius);
    if (radius < 1200 && Math.abs(y) > 120) core++;
    if (radius > 1800 && Math.abs(y) > 400) halo++;
    if (Math.abs(y) < 300) disk++;
    if (radius > 2000 && radius < 6000) {
      // 相对于螺线相位计数，臂间不能出现铁丝方案的空扇区。
      const phase = angle - Math.log(1 + radius / 320) * 2.6;
      sectors[Math.floor(((phase % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI) * 48)]++;
      armDensity += spiralDensity(radius, angle);
      uniformDensity += spiralDensity(radius, i * 2.399963); outer++;
    }
    const oldPhase = i % 4 * Math.PI / 2 + Math.log(1 + radius / 160) * 1.45;
    oldWireError += Math.abs(Math.atan2(Math.sin(angle - oldPhase), Math.cos(angle - oldPhase)));
  }
  assert.ok(maxRadius > 6800 && maxRadius < 9000);
  assert.ok(core / count > 0.06 && halo / count > 0.01);
  assert.ok(disk / count > 0.85);
  assert.ok(Math.min(...sectors) > 60 && Math.max(...sectors) / Math.min(...sectors) > 1.8);
  assert.ok(armDensity / outer > uniformDensity / outer * 1.3, '实际恒星应偏向连续旋臂密度峰');
  assert.ok(oldWireError / count > 1, '不得重回按星点编号分四条硬线');
  assert.equal(galaxyStarBudget(true), 22000); assert.equal(galaxyStarBudget(false), 60000);
});

test('资源释放：去重的几何、材质、Points、Line、uniform 纹理及实例资源', () => {
  const scene = new THREE.Scene();
  const geometry = new THREE.BoxGeometry();
  const texture = new THREE.Texture();
  const material = new THREE.ShaderMaterial({ uniforms: { textureA: { value: texture }, textureB: { value: texture } } });
  const instance = new THREE.InstancedMesh(geometry, material, 2);
  scene.add(new THREE.Mesh(geometry, material), new THREE.Points(geometry, material), new THREE.Line(geometry, material), instance);
  const counts = { geometry: 0, material: 0, texture: 0, instance: 0 };
  geometry.addEventListener('dispose', () => counts.geometry++);
  material.addEventListener('dispose', () => counts.material++);
  texture.addEventListener('dispose', () => counts.texture++);
  instance.addEventListener('dispose', () => counts.instance++);
  releaseObjects(scene);
  assert.deepEqual(counts, { geometry: 1, material: 1, texture: 1, instance: 1 });
});

test('聊天契约：原门与新实体入口均保留同源 /chat/ 导航', async () => {
  const [store, selector] = await Promise.all(['../src/scene/createScene.ts', '../src/worlds/selector.ts'].map((path) => readFile(new URL(path, import.meta.url), 'utf8')));
  assert.match(store, /window\.location\.assign\('\/chat\/'\)/);
  assert.match(selector, /window\.location\.assign\('\/chat\/'\)/);
});

test('跨尺度飞行：首尾连续、半程为几何平均距离、反向机位也不落入目标', () => {
  const flight = { from: new THREE.Vector3(0, 0, 10000), targetFrom: new THREE.Vector3(), offset: new THREE.Vector3(0, 0, 1), distance: 4 };
  const destination = new THREE.Vector3(20, 0, 0), position = new THREE.Vector3(), target = new THREE.Vector3();
  updateFlightPose(flight, destination, 0, position, target);
  assert.ok(position.distanceTo(flight.from) < 1e-8);
  updateFlightPose(flight, destination, 0.5, position, target);
  assert.ok(Math.abs(position.distanceTo(target) - 200) < 1e-8);
  updateFlightPose(flight, destination, 1, position, target);
  assert.ok(target.distanceTo(destination) < 1e-8);
  assert.ok(position.distanceTo(new THREE.Vector3(20, 0, 4)) < 1e-8);
  flight.offset.set(0, 0, -1);
  updateFlightPose(flight, destination, 0.5, position, target);
  assert.ok(Number.isFinite(position.x + position.y + position.z));
  assert.ok(Math.abs(position.distanceTo(target) - 200) < 1e-8);
});

// 首帧约定测试：挂载完成不能替代真实渲染完成。
test('首帧：有效完整 render 前保持等待，失败和中断可结束等待', async () => {
  const { createFirstFrame } = await sourceModule('../src/app/firstFrame.ts');
  const frame = createFirstFrame();
  let ready = false;
  const waiting = frame.ready.then(() => { ready = true; });
  await Promise.resolve(); assert.equal(ready, false);
  frame.rendered(false); await Promise.resolve(); assert.equal(ready, false);
  frame.rendered(true); await waiting; assert.equal(ready, true);
  const failed = createFirstFrame();
  const rejection = assert.rejects(failed.ready, /render failed/);
  failed.fail(new Error('render failed')); await rejection;
  const aborted = createFirstFrame();
  const cancellation = assert.rejects(aborted.ready, { name: 'AbortError' });
  aborted.dispose(); await cancellation;
});

/** 仅替代 DOM 表面：事件用原生 EventTarget，射线、球面与相机控制均用真实 Three.js。 */
async function pickingFixture(run) {
  const { bindBodyPicking, showBodyInfo } = await sourceModule('../src/worlds/picking.ts');
  const previousWindow = globalThis.window;
  globalThis.window = new EventTarget();
  const documentTarget = new EventTarget();
  const canvas = new EventTarget();
  const captures = new Set();
  Object.assign(canvas, {
    style: {}, clientWidth: 800, clientHeight: 600,
    getRootNode: () => documentTarget,
    getBoundingClientRect: () => ({ left: 80, top: 50, width: 800, height: 600, right: 880, bottom: 650 }),
    setPointerCapture: (id) => captures.add(id),
    releasePointerCapture: (id) => captures.delete(id),
  });
  const camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 100);
  camera.position.set(0, 0, 9); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
  const controls = new OrbitControls(camera, canvas);
  const parent = new THREE.Group();
  const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), new THREE.MeshBasicMaterial());
  earth.userData.bodyId = 'earth'; parent.add(earth); parent.position.set(0.7, 0.3, 0);
  const moon = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 20), new THREE.MeshBasicMaterial());
  moon.position.set(-2, 0.5, 0); moon.userData.bodyId = 'moon';
  const behind = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.MeshBasicMaterial());
  behind.position.set(0.7, 0.3, -4); behind.userData.bodyId = 'sun';
  const fields = new Map(['.info-summary', '.body-type', '.body-diameter', '.body-period', '.body-description'].map((key) => [key, { textContent: '' }]));
  const buttons = BODIES.map((body) => Object.assign(new EventTarget(), {
    dataset: { body: body.id }, attributes: {},
    /** 与实际按钮一致记录选中状态。 */
    setAttribute(name, value) { this.attributes[name] = value; },
  }));
  const root = { querySelector: (key) => fields.get(key), querySelectorAll: () => buttons };
  const selected = [];
  const controller = new AbortController();
  bindBodyPicking(root, canvas, camera, [behind, earth, moon], (id) => {
    selected.push(id); showBodyInfo(root, BODIES, id);
  }, controller.signal);
  /** 从实际球面中心投影到带偏移画布中的指针坐标。 */
  function point(body = earth) {
    const ndc = body.getWorldPosition(new THREE.Vector3()).project(camera);
    return { clientX: 80 + (ndc.x + 1) * 400, clientY: 50 + (1 - ndc.y) * 300 };
  }
  /** 派发实际监听器消费的原生事件，不直接调用选中回调。 */
  function pointer(type, values = {}) {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, ...point(), ...values });
    canvas.dispatchEvent(event);
  }
  try { await run({ pointer, point, selected, fields, buttons, earth, parent, moon, controller, canvas }); }
  finally {
    controller.abort(); controls.dispose();
    for (const mesh of [earth, moon, behind]) { mesh.geometry.dispose(); mesh.material.dispose(); }
    globalThis.window = previousWindow;
  }
}

test('天体拾取：带父组位移的球面命中最近天体，真实 OrbitControls 不吞点选，资料和底部按钮一致', async () => {
  await pickingFixture(({ pointer, selected, fields, buttons, parent }) => {
    parent.position.x += 0.2;
    pointer('pointerdown'); pointer('pointerup');
    assert.deepEqual(selected, ['earth']);
    const body = BODIES.find((item) => item.id === 'earth');
    assert.deepEqual([...fields.values()].map((field) => field.textContent), [body.name + ' · ' + body.english, body.type, body.diameter, body.period, body.description]);
    assert.equal(buttons.find((button) => button.dataset.body === 'earth').attributes['aria-pressed'], 'true');
    assert.equal(buttons.find((button) => button.dataset.body === 'sun').attributes['aria-pressed'], 'false');
    const fromRay = [...fields.values()].map((field) => field.textContent);
    buttons.find((button) => button.dataset.body === 'earth').dispatchEvent(new Event('click'));
    assert.deepEqual([...fields.values()].map((field) => field.textContent), fromRay);
    buttons.find((button) => button.dataset.body === 'moon').dispatchEvent(new Event('click'));
    assert.equal(fields.get('.info-summary').textContent, '月球 · Moon');
    assert.equal(buttons.find((button) => button.dataset.body === 'earth').attributes['aria-pressed'], 'false');
  });
});

test('天体拾取：月球离轴投影命中，空白和画布外指针不触发', async () => {
  await pickingFixture(({ pointer, point, moon, selected }) => {
    const target = point(moon);
    pointer('pointerdown', target); pointer('pointerup', target);
    assert.deepEqual(selected, ['moon']);
    for (const point of [{ clientX: 82, clientY: 52 }, { clientX: 0, clientY: 0 }]) {
      pointer('pointerdown', point); pointer('pointerup', point);
    }
    assert.deepEqual(selected, ['moon']);
  });
});

test('天体拾取：拖出再回原位、多指、右键、失焦、取消和丢失捕获均不得误选', async () => {
  for (const mode of ['drag', 'multi', 'right', 'blur', 'pointercancel', 'lostpointercapture']) {
    await pickingFixture(({ pointer, point, selected }) => {
      pointer('pointerdown', mode === 'right' ? { button: 2 } : mode === 'multi' ? { pointerType: 'touch' } : {});
      if (mode === 'drag') {
        pointer('pointermove', { clientX: point().clientX + 15 });
        pointer('pointermove');
      } else if (mode === 'multi') {
        pointer('pointerdown', { pointerId: 2, isPrimary: false, pointerType: 'touch' });
        pointer('pointerup', { pointerId: 2, isPrimary: false, pointerType: 'touch' });
      } else if (mode === 'blur') window.dispatchEvent(new Event('blur'));
      else if (mode !== 'right') pointer(mode);
      pointer('pointerup', mode === 'multi' ? { pointerType: 'touch' } : {});
      assert.deepEqual(selected, [], mode);
    });
  }
});

test('天体拾取：卸载后画布及底部按钮均无遗留选择监听', async () => {
  await pickingFixture(({ controller, pointer, selected, buttons }) => {
    controller.abort();
    pointer('pointerdown'); pointer('pointerup'); buttons[0].dispatchEvent(new Event('click'));
    assert.deepEqual(selected, []);
  });
});

test('地球程序纹理：确定性、海陆分布、地貌色阶、云层厚薄及夜灯掩码', async () => {
  const { sampleEarth, generateEarthMaps } = await sourceModule('../src/worlds/earthTerrain.ts');
  assert.equal(sampleEarth(-140, 0).land, 0);
  assert.equal(sampleEarth(20, 0).land, 1);
  assert.equal(sampleEarth(-60, -5).land, 1);
  assert.equal(sampleEarth(135, -25).land, 1);
  const maps = generateEarthMaps(128, 64);
  assert.deepEqual(maps, generateEarthMaps(128, 64));
  let land = 0, thin = 0, thick = 0, transitions = 0;
  for (let lat = -80; lat <= 80; lat += 4) for (let lon = -180; lon < 180; lon += 4) {
    const sample = sampleEarth(lon, lat);
    land += sample.land;
    thin += sample.clouds > 0.02 && sample.clouds < 0.3 ? 1 : 0;
    thick += sample.clouds > 0.55 ? 1 : 0;
    transitions += sample.land > 0 && sample.land < 1 ? 1 : 0;
    if (sample.land < 0.98) assert.equal(sample.light, 0);
  }
  assert.ok(land / (41 * 90) > 0.2 && land / (41 * 90) < 0.42);
  // 色阶在实际生成的昼面像素上核验，稀疏经纬网只用于海陆及云层覆盖采样。
  const rasterShades = new Set();
  for (let offset = 0; offset < maps.day.length; offset += 4) rasterShades.add(maps.day.slice(offset, offset + 3).join(','));
  assert.ok(rasterShades.size > 1000); assert.ok(thin > 100 && thick > 10 && transitions > 20);
  for (const lat of [-80, -30, 0, 40, 80]) {
    const left = sampleEarth(-180, lat), right = sampleEarth(180, lat);
    assert.ok(Math.abs(left.clouds - right.clouds) < 1e-9);
    assert.ok(Math.abs(left.land - right.land) < 1e-9);
  }
});

test('首帧等待：路由取消立即结束；后台暂停不累计超时，前台超时允许重试', async (context) => {
  const { createFirstFrame, waitForFirstFrame } = await sourceModule('../src/app/firstFrame.ts');
  const previousDocument = globalThis.document;
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  let now = 0;
  context.mock.method(performance, 'now', () => now);
  context.mock.timers.enable({ apis: ['setInterval'] });
  try {
    const first = createFirstFrame(), route = new AbortController();
    const rejected = assert.rejects(waitForFirstFrame(first.ready, route.signal), { name: 'AbortError' });
    route.abort(); await rejected; first.dispose();
    const second = createFirstFrame(), active = new AbortController();
    let settled = false;
    const waiting = waitForFirstFrame(second.ready, active.signal);
    void waiting.then(() => { settled = true; }, () => { settled = true; });
    const timedOut = assert.rejects(waiting, /首帧渲染超时/);
    document.hidden = true; document.dispatchEvent(new Event('visibilitychange')); now = 120000; context.mock.timers.tick(250);
    await Promise.resolve(); assert.equal(settled, false);
    document.hidden = false; document.dispatchEvent(new Event('visibilitychange')); now += 29000; context.mock.timers.tick(250);
    await Promise.resolve(); assert.equal(settled, false);
    now += 1001; context.mock.timers.tick(250); await timedOut;
    second.dispose();
    const retry = createFirstFrame();
    const retried = waitForFirstFrame(retry.ready, new AbortController().signal);
    retry.rendered(true); await retried;
  } finally { globalThis.document = previousDocument; }
});

/** Node 没有 DOM 树：分开捕获/冒泡队列，防止 EventTarget 忽略捕获顺序而掩盖 controls 竞态。 */
class CanvasEventSurface extends EventTarget {
  capturePhase = new EventTarget();
  bubblePhase = new EventTarget();
  /** 与元素一致，捕获监听先于按下时动态注册的冒泡监听。 */
  addEventListener(type, listener, options) {
    const capture = options === true || options?.capture;
    (capture ? this.capturePhase : this.bubblePhase).addEventListener(type, listener, options);
  }
  /** controls 卸载及结束时从相同阶段移除监听。 */
  removeEventListener(type, listener, options) {
    const capture = options === true || options?.capture;
    (capture ? this.capturePhase : this.bubblePhase).removeEventListener(type, listener, options);
  }
  /** 派发同一事件经过两阶段，不直接调用生产回调。 */
  dispatchEvent(event) {
    this.capturePhase.dispatchEvent(event);
    return this.bubblePhase.dispatchEvent(event);
  }
}

/** 复现桌面布局并通过真实控制器派发指针事件。 */
async function desktopPickingFixture(run, pickingModule) {
  const { bindBodyPicking, showBodyInfo } = pickingModule ?? await sourceModule('../src/worlds/picking.ts');
  const previousWindow = globalThis.window;
  globalThis.window = Object.assign(new EventTarget(), { innerWidth: 1920, innerHeight: 1072, devicePixelRatio: 2 });
  const documentTarget = new EventTarget();
  const captures = new Set();
  const rect = { left: 300, top: 85, width: 1600, height: 817, right: 1900, bottom: 902 };
  const canvas = Object.assign(new CanvasEventSurface(), {
    style: {}, clientWidth: rect.width, clientHeight: rect.height, width: 3200, height: 1634,
    getRootNode: () => documentTarget, getBoundingClientRect: () => rect,
    setPointerCapture: (id) => captures.add(id),
    releasePointerCapture: (id) => { captures.delete(id); canvas.pendingLoss = id; },
  });
  const camera = new THREE.PerspectiveCamera(42, rect.width / rect.height, 0.015, 60000);
  camera.position.set(0, 0, 6.2); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  const meshes = [];
  /** 将截图 CSS 球心反投影为世界位置，不通过生产拾取计算事件坐标。 */
  function body(id, x, y, radius, depth) {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 64, 40), new THREE.MeshBasicMaterial());
    const direction = new THREE.Vector3((x - rect.left) / rect.width * 2 - 1, 1 - (y - rect.top) / rect.height * 2, 0.5).unproject(camera).sub(camera.position);
    mesh.position.copy(camera.position).add(direction.multiplyScalar(depth / -direction.z));
    mesh.userData.bodyId = id; meshes.push(mesh); return mesh;
  }
  const earth = body('earth', 1100, 493, 1.15, 6.2);
  const mars = body('mars', 1248, 300, 0.85, 24);
  const jupiter = body('jupiter', 1536, 265, 3.6, 48);
  const behind = body('sun', 1100, 493, 1.15, 10);
  const fields = new Map(['.info-summary', '.body-type', '.body-diameter', '.body-period', '.body-description'].map((key) => [key, { textContent: '' }]));
  const buttons = BODIES.map((body) => Object.assign(new EventTarget(), {
    dataset: { body: body.id }, attributes: {},
    /** 记录生产资料写入对底栏选中状态的修改。 */
    setAttribute(name, value) { this.attributes[name] = value; },
  }));
  const root = { querySelector: (key) => fields.get(key), querySelectorAll: () => buttons };
  const selected = [];
  const controller = new AbortController();
  let starts = 0, ends = 0;
  controls.addEventListener('start', () => { starts++; controls.minDistance = 0.2; });
  controls.addEventListener('end', () => { ends++; });
  bindBodyPicking(root, canvas, camera, [behind, earth, mars, jupiter], (id) => {
    selected.push(id); showBodyInfo(root, BODIES, id);
  }, controller.signal);
  showBodyInfo(root, BODIES, 'earth');
  /** 向画布派发原生 Event，保留指针的 client/page 坐标及真实 controls 消费顺序。 */
  function pointer(type, clientX, clientY) {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX, clientY, pageX: clientX, pageY: clientY });
    canvas.dispatchEvent(event);
    // 浏览器在 pointerup 派发完成后处理隐式捕获释放，不能在 release 调用内同步抢先取消。
    if (canvas.pendingLoss !== undefined) {
      const lost = new Event('lostpointercapture');
      Object.assign(lost, { pointerId: canvas.pendingLoss });
      canvas.pendingLoss = undefined;
      canvas.dispatchEvent(lost);
    }
  }
  /** 逐字段检查资料卡，并要求底栏只有一个目标选中。 */
  function assertSelected(id) {
    const body = BODIES.find((item) => item.id === id);
    assert.deepEqual([...fields.values()].map((field) => field.textContent), [body.name + ' · ' + body.english, body.type, body.diameter, body.period, body.description]);
    assert.deepEqual(buttons.filter((button) => button.attributes['aria-pressed'] === 'true').map((button) => button.dataset.body), [id]);
  }
  try { await run({ pointer, selected, assertSelected, camera, meshes, controls, rect, counts: () => ({ starts, ends }), earth, mars, jupiter }); }
  finally {
    controller.abort(); controls.dispose();
    meshes.forEach((mesh) => { mesh.geometry.dispose(); mesh.material.dispose(); });
    globalThis.window = previousWindow;
  }
}

test('桌面天体事件：偏移画布、DPR 2、火星木星及地球资料同步', async () => {
  await desktopPickingFixture(({ pointer, selected, assertSelected, counts }) => {
    for (const [id, x, y] of [['mars', 1248, 300], ['jupiter', 1536, 265], ['earth', 1100, 493]]) {
      pointer('pointerdown', x, y); pointer('pointerup', x, y);
      assertSelected(id);
    }
    assert.deepEqual(selected, ['mars', 'jupiter', 'earth']);
    assert.deepEqual(counts(), { starts: 3, ends: 3 });
  });
});

test('桌面天体事件：把生产映射变异为 window 或 backing store，完整事件测试必须失败', async () => {
  for (const edit of [
    (s) => s.replace('(clientX - rect.left) / rect.width', 'clientX / window.innerWidth').replace('(clientY - rect.top) / rect.height', 'clientY / window.innerHeight'),
    (s) => s.replace('(clientX - rect.left) / rect.width', '(clientX - rect.left) / canvas.width').replace('(clientY - rect.top) / rect.height', '(clientY - rect.top) / canvas.height'),
  ]) {
    const mutant = await sourceModule('../src/worlds/picking.ts', edit);
    await assert.rejects(desktopPickingFixture(({ pointer, assertSelected }) => {
      pointer('pointerdown', 1248, 300); pointer('pointerup', 1248, 300); assertSelected('mars');
    }, mutant), { name: 'AssertionError' });
  }
});

test('桌面天体事件：真实 controls 拖动不改选', async () => {
  await desktopPickingFixture(({ pointer, selected, assertSelected, camera, counts }) => {
    const before = camera.position.clone();
    pointer('pointerdown', 1248, 300); pointer('pointermove', 1300, 340); pointer('pointerup', 1300, 340);
    assert.ok(camera.position.distanceTo(before) > 0.01);
    assert.deepEqual(selected, []); assertSelected('earth');
    assert.deepEqual(counts(), { starts: 1, ends: 1 });
  });
});

/** 经真实拖动留下 controls 阻尼，再在零指针位移时推进若干实际 update 帧。 */
async function inertiaClick(pickingModule) {
  await desktopPickingFixture(({ pointer, selected, assertSelected, camera, controls, mars, rect }) => {
    pointer('pointerdown', 600, 700); pointer('pointermove', 630, 700); pointer('pointerup', 630, 700);
    assert.deepEqual(selected, []);
    const ndc = mars.getWorldPosition(new THREE.Vector3()).project(camera);
    const x = rect.left + (ndc.x + 1) * rect.width / 2, y = rect.top + (1 - ndc.y) * rect.height / 2;
    assert.ok(x > rect.left && x < rect.right && y > rect.top && y < rect.bottom);
    pointer('pointerdown', x, y);
    for (let frame = 0; frame < 12; frame++) controls.update();
    pointer('pointerup', x, y);
    assertSelected('mars');
  }, pickingModule);
}

test('天体拾取：按下时的可见火星不受 controls 惯性与抬起时机影响；旧抬起拾取会失败', async () => {
  await inertiaClick();
  const oldTiming = await sourceModule('../src/worlds/picking.ts', (s) => s.replace('pressedBody = pick(x, y);', 'pressedBody = undefined;').replace('const id = pressedBody;', 'const id = pick(event.clientX, event.clientY);'));
  await assert.rejects(inertiaClick(oldTiming), { name: 'AssertionError' });
});

test('便利店入场：真实 reveal 在 2 FPS 下按前台五秒结束；旧限幅累加在 30 秒仍不就绪', async () => {
  const { createReveal } = await sourceModule('../src/scene/reveal.ts');
  const { createStoreClock } = await sourceModule('../src/scene/startup.ts');
  const { createFirstFrame } = await sourceModule('../src/app/firstFrame.ts');
  /** 保留真实入场材质替换和恢复，只省略 GPU 绘制。 */
  function entrance() {
    const scene = new THREE.Scene();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    scene.add(mesh);
    return { scene, reveal: createReveal(scene, [{ object: mesh, delay: 0, duration: 1 }]) };
  }
  const current = entrance(), legacy = entrance(), clock = createStoreClock(), first = createFirstFrame();
  let oldTime = 0, completedAt;
  for (let now = 0; now <= 30000; now += 500) {
    const { elapsed, delta } = clock.frame(now);
    assert.ok(delta <= 0.05);
    const revealing = current.reveal.update(elapsed);
    first.rendered(!revealing);
    if (!revealing && completedAt === undefined) completedAt = now;
    oldTime += now ? 0.05 : 0;
    assert.equal(legacy.reveal.update(oldTime), true);
  }
  await first.ready;
  assert.equal(completedAt, 5500); assert.ok(oldTime < 5);
  clock.reset(); assert.equal(clock.frame(180000).elapsed, 30);
  current.reveal.dispose(); legacy.reveal.dispose(); releaseObjects(current.scene); releaseObjects(legacy.scene);
});

test('街角入场：反射纹理不克隆，湿度与时间沿用原材质的动态值', async (context) => {
  const { createReveal } = await sourceModule('../src/scene/reveal.ts');
  const target = new THREE.WebGLRenderTarget(8, 8);
  const uniforms = { tDiffuse: { value: target.texture }, uWetness: { value: 0 }, uTime: { value: 0 } };
  const material = new THREE.ShaderMaterial({ uniforms });
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(), material);
  const scene = new THREE.Scene();
  scene.add(surface);
  const warn = context.mock.method(console, 'warn', () => {});
  const reveal = createReveal(scene, [{ object: surface, delay: 0 }]);
  try {
    assert.equal(warn.mock.callCount(), 0);
    assert.notEqual(surface.material, material);
    assert.equal(surface.material.uniforms.tDiffuse.value, target.texture);
    uniforms.uWetness.value = 1;
    uniforms.uTime.value = 2;
    reveal.update(2);
    assert.equal(surface.material.uniforms.uWetness.value, 1);
    assert.equal(surface.material.uniforms.uTime.value, 2);
    reveal.dispose();
    assert.equal(surface.material, material);
  } finally {
    reveal.dispose();
    releaseObjects(scene);
    target.dispose();
  }
});

test('便利店像素预算：1920×1072 的 DPR 1/1.75/2 均不超过 144 万，窄屏仍保留 DPR 细节', async () => {
  const { storePixelRatio } = await sourceModule('../src/scene/startup.ts');
  for (const dpr of [1, 1.75, 2]) {
    const ratio = storePixelRatio(1920, 1072, dpr, 8192);
    assert.ok(1920 * 1072 * ratio * ratio <= 1600 * 900 + 1e-6);
    assert.ok(ratio <= dpr);
  }
  assert.equal(storePixelRatio(500, 1024, 2, 8192), Math.sqrt(1600 * 900 / (500 * 1024)));
  assert.ok(storePixelRatio(8000, 4000, 2, 1024) * 8000 <= 1024);
});

test('首帧就绪后丢失上下文仍通知失败；旧实例卸载后新实例独立就绪', async () => {
  const { createFirstFrame } = await sourceModule('../src/app/firstFrame.ts');
  const old = createFirstFrame(); old.rendered(true); await old.ready;
  const failure = assert.rejects(old.failure, /上下文丢失/);
  old.fail(new Error('上下文丢失')); await failure; old.dispose();
  const next = createFirstFrame(); next.rendered(true); await next.ready;
});

test('首帧超时：隐藏期间完全不运行定时器，恢复也不能补算；超时详情保留真实阶段', async (context) => {
  const { createFirstFrame, waitForFirstFrame } = await sourceModule('../src/app/firstFrame.ts');
  const previousDocument = globalThis.document;
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  let now = 0;
  context.mock.method(performance, 'now', () => now);
  context.mock.timers.enable({ apis: ['setInterval'] });
  try {
    const first = createFirstFrame();
    const waiting = waitForFirstFrame(first.ready, new AbortController().signal, () => '阶段：等待入场完成；绘制：1605×896');
    const timedOut = assert.rejects(waiting, /首帧渲染超时.*等待入场完成.*1605×896/);
    let settled = false;
    void waiting.then(() => { settled = true; }, () => { settled = true; });
    now = 100; document.hidden = true; document.dispatchEvent(new Event('visibilitychange'));
    now = 120100; document.hidden = false; document.dispatchEvent(new Event('visibilitychange'));
    context.mock.timers.tick(250); await Promise.resolve(); assert.equal(settled, false);
    now += 29900; context.mock.timers.tick(250); await timedOut;
    first.dispose();
  } finally { globalThis.document = previousDocument; }
});

/** 执行真实 createScene 的计时、ready、错误、释放与重试；仅把 GPU 和无关业务装配换成适配器。 */
async function storeSceneFixture(run) {
  const previous = { window: globalThis.window, document: globalThis.document, adapter: globalThis.__storeTestAdapter };
  const canvases = new Set(), renderers = [];
  const doc = Object.assign(new EventTarget(), { hidden: false, body: { append: (canvas) => canvases.add(canvas) } });
  const win = Object.assign(new EventTarget(), { innerWidth: 1920, innerHeight: 1072, devicePixelRatio: 2, matchMedia: () => ({ matches: false }) });
  globalThis.document = doc; globalThis.window = win;
  /** GPU 替身只记录目标尺寸和循环，绝不冒充真实 WebGL 渲染验证。 */
  class Renderer {
    debug = {}; capabilities = { maxTextureSize: 8192, maxSamples: 4 }; shadowMap = {};
    domElement = Object.assign(new CanvasEventSurface(), { setAttribute() {}, remove() { canvases.delete(this); } });
    size = new THREE.Vector2(300, 150); ratio = 1; disposed = false; lost = false; renderCount = 0; loop;
    /** 每次工厂必须创建独立的 renderer 和画布。 */
    constructor() { renderers.push(this); }
    /** 与 renderer 一致记录 DPR。 */
    setPixelRatio(value) { this.ratio = value; }
    /** 返回生产后处理使用的 DPR。 */
    getPixelRatio() { return this.ratio; }
    /** 记录 CSS 尺寸。 */
    setSize(width, height) { this.size.set(width, height); }
    /** 返回物理绘制尺寸，供生产诊断使用。 */
    getDrawingBufferSize(target) { return target.copy(this.size).multiplyScalar(this.ratio).floor(); }
    /** 记录实际循环注册，失败或卸载应为 null。 */
    setAnimationLoop(loop) { this.loop = loop; }
    /** 注入上下文丢失及 GL 错误，执行生产异常分支。 */
    getContext() { return { isContextLost: () => this.lost, getError: () => this.glError ?? 0, NO_ERROR: 0, OUT_OF_MEMORY: 1285, INVALID_FRAMEBUFFER_OPERATION: 1286 }; }
    /** 测试 renderer 的最终释放顺序。 */
    dispose() { this.disposed = true; }
    /** 正常清理先移除 contextlost 监听，再释放旧上下文。 */
    forceContextLoss() { this.lost = true; this.domElement.dispatchEvent(new Event('webglcontextlost')); }
  }
  /** 保留真实各 pass 对象及其资源释放；GPU render 用一次可注入的调用替代。 */
  class Composer {
    passes = []; target;
    /** 接收生产创建的真实 HalfFloat render target。 */
    constructor(renderer, target) { this.renderer = renderer; this.target = target; renderer.target = target; renderer.passes = this.passes; }
    /** 装配原渲染和后处理 pass。 */
    addPass(pass) { this.passes.push(pass); }
    /** 记录目标的像素比。 */
    setPixelRatio(ratio) { this.ratio = ratio; }
    /** 按真实后处理约定调整渲染目标。 */
    setSize(width, height) {
      this.target.setSize(width * this.ratio, height * this.ratio);
      for (const pass of this.passes) pass.setSize(this.target.width, this.target.height);
    }
    /** 仅模拟 GPU 边界，允许测试注入真实抛错路径。 */
    render() {
      if (this.renderer.shaderFailure) this.renderer.debug.onShaderError({ getProgramInfoLog: () => 'program log', getShaderInfoLog: (shader) => shader + ' log' }, {}, 'vertex', 'fragment');
      this.renderer.domElement.completedFrames = ++this.renderer.renderCount;
    }
    /** 显式释放真实目标。 */
    dispose() { this.target.dispose(); }
  }
  /** 只准备真实 reveal 所需的场景节点，不加载业务面板或本地纹理。 */
  function group(scene) { const group = new THREE.Group(); scene.add(group); return group; }
  const adapter = {
    Renderer, EffectComposer: Composer,
    createBase: group,
    /** 保留生产入场所引用的命名节点。 */
    createStore(scene) {
      const root = group(scene);
      for (const name of ['store-signage', 'store-awning', 'ac']) { const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()); mesh.name = name; root.add(mesh); }
      return root;
    },
    createProps: group, createLighting: () => () => {},
    createSecrets: () => ({ update: () => false, activate() {} }),
    createControls: () => ({ target: new THREE.Vector3(), update() {}, dispose() {} }),
    createWetRoad: () => ({ update() {}, dispose() {} }),
    createWeather: () => ({ update() {} }),
    createStoreDoor: () => ({ update: () => false }),
    createObjectInteraction: () => ({ dispose() {} }),
    createInteractionPanel: () => ({ update() {}, dispose() {} }),
    wrapStorePanel: () => ({
      sound: { setMode() {}, cue() {} }, dispose() {},
      /** 记录交给明信片的画布以及此时已完成的帧数。 */
      afterRender(frame) { frame.capturedAt = frame.completedFrames; },
    }),
  };
  globalThis.__storeTestAdapter = adapter;
  const injected = new Set(['EffectComposer', 'createBase', 'createStore', 'createProps', 'createSecrets', 'createControls', 'createLighting', 'createWetRoad', 'createWeather', 'createStoreDoor', 'createObjectInteraction', 'createInteractionPanel', 'wrapStorePanel']);
  const module = await sourceModule('../src/scene/createScene.ts', (source) => {
    let edited = source.replace('new THREE.WebGLRenderer(', 'new globalThis.__storeTestAdapter.Renderer(');
    edited = edited.replace(/import \{ (\w+) \} from '[^']+';/g, (line, name) => {
      if (!injected.has(name)) return line;
      const bridge = 'export const ' + name + ' = globalThis.__storeTestAdapter.' + name + ';';
      return 'import { ' + name + ' } from ' + JSON.stringify('data:text/javascript;base64,' + Buffer.from(bridge).toString('base64')) + ';';
    });
    return edited;
  });
  const settings = { interaction: { weatherMode: 'clear', exploded: false }, camera: { position: [19, 16, 23], target: [0, 1.1, 0] }, reveal: { enabled: true } };
  const instances = [];
  /** 原生产工厂每次返回独立生命周期。 */
  function mount() { const scene = module.createScene(settings); instances.push(scene); return scene; }
  try { await run({ mount, renderers, canvases, doc, win }); }
  finally {
    instances.forEach((scene) => scene.dispose());
    globalThis.window = previous.window; globalThis.document = previous.document; globalThis.__storeTestAdapter = previous.adapter;
  }
}

test('街角像素画：低分辨率最近邻放大、深度描边、缩放、明信片同帧与卸载', async () => {
  const { PixelArtPass } = await sourceModule('../src/scene/pixelArtPass.ts');
  await storeSceneFixture(async ({ mount, renderers, win }) => {
    const scene = mount();
    const renderer = renderers[0];
    const [render, pixels] = renderer.passes;
    assert.equal(render.constructor.name, 'RenderPass');
    assert.ok(pixels instanceof PixelArtPass && pixels === renderer.passes.at(-1));
    const target = renderer.target;
    assert.equal(target.texture.minFilter, THREE.NearestFilter);
    assert.equal(target.texture.magFilter, THREE.NearestFilter);
    assert.ok(target.depthTexture.isDepthTexture);
    assert.equal(pixels.uniforms.depthEdgeStrength.value, 0.22);
    assert.match(pixels.material.fragmentShader, /#include <tonemapping_fragment>/);
    assert.match(pixels.material.fragmentShader, /#include <colorspace_fragment>/);
    // 直接执行通道，确认交换目标后仍从同一帧读取颜色与深度。
    pixels.renderToScreen = true;
    const other = target.clone();
    for (const input of [target, other]) {
      pixels.render({
        /** 确认最终像素直接输出到画布。 */
        setRenderTarget(value) { assert.equal(value, null); },
        /** 仅跳过实际 GPU 绘制。 */
        render() {},
      }, input === target ? other : target, input, 0, false);
      assert.equal(pixels.uniforms.tDiffuse.value, input.texture);
      assert.equal(pixels.uniforms.tDepth.value, input.depthTexture);
    }
    other.dispose();
    // 覆盖宽屏预算、横竖屏、高 DPR 及最小窗口，目标不能降至零。
    for (const [width, height, dpr, pixelSize] of [[1920, 1072, 2, 3], [390, 844, 2, 2], [844, 390, 2, 2], [1366, 768, 1, 2], [1440, 900, 1, 3], [320, 568, 1, 2], [1200, 1200, 1, 4], [1, 1, 1, 2]]) {
      Object.assign(win, { innerWidth: width, innerHeight: height, devicePixelRatio: dpr });
      win.dispatchEvent(new Event('resize'));
      const size = renderer.getDrawingBufferSize(new THREE.Vector2());
      assert.equal(target.width, Math.max(1, Math.round(size.x / pixelSize)));
      assert.equal(target.height, Math.max(1, Math.round(size.y / pixelSize)));
    }
    renderer.loop(0);
    assert.equal(renderer.domElement.capturedAt, 1);
    let released = 0;
    pixels.material.addEventListener('dispose', () => { released++; });
    scene.dispose();
    assert.equal(released, 1);
  });
});

test('完整便利店生产循环：桌面 2 FPS 有效完整首帧在 5.5 秒放行；销毁后重建使用新画布和上下文', async () => {
  await storeSceneFixture(async ({ mount, renderers, canvases }) => {
    const scene = mount(); const renderer = renderers[0];
    let ready = false; void scene.ready.then(() => { ready = true; }, () => {});
    for (let now = 0; now < 5500; now += 500) { renderer.loop(now); await Promise.resolve(); assert.equal(ready, false); }
    renderer.loop(5500); await Promise.resolve(); assert.equal(ready, true); await scene.ready;
    assert.equal(ready, true); assert.match(scene.diagnostics(), /已就绪.*已绘制：12帧/);
    assert.ok(renderer.getDrawingBufferSize(new THREE.Vector2()).lengthSq() > 0);
    assert.ok(renderer.target.width * renderer.target.height <= 1600 * 900 + 1e-6);
    assert.equal(renderer.target.samples, 0);
    scene.dispose(); scene.dispose();
    assert.equal(renderer.loop, null); assert.equal(renderer.disposed, true); assert.equal(renderer.lost, true); assert.equal(canvases.size, 0);
    const retry = mount(); const next = renderers[1];
    assert.notEqual(next, renderer); assert.notEqual(next.domElement, renderer.domElement); assert.equal(next.lost, false);
    for (let now = 0; now <= 5500; now += 500) next.loop(now);
    await retry.ready; assert.equal(canvases.size, 1);
  });
});

test('完整便利店生产错误：编译异常或 contextlost 立即终止等待，后台恢复不能重启失败循环，重试能完成', async () => {
  for (const mode of ['shader', 'context', 'memory', 'framebuffer']) {
    await storeSceneFixture(async ({ mount, renderers, doc }) => {
      const scene = mount(), renderer = renderers[0];
      const failed = assert.rejects(scene.ready, { shader: /着色器编译失败.*program log.*vertex log.*fragment log/, context: /上下文丢失/, memory: /显存分配失败.*0x505/, framebuffer: /帧缓冲不完整.*0x506/ }[mode]);
      if (mode === 'shader') {
        renderer.shaderFailure = true; renderer.loop(0);
      } else if (mode === 'context') { renderer.lost = true; renderer.domElement.dispatchEvent(new Event('webglcontextlost')); }
      else { renderer.glError = mode === 'memory' ? 1285 : 1286; renderer.loop(0); }
      await failed; assert.equal(renderer.loop, null);
      doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange'));
      doc.hidden = false; doc.dispatchEvent(new Event('visibilitychange')); assert.equal(renderer.loop, null);
      scene.dispose();
      const retry = mount(), next = renderers[1];
      for (let now = 0; now <= 5500; now += 500) next.loop(now);
      await retry.ready; assert.equal(next.disposed, false);
    });
  }
});

/** 执行宇宙生产挂载；仅替换 GPU 和 Node 缺少的 DOM，控制器、模型与点选保持真实。 */
async function solarSceneFixture(run, search = '', editPicking) {
  const previous = { window: globalThis.window, document: globalThis.document, matchMedia: globalThis.matchMedia, runtime: globalThis.__galaxyTestRuntime };
  const fields = new Map();
  /** 记录控件属性，不在夹具内实现点选。 */
  function element(dataset = {}) {
    return Object.assign(new EventTarget(), { dataset, style: {}, attributes: {}, textContent: '', disabled: false, hidden: false, children: [],
      /** 记录生产属性写入。 */
      setAttribute(name, value) { this.attributes[name] = value; },
      /** 记录可选诊断节点挂载。 */
      append(child) { this.children.push(child); },
      /** 记录卸载结果。 */
      remove() { this.removed = true; },
    });
  }
  const buttons = BODIES.map((body) => element({ body: body.id }));
  const scales = ['earth', 'solar', 'galaxy'].map((scale) => element({ scale }));
  for (const key of ['.galaxy-shell', '.sound-toggle', '.earth-landing', '.galaxy-viewport', '.body-info details', '.flight-status', '.pause-time', '.toggle-orbits', '.time-speed', '.galaxy-help', '.toggle-help', '.cancel-flight', '.focus-body', '.info-summary', '.body-type', '.body-diameter', '.body-period', '.body-description']) fields.set(key, element());
  const root = { innerHTML: '', querySelector: (key) => fields.get(key), querySelectorAll: (key) => key === '[data-body]' ? buttons : scales };
  const doc = new EventTarget();
  doc.createElement = () => Object.assign(element(), { getContext: () => null });
  globalThis.window = Object.assign(new EventTarget(), { innerWidth: 1920, innerHeight: 1072, devicePixelRatio: 2, location: { search } });
  globalThis.document = doc;
  globalThis.matchMedia = () => Object.assign(new EventTarget(), { matches: false });
  const rect = { left: 300, top: 85, width: 1600, height: 817, right: 1900, bottom: 902 };
  const captures = new Set();
  const canvas = Object.assign(new CanvasEventSurface(), {
    style: {}, clientWidth: rect.width, clientHeight: rect.height, width: 3200, height: 1634,
    getRootNode: () => doc, getBoundingClientRect: () => rect, setAttribute() {},
    setPointerCapture: (id) => captures.add(id),
    releasePointerCapture: (id) => { if (captures.delete(id)) canvas.pendingLoss = id; },
  });
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(42, rect.width / rect.height, 0.015, 60000);
  const abort = new AbortController();
  let update;
  const runtime = { scene, camera, renderer: { domElement: canvas }, signal: abort.signal, reduced: matchMedia(), ready: Promise.resolve(),
    start(callback) { update = callback; },
    dispose() { abort.abort(); releaseObjects(scene); },
  };
  globalThis.__galaxyTestRuntime = () => runtime;
  const pickingUrl = editPicking ? await sourceModuleUrl(new URL('../src/worlds/picking.ts', import.meta.url), editPicking(await readFile(new URL('../src/worlds/picking.ts', import.meta.url), 'utf8'))) : undefined;
  const { mount } = await sourceModule('../src/worlds/galaxy.ts', (s) => {
    const injected = s.replace("import { createRuntime } from './runtime';", 'const createRuntime = (...args) => globalThis.__galaxyTestRuntime(...args);');
    return pickingUrl ? injected.replace("from './picking';", 'from ' + JSON.stringify(pickingUrl) + ';') : injected;
  });
  const mounted = mount(root);
  /** 推进真实模拟及渲染前矩阵更新，不冒充 GPU 验证。 */
  function frames(count = 30) { for (let i = 0; i < count; i++) { update(0.05); scene.updateMatrixWorld(true); camera.updateMatrixWorld(true); } }
  /** 从生产球心投影事件坐标，不调用生产拾取生成坐标。 */
  function point(id) {
    let surface;
    scene.traverse((object) => { if (object.userData.bodyId === id) surface = object; });
    const ndc = surface.getWorldPosition(new THREE.Vector3()).project(camera);
    assert.ok(Math.abs(ndc.x) < 1 && Math.abs(ndc.y) < 1, id + ' 必须在画布内');
    return { clientX: rect.left + (ndc.x + 1) * rect.width / 2, clientY: rect.top + (1 - ndc.y) * rect.height / 2 };
  }
  /** 派发真实绑定的捕获与冒泡阶段，随后释放指针捕获。 */
  function pointer(type, position, extra = {}) {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, screenX: position.clientX + 10, screenY: position.clientY + 90, ...position, pageX: position.clientX, pageY: position.clientY, ...extra });
    canvas.dispatchEvent(event);
    if (canvas.pendingLoss !== undefined) {
      const lost = new Event('lostpointercapture'); Object.assign(lost, { pointerId: canvas.pendingLoss });
      canvas.pendingLoss = undefined; canvas.dispatchEvent(lost);
    }
  }
  /** 检查资料和底栏唯一选中状态，不能只检查回调。 */
  function assertSelected(id) {
    const body = BODIES.find((item) => item.id === id);
    assert.equal(fields.get('.info-summary').textContent, body.name + ' · ' + body.english);
    assert.deepEqual(buttons.filter((button) => button.attributes['aria-pressed'] === 'true').map((button) => button.dataset.body), [id]);
  }
  /** 由预设得到太阳系方向，再缩近到截图约 170px 的日盘；天体时间暂停。 */
  function solar() {
    scales[1].dispatchEvent(new Event('click')); frames();
    camera.position.multiplyScalar(0.21); frames(1);
    assert.ok(6 / camera.position.length() * rect.height / (2 * Math.tan(THREE.MathUtils.degToRad(21))) > 80, '太阳日盘半径须大于 80 CSS px');
    assert.equal(fields.get('.pause-time').textContent, '继续'); point('earth'); point('mars');
  }
  try {
    fields.get('.pause-time').dispatchEvent(new Event('click'));
    solar(); assertSelected('earth');
    await run({ pointer, point, frames, fields, buttons, scales, camera, solar, assertSelected, canvas, scene });
  } finally {
    mounted.dispose();
    globalThis.window = previous.window; globalThis.document = previous.document; globalThis.matchMedia = previous.matchMedia; globalThis.__galaxyTestRuntime = previous.runtime;
  }
}

test('solar mount: 暂停地球后点太阳、火星和地球同步资料与底栏', async () => {
  await solarSceneFixture(({ pointer, point, frames, solar, assertSelected, buttons, fields }) => {
    for (const id of ['sun', 'mars', 'earth']) {
      solar();
      // 启动地球追踪但不推进飞行，使按下必须执行生产接管路径。
      buttons.find((button) => button.dataset.body === 'earth').dispatchEvent(new Event('click'));
      const position = point(id);
      pointer('pointerdown', position); frames(1);
      assert.match(fields.get('.flight-status').textContent, /已由你接管镜头/);
      pointer('pointerup', { clientX: position.clientX + 0.2, clientY: position.clientY + 0.2 });
      assertSelected(id);
    }
  });
});

/** 模拟先前指针的迟到捕获释放事件；不伪称浏览器已观测到该序列。 */
async function unrelatedTermination(editPicking) {
  await solarSceneFixture(({ pointer, point, frames, solar, buttons, assertSelected, fields }) => {
    for (const id of ['sun', 'mars']) {
      solar();
      buttons.find((button) => button.dataset.body === 'earth').dispatchEvent(new Event('click'));
      const position = point(id);
      pointer('pointerdown', position);
      assert.match(fields.get('.flight-status').textContent, /已由你接管镜头/);
      pointer('lostpointercapture', position, { pointerId: 7 });
      frames(1); pointer('pointerup', position);
      assertSelected(id);
    }
  }, '', editPicking);
}

test('solar capture: 其他指针的捕获释放不能取消当前太阳或火星单击，旧取消逻辑必须失败', async () => {
  await unrelatedTermination();
  await assert.rejects(unrelatedTermination((s) => s.replaceAll('if (pointerId === event.pointerId) reject(', 'if (true) reject(')), { name: 'AssertionError' });
});

test('solar debug: 显式开关记录真实按下抬起、接管及提交，正常捕获释放不改写结果', async () => {
  await solarSceneFixture(({ pointer, point, fields, assertSelected, buttons }) => {
    const overlay = fields.get('.galaxy-shell').children[0];
    assert.equal(overlay.className, 'galaxy-pick-debug');
    buttons.find((button) => button.dataset.body === 'earth').dispatchEvent(new Event('click'));
    const position = point('sun');
    pointer('pointerdown', position); pointer('pointerup', position);
    assertSelected('sun');
    const data = JSON.parse(overlay.textContent.slice(overlay.textContent.indexOf('\n') + 1));
    assert.equal(data.pointerdown.bodyId, 'sun'); assert.equal(data.pointerup.bodyId, 'sun');
    assert.deepEqual(data.pointerdown.canvas, { left: 300, top: 85, width: 1600, height: 817 });
    assert.ok(Math.abs(data.pointerdown.ndc[0]) < 1e-8 && Math.abs(data.pointerdown.ndc[1]) < 1e-8);
    assert.deepEqual(data.pointerdown.client, [position.clientX, position.clientY]);
    assert.deepEqual(data.pointerdown.screen, [position.clientX + 10, position.clientY + 90]);
    assert.equal(data.committed, true); assert.equal(data.reason, 'committed');
    assert.equal(data.selected, 'sun'); assert.equal(data.paused, true); assert.equal(data.cameraTakenOver, true);
    assert.equal(overlay.tabIndex, 0);
  }, '?debug=pick');
});

test('solar rejection: 拖拽、真实取消、捕获丢失、非主指针和按钮拒绝有明确诊断', async () => {
  await solarSceneFixture(({ pointer, point, fields, solar, assertSelected, buttons, camera, scene }) => {
    const overlay = fields.get('.galaxy-shell').children[0];
    for (const mode of ['drag', 'cancel', 'lostcapture', 'non-primary', 'button', 'target-hidden', 'multiple-pointers', 'outside-canvas', 'down-miss']) {
      solar();
      buttons.find((button) => button.dataset.body === 'earth').dispatchEvent(new Event('click'));
      const position = mode === 'down-miss' ? { clientX: 305, clientY: 890 } : point('sun');
      const before = camera.position.clone();
      pointer('pointerdown', position, mode === 'non-primary' ? { isPrimary: false } : mode === 'button' ? { button: 2 } : mode === 'multiple-pointers' ? { pointerType: 'touch' } : {});
      let hidden;
      if (mode === 'drag') pointer('pointermove', { clientX: position.clientX + 25, clientY: position.clientY + 10 });
      if (mode === 'cancel') pointer('pointercancel', position);
      if (mode === 'lostcapture') pointer('lostpointercapture', position);
      if (mode === 'multiple-pointers') {
        pointer('pointerdown', position, { pointerId: 2, isPrimary: false, pointerType: 'touch' });
        pointer('pointerup', position, { pointerId: 2, isPrimary: false, pointerType: 'touch' });
      }
      if (mode === 'target-hidden') scene.traverse((object) => { if (object.userData.bodyId === 'sun') { hidden = object.parent; hidden.visible = false; } });
      pointer('pointerup', mode === 'outside-canvas' ? { clientX: 1950, clientY: position.clientY } : position, mode === 'multiple-pointers' ? { pointerType: 'touch' } : {});
      if (hidden) hidden.visible = true;
      assertSelected('earth');
      const data = JSON.parse(overlay.textContent.slice(overlay.textContent.indexOf('\n') + 1));
      assert.equal(data.committed, false, mode);
      assert.equal(data.reason, mode === 'drag' ? 'movement-over-6px (controls-drag)' : mode, mode);
      if (mode === 'drag') {
        assert.ok(camera.position.distanceTo(before) > 0.01);
        assert.match(fields.get('.flight-status').textContent, /已由你接管镜头/);
      }
    }
  }, '?debug=pick');
});

test('solar debug default: 无开关及其他值均不挂载诊断节点', async () => {
  for (const search of ['', '?debug=other']) {
    await solarSceneFixture(({ fields }) => assert.equal(fields.get('.galaxy-shell').children.length, 0), search);
  }
});

/** 使用真实材质与纹理，只替代图片 I/O 和 canvas 像素接收面。 */
async function bodyAssetFixture(context, run) {
  const previous = { document: globalThis.document, ImageData: globalThis.ImageData };
  globalThis.ImageData = class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
  const pixels = { putImageData() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {},
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    createRadialGradient: () => ({ addColorStop() {} }),
  };
  globalThis.document = { createElement: () => ({ getContext: () => pixels }) };
  const requests = [], models = [], abort = new AbortController();
  context.mock.method(THREE.TextureLoader.prototype, 'load', (url, success, progress, failure) => {
    const texture = new THREE.Texture(); requests.push({ url, texture, success, failure }); return texture;
  });
  const { createPlanet } = await sourceModule('../src/worlds/planet.ts');
  /** 统一追踪夹具中的生产天体，清理时按真实场景所有权回收。 */
  function planet(id, eager = true) {
    const model = createPlanet(BODIES.find((body) => body.id === id), abort.signal, eager); models.push(model); return model;
  }
  try { await run({ planet, requests, abort }); }
  finally { abort.abort(); models.forEach((model) => releaseObjects(model.root)); Object.assign(globalThis, previous); }
}

test('本地贴图：完整许可、2K web 文件白名单和 8 MB 预算，无生产 TIFF', async () => {
  const folder = new URL('../public/textures/bodies/', import.meta.url);
  const expected = ['earth_day.jpg', 'earth_night.jpg', 'earth_clouds.jpg', 'earth_normal.png', 'earth_specular.png',
    'mercury.jpg', 'venus.jpg', 'mars.jpg', 'jupiter.jpg', 'saturn.jpg', 'saturn_ring.png', 'uranus.jpg', 'neptune.jpg', 'moon.jpg', 'sun.jpg', 'SOURCES.txt'];
  assert.deepEqual((await readdir(folder)).sort(), expected.sort());
  const sizes = await Promise.all(expected.map((name) => stat(new URL(name, folder))));
  assert.ok(sizes.every((file) => file.size > 0));
  assert.ok(sizes.reduce((sum, file) => sum + file.size, 0) < 8 * 1024 * 1024);
  const source = await readFile(new URL('SOURCES.txt', folder), 'utf8');
  assert.ok(source.includes('Solar System Scope / INOVE')); assert.ok(source.includes('creativecommons.org/licenses/by/4.0/'));
  const { bodyTextureUrl } = await sourceModule('../src/worlds/bodyTextures.ts');
  assert.equal(bodyTextureUrl('earth_day.jpg'), '/textures/bodies/earth_day.jpg');
  const subpath = await sourceModule('../src/worlds/bodyTextures.ts', (s) => s.replace('import.meta.env?.BASE_URL', "({ BASE_URL: '/preview/' }).BASE_URL"));
  assert.equal(subpath.bodyTextureUrl('earth_day.jpg'), '/preview/textures/bodies/earth_day.jpg');
});

test('地球贴图失败：五张图独立失败仍保留 earthTerrain 昼夜云层及可拾取表面', async (context) => {
  await bodyAssetFixture(context, ({ planet, requests }) => {
    const earth = planet('earth'), uniforms = earth.surface.material.uniforms;
    const day = uniforms.uDay.value, night = uniforms.uNight.value;
    const clouds = earth.root.children.find((child) => child.material?.uniforms?.uClouds);
    const cloudMap = clouds.material.uniforms.uClouds.value;
    assert.ok(earth.surface.material instanceof THREE.ShaderMaterial);
    assert.ok(day.isCanvasTexture && night.isCanvasTexture && cloudMap.isCanvasTexture);
    assert.equal(requests.length, 5);
    requests.forEach((request) => request.failure(new Error('offline')));
    assert.equal(uniforms.uDay.value, day); assert.equal(uniforms.uNight.value, night);
    assert.equal(clouds.material.uniforms.uClouds.value, cloudMap);
    assert.equal(uniforms.uHasNormal.value, 0); assert.equal(uniforms.uHasSpecular.value, 0);
    assert.equal(earth.surface.userData.bodyId, 'earth');
    assert.ok(earth.surface.geometry.parameters.widthSegments >= 64);
    const atmosphere = earth.root.children.find((child) => child.material?.side === THREE.BackSide);
    assert.ok(atmosphere.geometry.parameters.radius > BODIES[3].radius * 1.03);
    assert.equal(atmosphere.material.depthWrite, false);
    earth.update(4, new THREE.Vector3(-1, 0, 0));
    assert.equal(clouds.material.uniforms.uTime.value, 4);
    assert.equal(clouds.rotation.y, earth.surface.rotation.y);
    assert.equal(uniforms.uSunDirection.value.x, -1);
  });
});

test('贴图成功与失败混合：色彩空间、海洋与法线开关、材质替换和移动端同路', async (context) => {
  await bodyAssetFixture(context, ({ planet, requests }) => {
    const earth = planet('earth'), uniforms = earth.surface.material.uniforms;
    const day = requests.find((r) => r.url.endsWith('earth_day.jpg'));
    const normal = requests.find((r) => r.url.endsWith('earth_normal.png'));
    const specular = requests.find((r) => r.url.endsWith('earth_specular.png'));
    const clouds = requests.find((r) => r.url.endsWith('earth_clouds.jpg'));
    for (const request of requests) {
      assert.equal(request.texture.anisotropy, 8);
      assert.equal(request.texture.colorSpace, /_(day|night).jpg$/.test(request.url) ? THREE.SRGBColorSpace : THREE.NoColorSpace);
    }
    day.success(day.texture); normal.success(normal.texture); clouds.success(clouds.texture); specular.failure(new Error('404'));
    assert.equal(uniforms.uDay.value, day.texture); assert.equal(uniforms.uNormal.value, normal.texture);
    assert.equal(uniforms.uHasNormal.value, 1); assert.equal(uniforms.uHasSpecular.value, 0);
    specular.success(specular.texture);
    assert.equal(uniforms.uSpecular.value, specular.texture); assert.equal(uniforms.uHasSpecular.value, 1);
    assert.equal(earth.root.children.find((c) => c.material?.uniforms?.uClouds).material.uniforms.uFallback.value, 0);
    const moon = planet('moon'), moonRequest = requests.at(-1); moonRequest.success(moonRequest.texture);
    assert.equal(moon.surface.material.bumpMap, moonRequest.texture); assert.equal(moon.surface.material.roughness, 1);
    const sun = planet('sun'), sunRequest = requests.at(-1); sunRequest.success(sunRequest.texture);
    assert.equal(sun.surface.material.emissiveMap, sunRequest.texture);
    assert.equal(sun.root.children.filter((c) => c.material?.blending === THREE.AdditiveBlending).length, 3);
  });
});

test('非地球按需：重复触发只请求一次，岩石、气态行星与土星环均保留 canvas 降级', async (context) => {
  await bodyAssetFixture(context, ({ planet, requests }) => {
    const mars = planet('mars', false), fallback = mars.surface.material.map;
    assert.equal(requests.length, 0); assert.ok(fallback.isCanvasTexture);
    mars.loadTextures(); mars.loadTextures(); assert.equal(requests.length, 1);
    requests[0].failure(new Error('offline')); assert.equal(mars.surface.material.map, fallback);
    const jupiter = planet('jupiter'), gasFallback = jupiter.surface.material.map;
    requests.at(-1).failure(new Error('offline')); assert.ok(gasFallback.isCanvasTexture);
    const saturn = planet('saturn'), ringRequest = requests.at(-1);
    assert.ok(ringRequest.url.endsWith('saturn_ring.png'));
    ringRequest.success(ringRequest.texture);
    const rings = saturn.root.children.find((c) => c.isGroup).children;
    assert.equal(rings.length, 3);
    assert.ok(rings.every((ring) => ring.material.map === ringRequest.texture && ring.material.transparent && !ring.material.depthWrite));
    assert.ok(rings[1].geometry.parameters.innerRadius > rings[0].geometry.parameters.outerRadius);
    // 环图 alpha 随 map 被标准着色器采样，UV 按半径连续铺开。
    const uv = rings[0].geometry.getAttribute('uv'); assert.ok(uv.getX(0) < uv.getX(161));
  });
});

test('异步资源：完成、失败、未完成及被替换贴图均只释放一次，卸载后迟到不能改材质', async (context) => {
  await bodyAssetFixture(context, ({ planet, requests, abort }) => {
    const earth = planet('earth'), uniforms = earth.surface.material.uniforms;
    requests[0].success(requests[0].texture); requests[1].failure(new Error('offline'));
    const resources = new Set(earth.root.userData.ownedTextures);
    earth.root.traverse((object) => { if (object.geometry) resources.add(object.geometry); if (object.material) resources.add(object.material); });
    const disposed = new Map(); resources.forEach((resource) => resource.addEventListener('dispose', () => disposed.set(resource, (disposed.get(resource) ?? 0) + 1)));
    const day = uniforms.uDay.value; abort.abort(); releaseObjects(earth.root);
    assert.equal(disposed.size, resources.size); assert.ok([...disposed.values()].every((count) => count === 1));
    requests.forEach((request) => request.success(request.texture));
    assert.equal(uniforms.uDay.value, day); assert.equal(uniforms.uHasNormal.value, 0);
    const before = requests.length; earth.loadTextures(); assert.equal(requests.length, before);
    // 夹具二次清理前移除资源，保持与 SceneSlot 的一次所有权释放一致。
    earth.root.clear(); earth.root.userData.ownedTextures.clear();
  });
});

test('多层银河：连续尺度淡入、软点预算及全部几何材质可释放', async () => {
  const { createGalaxyField } = await sourceModule('../src/worlds/galaxyField.ts');
  for (const mobile of [false, true]) {
    const field = createGalaxyField(mobile), camera = new THREE.PerspectiveCamera();
    const stars = field.root.getObjectByName('galaxy-stars');
    const disk = field.root.getObjectByName('galaxy-density-dust-hii'), bulge = field.root.getObjectByName('galaxy-bulge');
    const sky = field.root.getObjectByName('deep-sky');
    assert.equal(stars.geometry.getAttribute('position').count, galaxyStarBudget(mobile));
    assert.ok(disk && bulge && sky); assert.equal(disk.material.depthWrite, false);
    let previous = -1;
    for (const distance of [30, 200, 500, 2000, 6500, 17500]) {
      camera.position.set(0, distance, 0); field.update(camera, 900);
      const fade = disk.material.uniforms.uFade.value; assert.ok(fade >= previous); previous = fade;
      assert.equal(bulge.material.uniforms.uFade.value, fade);
      assert.deepEqual(sky.position, camera.position);
      assert.ok(stars.material.uniforms.uFade.value > 0);
    }
    const resources = new Set(); field.root.traverse((o) => { if (o.geometry) resources.add(o.geometry); if (o.material) resources.add(o.material); });
    let disposed = 0; resources.forEach((resource) => resource.addEventListener('dispose', () => disposed++));
    releaseObjects(field.root); assert.equal(disposed, resources.size);
  }
});

test('新 shader 契约：所有层接入 Three 对数深度，GLSL include 均存在，HUD 保留降低透明度回退', async () => {
  const shaders = await sourceModule('../src/worlds/earthShaders.ts');
  for (const [name, shader] of Object.entries(shaders)) {
    assert.match(shader, name === 'bodyVertex' ? /#include <logdepthbuf_vertex>/ : /#include <logdepthbuf_fragment>/);
    for (const [, chunk] of shader.matchAll(/#include <(\w+)>/g)) assert.ok(THREE.ShaderChunk[chunk], chunk);
  }
  const css = await readFile(new URL('../src/worlds/worlds.css', import.meta.url), 'utf8');
  assert.match(css, /prefers-reduced-transparency: reduce/); assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /backdrop-filter: none/); assert.match(css, /:focus-visible/);
});

test('银河到街角：夜面近景才出现降落，接管中断后不跳转，完成才走原路由', async () => {
  await solarSceneFixture(({ fields, frames, camera, scene }) => {
    const button = fields.get('.earth-landing');
    assert.equal(button.textContent, '飞向夜面');
    button.dispatchEvent(new Event('click'));
    frames();
    assert.equal(button.textContent, '降落街角');
    let center;
    scene.traverse((mesh) => { if (mesh.userData.bodyId === 'earth') center = mesh.getWorldPosition(new THREE.Vector3()); });
    const offset = camera.position.clone().sub(center);
    assert.ok(offset.dot(center) > 0 && offset.length() < 3);
    button.dispatchEvent(new Event('click'));
    frames(3);
    fields.get('.cancel-flight').dispatchEvent(new Event('click'));
    frames();
    assert.equal(window.location.hash, undefined);
    button.dispatchEvent(new Event('click'));
    frames();
    assert.equal(window.location.hash, '#/store');
    assert.ok(camera.position.distanceTo(center) < offset.length());
  });
});

test('街角入场：离线、旧雨水开关和四种服务器天气都开晴，保存样式不覆盖天气', async () => {
  const { loadSceneSettings, interactionSnapshot } = await sourceModule('../src/scene/settings.ts');
  const previous = { window: globalThis.window, fetch: globalThis.fetch };
  globalThis.window = { setTimeout, clearTimeout };
  try {
    for (const mode of ['offline', 'legacy', 'rain', 'thunderstorm', 'windy', 'clear']) {
      const data = { version: 1, styles: { bike: 2 }, exploded: true, rainEnabled: true };
      if (mode !== 'legacy') data.weatherMode = mode;
      globalThis.fetch = async (url, init) => {
        assert.equal(init.method, undefined);
        return { ok: mode !== 'offline', json: async () => url === '/api/settings' ? { interaction: data } : [] };
      };
      const loaded = await loadSceneSettings(new AbortController().signal);
      assert.equal(loaded.interaction.weatherMode, 'clear');
      assert.equal(loaded.interaction.rainEnabled, false);
      assert.equal(loaded.interaction.exploded, false);
      if (mode === 'offline') continue;
      assert.equal(loaded.interaction.styles.bike, 2);
      // 即使调用方传入旧状态，保存端也要独立清除它。
      loaded.interaction.exploded = true;
      const snapshot = interactionSnapshot(loaded);
      assert.equal(snapshot.exploded, false);
      assert.equal(snapshot.weatherMode, mode === 'legacy' ? 'rain' : mode);
      assert.equal(snapshot.rainEnabled, !['windy', 'clear'].includes(mode));
    }
  } finally { Object.assign(globalThis, previous); }
});

test('街角天气：雨丝、涟漪、闪电和飘叶随模式切换，晴天清空效果', async () => {
  const { createWeather } = await sourceModule('../src/scene/weather.ts');
  const previous = globalThis.window;
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  const root = new THREE.Group();
  try {
    const weather = createWeather(root, () => {});
    const rain = root.children.find((item) => item.isLineSegments);
    const ripples = root.children.find((item) => item.geometry?.type === 'RingGeometry');
    const leaves = root.children.find((item) => item.geometry?.type === 'ShapeGeometry');
    const flash = root.children.find((item) => item.isDirectionalLight);
    for (const mode of ['clear', 'rain', 'thunderstorm', 'windy', 'clear']) {
      weather.setMode(mode);
      weather.update(1);
      const wet = mode === 'rain' || mode === 'thunderstorm';
      assert.equal(rain.visible, wet);
      assert.equal(ripples.visible, wet);
      assert.equal(leaves.visible, mode === 'windy');
      assert.equal(flash.visible, mode === 'thunderstorm');
    }
  } finally {
    globalThis.window = previous;
    releaseObjects(root);
  }
});

test('明信片：复制完整帧，按本地日期署名，卸载中的编码不下载', async (context) => {
  const { savePostcard } = await sourceModule('../src/scene/postcard.ts');
  const previous = { window: globalThis.window, document: globalThis.document };
  const frame = { width: 1600, height: 900 };
  const labels = [], copies = [], downloads = [];
  const ctx = { drawImage: (...args) => copies.push(args), fillText: (text) => labels.push(text), translate() {}, fillRect() {} };
  const canvas = { getContext: () => ctx, toBlob: (done, type) => done(new Blob([], { type })) };
  const link = { click() { downloads.push(this.download); } };
  globalThis.document = { createElement: (name) => name === 'canvas' ? canvas : link };
  globalThis.window = { setTimeout: (callback) => callback() };
  const revoke = context.mock.method(URL, 'revokeObjectURL');
  try {
    const controller = new AbortController();
    await savePostcard(frame, controller.signal, new Date(2026, 0, 3, 0, 1));
    assert.deepEqual(copies, [[frame, 0, 0]]);
    assert.equal(canvas.width, 1600);
    assert.equal(canvas.height, 900);
    assert.equal(labels[0], '街角便利店');
    assert.match(labels[1], /2026-01-03/);
    const pending = savePostcard(frame, controller.signal);
    controller.abort();
    await pending;
    assert.deepEqual(downloads, ['街角便利店-2026-01-03.png']);
    assert.equal(revoke.mock.callCount(), 1);
  } finally { Object.assign(globalThis, previous); }
});

test('街角实景：晴天空、猫、拖拽防误触、点选样式、掉罐、静音车铃、普通悬停与开门共存', async () => {
  const previous = { window: globalThis.window, document: globalThis.document };
  const win = Object.assign(new EventTarget(), { innerWidth: 1600, innerHeight: 900, matchMedia: () => ({ matches: true }), clearTimeout });
  globalThis.window = win;
  const fields = new Map();
  const sky = [];
  const ctx = { fillRect() {}, fillText() {}, beginPath() {}, fill() {}, stroke() {}, strokeRect() {}, save() {}, restore() {}, scale() {}, translate() {}, moveTo() {},
    arc: () => sky.push('sun'), ellipse: () => sky.push('cloud'), createLinearGradient: () => ({ addColorStop: (_, color) => sky.push(color) }) };
  /** 仅替代 HTML 节点与像素绘制，点选仍由生产面板和三维模型计算。 */
  function element() {
    return Object.assign(new EventTarget(), { children: [], style: {}, offsetWidth: 90, offsetHeight: 24, append(child) { this.children.push(child); }, setAttribute() {}, remove() {},
      getContext: () => ctx, getBoundingClientRect: () => ({ left: 1800, right: 1900, top: 0, bottom: 900 }),
      querySelector(key) { if (!fields.has(key)) fields.set(key, element()); return fields.get(key); } });
  }
  globalThis.document = { createElement: element, body: element() };
  const scene = new THREE.Scene();
  try {
    const { createLighting, daylight } = await sourceModule('../src/scene/lighting.ts');
    const { createProps } = await sourceModule('../src/objects/props.ts');
    const { createStore } = await sourceModule('../src/objects/store.ts');
    const { createBase } = await sourceModule('../src/objects/base.ts');
    const { DEFAULT_OBJECTS } = await sourceModule('../src/objects/catalog.ts');
    const { createObjectInteraction } = await sourceModule('../src/scene/interaction.ts');
    const { createInteractionPanel } = await sourceModule('../src/scene/interactionPanel.ts');
    const { createSecrets } = await sourceModule('../src/scene/secrets.ts');
    const { createStoreDoor } = await sourceModule('../src/scene/storeDoor.ts');
    const { interactionSnapshot } = await sourceModule('../src/scene/settings.ts');
    createBase(scene);
    const store = createStore(scene), props = createProps(scene);
    const lighting = createLighting(scene);
    sky.length = 0;
    lighting('clear', 16 / 9);
    assert.ok(scene.background.isCanvasTexture);
    assert.equal(scene.background.minFilter, THREE.NearestFilter);
    assert.equal(scene.background.magFilter, THREE.NearestFilter);
    assert.equal(scene.fog, null);
    assert.ok(['sun', 'cloud', '#65b4ed'].every((key) => sky.includes(key)));
    assert.notEqual(daylight(7).horizon, daylight(18).horizon);
    lighting('rain', 16 / 9);
    assert.ok(scene.background.isColor);
    lighting('clear', 9 / 16);
    assert.ok(scene.background.image.width < scene.background.image.height);
    const settings = { objects: DEFAULT_OBJECTS, savedWeather: 'rain', interaction: { styles: {}, exploded: false, weatherMode: 'clear' } };
    // 验证天气和路面无需额外的展示开关即可同步。
    let mode, wet;
    const model = createObjectInteraction(scene, settings, { setMode: (value) => { mode = value; } }, { setWetness: (value) => { wet = value; } });
    assert.deepEqual([mode, wet], ['clear', false]);
    const secrets = createSecrets(store, props, false);
    const cat = scene.getObjectByName('awning-cat'), can = scene.getObjectByName('soda-can'), waves = scene.getObjectByName('bell-waves');
    const camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 120);
    camera.position.set(19, 16, 23);
    camera.lookAt(0, 1.1, 0);
    camera.updateMatrixWorld();
    scene.updateMatrixWorld(true);
    const canvas = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0, right: 1600, bottom: 900, width: 1600, height: 900 }) });
    let entered = 0, chimes = 0;
    const door = createStoreDoor(store, () => entered++, false, () => chimes++);
    const hits = [];
    const pixelGrid = { width: 533, height: 300 };
    const panel = createInteractionPanel(camera, canvas, pixelGrid, model, settings, () => {}, door, (key) => { hits.push(key); secrets.activate(key); });
    const [aside, tooltip] = document.body.children[0].children;
    assert.doesNotMatch(aside.innerHTML, /explode-toggle|绽开|还原模型/);
    assert.match(aside.innerHTML, /悬停看名称，点选后在面板切换样式/);
    /** 用默认相机投影真实物件的局部坐标，验证从正面可以点到。 */
    function aim(name, x, y, z) {
      const object = scene.getObjectByName(name);
      const ndc = object.localToWorld(new THREE.Vector3(x, y, z)).project(camera);
      return { clientX: (ndc.x + 1) * 800, clientY: (1 - ndc.y) * 450 };
    }
    /** 模拟画布主指针，可覆盖取消、多指与拖动。 */
    function pointer(type, point, extra = {}) {
      canvas.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, isPrimary: true, button: 0, pointerType: 'mouse', ...point, ...extra }));
    }
    const machine = aim('vending-body', 0, 1.5, 0.46), bike = aim('bike-frame', -0.4, 0.85, 0);
    /** 模拟普通悬停，确认名称提示和点击进门共用同一条射线。 */
    function hover(point, label) {
      pointer('pointermove', point, { buttons: 0 });
      panel.update();
      assert.equal(tooltip.hidden, false);
      assert.equal(tooltip.textContent, label);
      assert.match(tooltip.style.left, /^[\d.]+px$/);
    }
    hover(machine, '自动贩卖机');
    hover(bike, '自行车');
    // 车座像素的两角应与中心命中同一物件，不能穿到后面的路面。
    for (const offset of [0.01, 0.99]) {
      hover({
        clientX: (Math.floor(bike.clientX * pixelGrid.width / 1600) + offset) * 1600 / pixelGrid.width,
        clientY: (Math.floor(bike.clientY * pixelGrid.height / 900) + offset) * 900 / pixelGrid.height,
      }, '自行车');
    }
    pointer('pointerleave', bike);
    assert.equal(tooltip.hidden, true);
    for (const point of [machine, bike]) {
      pointer('pointerdown', point);
      pointer('pointermove', point, { clientX: point.clientX + 28, buttons: 1 });
      pointer('pointerup', point);
      pointer('pointerdown', point);
      pointer('pointerdown', point, { isPrimary: false, pointerId: 2 });
      pointer('pointerup', point);
      pointer('pointerdown', point);
      pointer('pointercancel', point);
      pointer('pointerup', point);
    }
    assert.deepEqual(hits, []);
    pointer('pointerdown', machine); pointer('pointerup', machine);
    assert.deepEqual(hits, ['vending']);
    secrets.update(0.01, true);
    assert.ok(can.visible && cat.visible);
    const start = can.position.y;
    secrets.update(0.7, true);
    assert.ok(can.position.y < start);
    // 取物件中心向相机检查遮挡，确保猫与落地的罐子在默认视角可见。
    scene.updateMatrixWorld(true);
    for (const object of [cat, can]) {
      const center = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3());
      const ray = new THREE.Raycaster(camera.position, center.clone().sub(camera.position).normalize(), 0, center.distanceTo(camera.position));
      const blockers = ray.intersectObjects(model.pickTargets, false);
      assert.equal(blockers.length, 0, object.name + ' 前方被模型遮挡');
    }
    pointer('pointerdown', bike); pointer('pointerup', bike);
    assert.deepEqual(hits, ['vending', 'bike']);
    fields.get('.style-list').children[2].dispatchEvent(new Event('click'));
    assert.equal(settings.interaction.styles.bike, 2);
    secrets.update(0.1, true);
    assert.ok(waves.visible);
    for (const weather of ['rain', 'thunderstorm', 'clear', 'windy']) {
      model.setWeatherMode(weather);
      assert.deepEqual([mode, wet], [weather, weather === 'rain' || weather === 'thunderstorm']);
    }
    assert.equal(interactionSnapshot(settings).weatherMode, 'windy');
    secrets.update(4, false);
    assert.ok(!cat.visible && !waves.visible && !can.visible);
    scene.updateMatrixWorld(true);
    const entry = aim('store-door-right', 0, 1.3, 1.96);
    hover(entry, '点击进门');
    pointer('pointerdown', entry); pointer('pointerup', entry);
    assert.equal(chimes, 1);
    door.open(); door.update(1);
    assert.equal(entered, 0);
    door.update(0.1);
    assert.deepEqual([entered, chimes], [1, 1]);
    panel.dispose();
    model.dispose();
  } finally { releaseObjects(scene); Object.assign(globalThis, previous); }
});

test('环境音：默认无上下文，手动开启、四种天气、短音、后台暂停和跨场景释放', async () => {
  const previous = { AudioContext: globalThis.AudioContext, document: globalThis.document, window: globalThis.window };
  const { bindSound } = await sourceModule('../src/worlds/sound.ts');
  const nodes = [], contexts = [], timers = new Set();
  const scalar = () => ({ setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  /** 记录 Web Audio 调度，不模拟声音的实际听感。 */
  function audioNode() {
    return { gain: scalar(), frequency: scalar(), connect(target) { return target; }, disconnect() {},
      start() { nodes.push(this); }, stop(time) { this.stopped = time === undefined; } };
  }
  globalThis.AudioContext = class {
    currentTime = 0; sampleRate = 8000; state = 'suspended';
    constructor() { contexts.push(this); }
    createGain = audioNode; createOscillator = audioNode; createBiquadFilter = audioNode; createBufferSource = audioNode;
    createBuffer(channels, length) { return { getChannelData: () => new Float32Array(length) }; }
    async suspend() { this.state = 'suspended'; }
    async resume() { this.state = 'running'; }
    async close() { this.state = 'closed'; }
  };
  globalThis.document = new EventTarget();
  globalThis.window = { setInterval(fn) { timers.add(fn); return fn; }, clearInterval(fn) { timers.delete(fn); } };
  const button = Object.assign(new EventTarget(), { setAttribute(key, value) { this[key] = value; } });
  const abort = new AbortController();
  try {
    const sound = bindSound(button, 'galaxy', abort.signal);
    sound.cue('bell');
    assert.equal(contexts.length, 0);
    assert.equal(button['aria-pressed'], 'false');
    button.dispatchEvent(new Event('click'));
    await Promise.resolve();
    assert.equal(contexts.length, 1);
    assert.ok(nodes.some((node) => node.frequency.value < 100));
    for (const mode of ['clear', 'windy', 'rain', 'thunderstorm']) {
      const previousNodes = nodes.slice();
      sound.setMode(mode);
      assert.ok(previousNodes.every((node) => node.stopped));
      assert.ok(nodes.length > previousNodes.length);
      assert.equal(timers.size, mode === 'clear' ? 1 : 0);
    }
    for (const kind of ['door', 'bell', 'thunder']) {
      const count = nodes.length;
      sound.cue(kind);
      assert.equal(nodes.length, count + 2);
    }
    document.hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(contexts[0].state, 'suspended');
    document.hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(contexts[0].state, 'running');
    button.dispatchEvent(new Event('click'));
    assert.equal(contexts[0].state, 'closed');
    button.dispatchEvent(new Event('click'));
    await Promise.resolve();
    abort.abort();
    button.dispatchEvent(new Event('click'));
    assert.equal(contexts.length, 2);
    assert.equal(contexts[1].state, 'closed');
    assert.ok(nodes.every((node) => node.stopped));
  } finally { abort.abort(); Object.assign(globalThis, previous); }
});
