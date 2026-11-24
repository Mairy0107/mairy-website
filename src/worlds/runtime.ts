import * as THREE from 'three';
import { createFirstFrame } from '../app/firstFrame';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/** 去重回收网格、星点、轨道及 shader uniform 中的纹理资源。 */
export function releaseObjects(scene: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  scene.traverse((object) => {
    // 回收尚未完成及已替换的贴图，覆盖异步卸载和降级分支。
    if (object.userData.ownedTextures instanceof Set) {
      for (const texture of object.userData.ownedTextures) if (texture instanceof THREE.Texture) textures.add(texture);
    }
    if (object instanceof THREE.InstancedMesh) object.dispose();
    if (object instanceof THREE.DirectionalLight || object instanceof THREE.SpotLight || object instanceof THREE.PointLight) object.shadow.dispose();
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.Line)) return;
    geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
      if (material instanceof THREE.ShaderMaterial) {
        for (const uniform of Object.values(material.uniforms)) if (uniform.value instanceof THREE.Texture) textures.add(uniform.value);
      }
    }
  });
  geometries.forEach((item) => item.dispose());
  textures.forEach((item) => item.dispose());
  materials.forEach((item) => item.dispose());
}

/** 统一管理渲染环境，只在当前世界装配完成后启动循环。 */
export function createRuntime(viewport: HTMLElement, galaxy = false) {
  const firstFrame = createFirstFrame();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.015, galaxy ? 60000 : 180);
  const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: galaxy, powerPreference: 'high-performance' });
  // 编译错误必须进入可重试路径，不能把空画布当作成功首帧。
  renderer.debug.onShaderError = (gl, program) => { throw new Error('着色器编译失败：' + gl.getProgramInfoLog(program)); };
  renderer.setPixelRatio(Math.min(devicePixelRatio, matchMedia('(max-width: 700px)').matches ? 1.5 : 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  viewport.append(renderer.domElement);
  const events = new AbortController();
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), galaxy ? 0.35 : 0.2, 0.45, 1.1));
  // 将后处理黑位融入页面背景，避免 ACES 把深色背景压成黑矩形。
  const output = new OutputPass();
  const background = new THREE.Color(galaxy ? '#080f19' : '#111c25').convertLinearToSRGB();
  Object.assign(output.uniforms, { worldBackground: { value: background } });
  output.material.fragmentShader = output.material.fragmentShader.replace('precision highp float;', 'precision highp float;\nuniform vec3 worldBackground;').replace(/\}\s*$/, 'gl_FragColor.rgb = worldBackground + gl_FragColor.rgb * (1.0 - worldBackground);\n}');
  composer.addPass(output);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let tick: ((delta: number, time: number) => void) | undefined;
  let last = 0;
  let time = 0;
  let disposed = false;
  let failed = false;

  /** 按容器尺寸更新镜头，移动端为文字和触控留出空间。 */
  function resize(): void {
    const width = Math.max(viewport.clientWidth, 1);
    const height = Math.max(viewport.clientHeight, 1);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    composer.setSize(width, height);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(viewport);

  /** 标签页隐藏时停止循环，重新显示时避免时间跳跃。 */
  function visibility(): void {
    last = 0;
    renderer.setAnimationLoop(document.hidden || disposed || failed ? null : render);
  }

  /** 唯一循环推进当前世界逻辑与适度泛光。 */
  function render(now: number): void {
    if (disposed || failed) return;
    const delta = last ? Math.min((now - last) / 1000, 0.05) : 0;
    last = now;
    time += delta;
    try {
      tick?.(delta, time);
      composer.render();
      if (renderer.getContext().isContextLost()) throw new Error('WebGL 上下文已丢失');
      firstFrame.rendered(viewport.clientWidth > 0 && viewport.clientHeight > 0);
    } catch (error) {
      failed = true;
      firstFrame.fail(error);
      renderer.setAnimationLoop(null);
    }
  }
  /** 循环可能在上下文丢失后停止回调，直接监听并交给路由重建。 */
  function contextLost(): void {
    if (disposed) return;
    failed = true;
    firstFrame.fail(new Error('WebGL 上下文已丢失'));
    renderer.setAnimationLoop(null);
  }
  renderer.domElement.addEventListener('webglcontextlost', contextLost, { signal: events.signal });
  document.addEventListener('visibilitychange', visibility, { signal: events.signal });
  resize();
  return {
    scene, camera, renderer, composer, reduced,
    ready: firstFrame.ready, failure: firstFrame.failure,
    signal: events.signal,
    /** 相机更新并实际渲染一帧后开启循环，ready 不代表单纯装配完成。 */
    start(update: (delta: number, time: number) => void): void { tick = update; render(performance.now()); visibility(); },
    /** 按所有权顺序幂等释放监听、后处理和 GPU 上下文。 */
    dispose(): void {
      if (disposed) return;
      disposed = true;
      firstFrame.dispose();
      renderer.setAnimationLoop(null);
      events.abort();
      observer.disconnect();
      releaseObjects(scene);
      composer.passes.forEach((pass) => pass.dispose());
      composer.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
