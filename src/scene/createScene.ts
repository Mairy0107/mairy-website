import * as THREE from 'three';
import { createFirstFrame } from '../app/firstFrame';
import type { MountedScene } from '../app/firstFrame';
import { wrapStorePanel } from '../worlds/storePanel';
import { releaseObjects } from '../worlds/runtime';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { createBase } from '../objects/base';
import { createStore } from '../objects/store';
import { createProps } from '../objects/props';
import { createWetRoad } from '../materials/wetRoad';
import { createControls } from './controls';
import { createSecrets } from './secrets';
import { PixelArtPass, storePixelSize } from './pixelArtPass';
import { createLighting } from './lighting';
import { createWeather } from './weather';
import { createReveal } from './reveal';
import { createStoreDoor } from './storeDoor';
import { createObjectInteraction } from './interaction';
import { createInteractionPanel } from './interactionPanel';
import { CONFIG } from './config';
import { createStoreClock, storePixelRatio } from './startup';
import type { SceneSettings } from './settings';

/** 使用启动设置装配场景，管理渲染、窗口变化、暂停与资源生命周期。 */
export function createScene(settings: SceneSettings): MountedScene {
  const firstFrame = createFirstFrame();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(CONFIG.colors.background);
  scene.fog = new THREE.FogExp2(CONFIG.colors.background, 0.014);
  const camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, 1, 0.1, 120);
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  // 创建中途失败也回收已经取得的资源，使加载失败可以安全重试。
  const startupCleanup: Array<() => void> = [];
  let stage = '场景装配';
  let frames = 0;
  let ready = false;
  let disposed = false;
  let failed = false;
  let entranceTime = 0;
  const started = performance.now();
  /** 向错误页保留真实阶段、帧数和像素尺寸，不将所有失败都归为不支持 WebGL。 */
  function diagnostics(): string {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    return '阶段：' + stage + '；耗时：' + ((performance.now() - started) / 1000).toFixed(1) + 's；已绘制：' + frames + '帧；入场：' + entranceTime.toFixed(2) + 's；CSS：' + window.innerWidth + '×' + window.innerHeight + '；绘制：' + size.x + '×' + size.y + '；DPR：' + window.devicePixelRatio + '→' + renderer.getPixelRatio().toFixed(3);
  }
  /** 首帧前后均通知路由失败，并停止旧循环，重试只能创建新实例。 */
  function fail(error: unknown): void {
    if (disposed || failed) return;
    failed = true;
    firstFrame.fail(error);
    renderer.setAnimationLoop(null);
  }
  /** 上下文丢失可能发生在循环不再回调时，不能只在 render 返回后检查。 */
  function contextLost(): void { fail(new Error('WebGL 上下文丢失，已停止旧场景。')); }
  renderer.domElement.addEventListener('webglcontextlost', contextLost);
  startupCleanup.push(() => renderer.domElement.removeEventListener('webglcontextlost', contextLost));
  try {
    // 编译错误必须进入可重试路径，不能把空画布当作成功首帧。
    renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
      throw new Error('着色器编译失败：' + [gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment)].filter(Boolean).join('；'));
    };
    renderer.setPixelRatio(storePixelRatio(window.innerWidth, Math.max(window.innerHeight, 1), window.devicePixelRatio, renderer.capabilities.maxTextureSize));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.className = 'store-canvas';
    renderer.domElement.setAttribute('aria-label', '可拖拽旋转、滚轮缩放、可切换天气的便利店三维微缩景观');
    document.body.append(renderer.domElement);
    const controls = createControls(camera, renderer.domElement);
    startupCleanup.push(() => controls.dispose());
    // 复用原控制器，仅应用经过校验的远端观察目标。
    controls.target.set(...settings.camera.target);
    camera.position.set(...settings.camera.position);
    controls.update();
    const base = createBase(scene);
    const store = createStore(scene);
    const props = createProps(scene);
    const updateLighting = createLighting(scene);
    // 路面与天气独立入场，反射相机仍渲染同一场景。
    const roadRoot = new THREE.Group();
    const weatherRoot = new THREE.Group();
    scene.add(roadRoot, weatherRoot);
    const road = createWetRoad(roadRoot);
    startupCleanup.push(() => road.dispose());
    // 雷声和开门提示由同一个访客开关控制，回调只在装配完成后触发。
    const weather = createWeather(weatherRoot, () => tools.sound.cue('thunder'));
    const signage = store.getObjectByName('store-signage')!;
    const awning = store.getObjectByName('store-awning')!;
    // 按道具原有顺序依次入场。
    const propTargets = [...props.children];
    const ac = scene.getObjectByName('ac')!;
    // 天气选择同步控制雨效与路面湿度。
    const interaction = createObjectInteraction(scene, settings, weather, road);
    startupCleanup.push(() => interaction.dispose());
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const reveal = createReveal(scene, [
      { object: base, delay: 0, rise: 0, scale: 1, duration: 1 },
      { object: roadRoot, delay: 0.12, rise: 0, scale: 1, duration: 1 },
      { object: store, delay: 0.5, duration: 1.5, rise: 0.28, scale: 0.97 },
      { object: signage, delay: 1.65, duration: 0.95, rise: 0.16 },
      { object: awning, delay: 1.85, duration: 0.95, rise: 0.14 },
      ...propTargets.map((object, index) => ({ object, delay: 2.15 + index * 0.17, rise: 0.24, scale: 0.9 })),
      { object: ac, delay: 3.65, rise: 0.24, scale: 0.9 },
      { object: weatherRoot, delay: 2.1, duration: 2.7, rise: 0, scale: 1 },
    ], !settings.reveal.enabled || reduced);

    startupCleanup.push(() => reveal.dispose());

    /** 用户调整时先恢复入场临时资源，使实时样式修改持续生效。 */
    function finishReveal(): void {
      reveal.dispose();
      renderer.shadowMap.needsUpdate = true;
    }
    // 使用当前站点的 /chat/，开门完整显示后再进入聊天室。
    const secrets = createSecrets(store, props, reduced);
    const door = createStoreDoor(store, () => window.location.assign('/chat/'), reduced, () => tools.sound.cue('door'));
    // 颜色与深度共用低分辨率目标，不做多重采样或辉光扩散。
    const target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthTexture: new THREE.DepthTexture(1, 1),
    });
    const panel = createInteractionPanel(camera, renderer.domElement, target, interaction, settings, finishReveal, door, (key) => {
      secrets.activate(key);
      if (key === 'bike') tools.sound.cue('bell');
    });
    startupCleanup.push(() => panel.dispose());
    const tools = wrapStorePanel();
    startupCleanup.push(tools.dispose);

    const composer = new EffectComposer(renderer, target);
    composer.setPixelRatio(1);
    startupCleanup.push(() => { composer.passes.forEach((pass) => pass.dispose()); composer.dispose(); });
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new PixelArtPass(camera));

    /** 按实际绘制尺寸调整像素分辨率，窄屏维持模型的横向完整度。 */
    function resize(): void {
      const width = Math.max(window.innerWidth, 1);
      const height = Math.max(window.innerHeight, 1);
      camera.aspect = width / height;
      // 给接近正方形及竖屏的视口预留横向边距，防止底座左右角被裁切。
      const framing = Math.min(1, camera.aspect / CONFIG.camera.minFramingAspect);
      camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(CONFIG.camera.fov) / 2) / framing));
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(storePixelRatio(width, height, window.devicePixelRatio, renderer.capabilities.maxTextureSize));
      renderer.setSize(width, height);
      // 绘制尺寸已包含 DPR 和像素预算，合成器不再重复乘以 DPR。
      const size = renderer.getDrawingBufferSize(new THREE.Vector2());
      const pixelSize = storePixelSize(size.x, size.y);
      composer.setSize(Math.max(1, Math.round(size.x / pixelSize)), Math.max(1, Math.round(size.y / pixelSize)));
    }

    let time = 0;
    const clock = createStoreClock();
    let active = !document.hidden;
    /** 更新可见页面内的动态效果，限制后台恢复后的时间跳跃。 */
    function render(now: number): void {
      if (!active || disposed || failed) return;
      const { delta, elapsed } = clock.frame(now);
      entranceTime = elapsed;
      time += delta;
      stage = '更新场景及入场';
      controls.update();
      road.update(time);
      // 入场期间持续更新变换与遮罩阴影，结束时补绘最终静态阴影。
      const doorMoving = door.update(delta);
      const revealing = reveal.update(elapsed);
      const { weatherMode } = settings.interaction;
      updateLighting(weatherMode, camera.aspect);
      // 日景压低店面灯光的高亮，雨夜保留原有曝光。天空不参与色调映射。
      renderer.toneMappingExposure = weatherMode === 'clear' || weatherMode === 'windy' ? 0.92 : 1.12;
      tools.sound.setMode(weatherMode);
      const propMoving = secrets.update(delta, weatherMode === 'clear');
      if (revealing || doorMoving || propMoving) renderer.shadowMap.needsUpdate = true;
      // 入场先更新光源，天气随后控制闪电，避免被临时入场状态覆盖。
      weather.update(time);
      stage = '渲染阴影、反射及后处理';
      composer.render();
      if (renderer.getContext().isContextLost()) throw new Error('WebGL 上下文已丢失');
      tools.afterRender(renderer.domElement);
      frames++;
      // WebGL 分配/帧缓冲失败通常不会抛 JS 异常，首帧期间显式保留 GL 错误码。
      if (!ready) {
        const gl = renderer.getContext();
        const error = gl.getError();
        if (error !== gl.NO_ERROR) {
          const reason = error === gl.OUT_OF_MEMORY ? '显存分配失败' : error === gl.INVALID_FRAMEBUFFER_OPERATION ? '帧缓冲不完整' : '渲染目标或绘制失败';
          throw new Error(reason + '：GL 错误 0x' + error.toString(16));
        }
      }
      stage = revealing ? '等待入场完成' : '已就绪';
      // 入场遮罩完全结束并已绘制完整模型，才允许主入口撤掉加载层。
      ready = !revealing && window.innerWidth > 0 && window.innerHeight > 0;
      firstFrame.rendered(ready);
      // 渲染已刷新世界矩阵，名称提示跟随当前镜头与物件位置。
      panel.update();
      // 入场结束后沿用静态阴影；天气与涟漪不投影。
      renderer.shadowMap.autoUpdate = false;
    }

    /** 异步首帧错误交给路由错误页处理，不留下永远等待的加载层。 */
    function safeRender(now: number): void {
      try { render(now); } catch (error) { fail(error); }
    }

    /** 页面不可见时停止渲染，重新出现时平滑继续。 */
    function visibility(): void {
      active = !document.hidden;
      clock.reset();
      renderer.setAnimationLoop(active && !failed && !disposed ? safeRender : null);
    }

    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', visibility);
    startupCleanup.push(() => { window.removeEventListener('resize', resize); document.removeEventListener('visibilitychange', visibility); });
    resize();
    renderer.setAnimationLoop(active ? safeRender : null);

    /** 清理画布、事件、渲染目标以及去重后的几何、材质和纹理。 */
    return { ready: firstFrame.ready, failure: firstFrame.failure, diagnostics, dispose };

    /** 幂等回收首帧等待、原场景资源和折叠包装监听。 */
    function dispose(): void {
      if (disposed) return;
      disposed = true;
      firstFrame.dispose();
      tools.dispose();
      renderer.setAnimationLoop(null);
      renderer.domElement.removeEventListener('webglcontextlost', contextLost);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', visibility);
      panel.dispose();
      controls.dispose();
      // 先恢复原材质，再统一收集资源，避免遗漏入场途中被替换的材质。
      reveal.dispose();
      interaction.dispose();
      // 统一释放还包括雨滴 Points 和天气 shader 的纹理。
      releaseObjects(scene);
      road.dispose();
      composer.passes.forEach((pass) => pass.dispose());
      composer.dispose();
      renderer.dispose();
      // 路由切换后释放上下文，避免浏览器保留多个 WebGL 上下文。
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  } catch (error) {
    const detail = diagnostics();
    firstFrame.fail(error);
    renderer.setAnimationLoop(null);
    startupCleanup.reverse().forEach((cleanup) => cleanup());
    releaseObjects(scene);
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
    throw new Error((error instanceof Error ? error.message : String(error)) + '。' + detail, { cause: error });
  }
}
