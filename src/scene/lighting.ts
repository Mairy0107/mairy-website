import * as THREE from 'three';
import { CONFIG } from './config';
import { canvasTexture } from '../materials/palette';
import type { WeatherMode } from '../../shared/interaction';

/** 绘制扁平的云底与分层云冠，和模型的卡通色阶保持一致。 */
function cloud(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  for (const shade of [true, false]) {
    ctx.fillStyle = shade ? '#d8eff8' : '#fffef5';
    ctx.beginPath();
    for (const [cx, cy, rx, ry] of [[0, 0, 104, 13], [-47, -11, 34, 20], [-9, -22, 41, 34], [32, -15, 30, 23], [65, -6, 22, 12]]) {
      ctx.moveTo(cx + rx, cy);
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.translate(0, -6);
  }
  ctx.restore();
}

/** 晨昏只给天际添一点暖色，深夜访客也能看到晴朗的日景。 */
export function daylight(hour: number): { horizon: string; sunlight: string } {
  if (hour < 9) return { horizon: '#ffeace', sunlight: '#ffefda' };
  if (hour < 17) return { horizon: '#f4faf2', sunlight: '#fff6e3' };
  return { horizon: '#ffddc3', sunlight: '#ffe5c9' };
}

/** 按视口比例绘制天空，使用场景背景让后处理和明信片共用同一张图。 */
function paintSky(ctx: CanvasRenderingContext2D, width: number, height: number, mode: WeatherMode, hour: number): void {
  const size = Math.min(width, height);
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, mode === 'clear' ? '#65b4ed' : '#85b9ce');
  gradient.addColorStop(0.57, '#bfe5f5');
  gradient.addColorStop(1, daylight(hour).horizon);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  if (mode === 'clear') {
    // 横屏避开左侧电杆和上方电线，竖屏为设置入口留出空间。
    const wide = width >= height * 1.5;
    const x = width * (wide ? 0.18 : 0.24);
    const y = height * (width < height ? 0.2 : wide ? 0.17 : 0.11);
    for (const [radius, fill] of [[0.085, '#fff4b73d'], [0.066, '#fff3bd78'], [0.051, '#ffdf79']] as const) {
      ctx.beginPath();
      ctx.arc(x, y, size * radius, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
    }
  }
  cloud(ctx, width * 0.1, height * 0.32, size / 820);
  cloud(ctx, width * 0.42, height * 0.125, size / 1200);
  cloud(ctx, width * 0.69, height * 0.245, size / 760);
  cloud(ctx, width * 0.9, height * 0.45, size / 920);
}

/** 复用主光阴影，按天气与本地小时同步天空、夜雾及店铺溢光。 */
export function createLighting(scene: THREE.Scene) {
  const sky = canvasTexture(1, 1, () => {});
  // 云层和日轮直接采样原画，避免缩小背景时混入模糊的边缘色。
  sky.minFilter = sky.magFilter = THREE.NearestFilter;
  sky.generateMipmaps = false;
  sky.anisotropy = 1;
  scene.userData.ownedTextures = new Set([sky]);
  const night = new THREE.Color(CONFIG.colors.background);
  const ambient = new THREE.HemisphereLight('#b8c9ed', '#56617d', 2.1);
  scene.add(ambient);
  const key = new THREE.DirectionalLight('#b7cafa', 2.9);
  key.position.set(-4, 12, 7);
  key.castShadow = true;
  key.shadow.mapSize.set(CONFIG.shadowSize, CONFIG.shadowSize);
  key.shadow.camera.left = key.shadow.camera.bottom = -12;
  key.shadow.camera.right = key.shadow.camera.top = 12;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 36;
  key.shadow.normalBias = 0.025;
  key.shadow.bias = -0.00015;
  key.shadow.radius = 3;
  scene.add(key);
  const entrance = new THREE.PointLight('#b0f5d6', 20, 8, 2);
  entrance.position.set(-1.6, 2.8, 1.15); scene.add(entrance);
  const rim = new THREE.DirectionalLight('#cb9cc5', 0.75);
  rim.position.set(6, 6, -6); scene.add(rim);
  let lastMode: WeatherMode | undefined;
  let lastHour = -1;
  let lastAspect = 0;
  let checkAt = 0;

  /** 只在天气、比例或本地时段改变时重绘，避免逐帧上传背景。 */
  return function update(mode: WeatherMode, aspect: number): void {
    const now = Date.now();
    if (lastMode === mode && lastAspect === aspect && now < checkAt) return;
    checkAt = now + 60000;
    const hour = new Date(now).getHours();
    if (lastMode === mode && lastAspect === aspect && lastHour === hour) return;
    lastMode = mode;
    lastHour = hour;
    lastAspect = aspect;
    const day = mode === 'clear' || mode === 'windy';
    scene.background = day ? sky : night;
    scene.fog = day ? null : new THREE.FogExp2(night, 0.014);
    ambient.color.set(day ? '#e2f3ff' : '#b8c9ed');
    ambient.groundColor.set(day ? '#e0cdb3' : '#56617d');
    key.color.set(day ? daylight(hour).sunlight : '#b7cafa');
    // 晴天降低直射光，保留浅色屋顶和立面的明暗层次。
    key.intensity = day ? 2.35 : 2.9;
    entrance.intensity = day ? 4 : 20;
    rim.intensity = day ? 0.35 : 0.75;
    if (!day) return;
    const canvas = sky.image as HTMLCanvasElement;
    // 改变画布尺寸前释放旧 GPU 存储，兼容横竖屏切换。
    const width = Math.max(1, Math.round(1536 * Math.min(1, aspect)));
    const height = Math.max(1, Math.round(1536 * Math.min(1, 1 / aspect)));
    if (canvas.width !== width || canvas.height !== height) {
      sky.dispose();
      canvas.width = width;
      canvas.height = height;
    }
    paintSky(canvas.getContext('2d')!, canvas.width, canvas.height, mode, hour);
    sky.needsUpdate = true;
  };
}
