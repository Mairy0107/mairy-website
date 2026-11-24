import * as THREE from 'three';
import { seededRandom } from './catalog';
import type { BodyDefinition } from './catalog';
import { generateEarthMaps, noise3 } from './earthTerrain';
import { createBodyTextureLoader } from './bodyTextures';
import { bodyVertex, earthFragment, cloudFragment, atmosphereFragment, coronaFragment } from './earthShaders';

/** 将本地像素缓冲上传为纹理；高度与粗糙度保持线性数据。 */
function earthTextures() {
  const width = 1024, height = 512;
  const pixels = generateEarthMaps(width, height);
  const textures = {} as Record<keyof typeof pixels, THREE.CanvasTexture>;
  for (const key of Object.keys(pixels) as Array<keyof typeof pixels>) {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法生成本地地球纹理');
    context.putImageData(new ImageData(pixels[key], width, height), 0, 0);
    const texture = new THREE.CanvasTexture(canvas);
    if (key === 'day' || key === 'night') texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    texture.wrapS = THREE.RepeatWrapping;
    textures[key] = texture;
  }
  return textures;
}

/** 月海、风化颗粒和凹凸坑缘均在本地绘制，避免均匀圆斑的玩具质感。 */
function moonTexture(): THREE.CanvasTexture {
  const width = 1024, height = 512;
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法生成本地月球纹理');
  const image = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const lon = x / width * Math.PI * 2, lat = (y / height - 0.5) * Math.PI;
    const a = Math.cos(lat) * Math.cos(lon), b = Math.sin(lat), c = Math.cos(lat) * Math.sin(lon);
    const maria = noise3(a * 3 + 17, b * 3, c * 3);
    const grain = noise3(a * 130, b * 130, c * 130);
    const value = 119 + maria * 65 + grain * 17 - THREE.MathUtils.smoothstep(maria, 0.5, 0.75) * 48;
    const index = (y * width + x) * 4;
    image.data.set([value, value * 0.99, value * 0.94, 255], index);
  }
  ctx.putImageData(image, 0, 0);
  const random = seededRandom(827);
  for (let i = 0; i < 950; i++) {
    const x = random() * width, y = random() * height, radius = 0.8 + Math.pow(random(), 4) * 15;
    // 包裹左右边界，凹陷中心和亮坑缘使用柔和梯度而非实心圆片。
    for (const shift of [-width, 0, width]) {
      const gradient = ctx.createRadialGradient(x + shift - radius * 0.1, y - radius * 0.15, 0, x + shift, y, radius);
      gradient.addColorStop(0, 'rgba(40,42,43,0.24)');
      gradient.addColorStop(0.65, 'rgba(65,64,61,0.15)');
      gradient.addColorStop(0.82, 'rgba(220,216,202,0.22)');
      gradient.addColorStop(1, 'rgba(170,167,156,0)');
      ctx.fillStyle = gradient; ctx.fillRect(x + shift - radius, y - radius, radius * 2, radius * 2);
    }
  }
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
  return texture;
}

/** 创建可自转天体；地球附加背日夜灯、独立云层与蓝色大气。 */
export function createPlanet(body: BodyDefinition, signal?: AbortSignal, eager = true) {
  const root = new THREE.Group();
  const sunDirection = new THREE.Vector3(-1, 0.15, 0.4).normalize();
  const load = createBodyTextureLoader(root, signal);
  let requested = false;
  const geometry = new THREE.SphereGeometry(body.radius, body.id === 'earth' ? 96 : 64, 64);
  const material = new THREE.MeshStandardMaterial({ color: body.color, roughness: 0.88 });
  const surface = new THREE.Mesh<THREE.SphereGeometry, THREE.Material>(geometry, material);
  surface.userData.bodyId = body.id;
  root.add(surface);
  let clouds: THREE.Mesh | undefined;
  let earthMaterial: THREE.ShaderMaterial | undefined;
  let cloudMaterial: THREE.ShaderMaterial | undefined;
  if (body.id === 'sun') {
    material.emissive.set('#ffbc75'); material.emissiveIntensity = 0.9; material.color.set('#7d3514');
    // 分层日冕在日盘外衰减，避免中心过曝。
    for (const scale of [1.12, 1.48, 2.0]) {
      const corona = new THREE.ShaderMaterial({ vertexShader: bodyVertex,
        fragmentShader: coronaFragment,
        uniforms: { uScale: { value: scale } },
        side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      });
      root.add(new THREE.Mesh(new THREE.SphereGeometry(body.radius * scale, 48, 32), corona));
    }
  } else if (body.id === 'earth') {
    let textures: ReturnType<typeof earthTextures> | undefined;
    try { textures = earthTextures(); } catch { /* 无 canvas 时仍保留海洋色降级。 */ }
    // 无 canvas 的极端环境使用单像素海洋；正常降级使用 earthTerrain。
    const ocean = new THREE.DataTexture(new Uint8Array([15, 55, 95, 255]), 1, 1); ocean.needsUpdate = true;
    root.userData.ownedTextures.add(ocean);
    if (textures) Object.values(textures).forEach((texture) => root.userData.ownedTextures.add(texture));
    earthMaterial = new THREE.ShaderMaterial({
      vertexShader: bodyVertex, fragmentShader: earthFragment,
      uniforms: { uDay: { value: textures?.day ?? ocean }, uNight: { value: textures?.night ?? ocean },
        uNormal: { value: ocean }, uSpecular: { value: ocean }, uHasNormal: { value: 0 }, uHasSpecular: { value: 0 }, uSunDirection: { value: sunDirection } },
    });
    surface.material = earthMaterial; material.dispose();
    cloudMaterial = new THREE.ShaderMaterial({ vertexShader: bodyVertex, fragmentShader: cloudFragment,
      uniforms: { uClouds: { value: textures?.clouds ?? ocean }, uFallback: { value: 1 }, uTime: { value: 0 }, uSunDirection: { value: sunDirection } },
      transparent: true, depthWrite: false,
    });
    clouds = new THREE.Mesh(new THREE.SphereGeometry(body.radius * 1.012, 80, 48), cloudMaterial); root.add(clouds);
    const atmosphere = new THREE.ShaderMaterial({ vertexShader: bodyVertex, fragmentShader: atmosphereFragment,
      uniforms: { uSunDirection: { value: sunDirection } }, side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    root.add(new THREE.Mesh(new THREE.SphereGeometry(body.radius * 1.045, 80, 48), atmosphere));
  } else if (body.id === 'moon') {
    try {
      material.map = moonTexture(); material.color.set('#ffffff');
      material.bumpMap = material.map; material.bumpScale = body.radius * 0.012;
    } catch { /* 保留可选中的原色月球。 */ }
  } else {
    // 条带与陨石坑全部本地生成，失败时继续使用原始颜色。
    try {
      const canvas = Object.assign(document.createElement('canvas'), { width: 512, height: 256 });
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const random = seededRandom(body.id.length * 37);
        ctx.fillStyle = body.color; ctx.fillRect(0, 0, 512, 256);
        const gas = ['jupiter', 'saturn', 'uranus', 'neptune', 'venus'].includes(body.id);
        for (let i = 0; i < (gas ? 110 : 1400); i++) {
          ctx.fillStyle = random() > 0.5 ? 'rgba(255,239,209,0.13)' : 'rgba(36,22,19,0.14)';
          if (gas) ctx.fillRect(0, random() * 256, 512, 1 + random() * 6);
          else { ctx.beginPath(); ctx.arc(random() * 512, random() * 256, 1 + random() * 5, 0, Math.PI * 2); ctx.fill(); }
        }
        const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
        material.map = texture; material.color.set('#ffffff');
      }
    } catch { /* 保留可交互的纯色行星。 */ }
  }
  const ringMaterials: THREE.MeshStandardMaterial[] = [];
  if (body.id === 'saturn') {
    const rings = new THREE.Group(); rings.rotation.x = -Math.PI / 2 + 0.38;
    for (const [inner, outer, opacity] of [[1.4, 1.75, 0.65], [1.8, 2.15, 0.42], [2.2, 2.35, 0.2]]) {
      const ringGeometry = new THREE.RingGeometry(body.radius * inner, body.radius * outer, 160);
      const uv = ringGeometry.getAttribute('uv'), position = ringGeometry.getAttribute('position');
      // SSS 环图横轴映射径向，三段环保留细缝。
      for (let i = 0; i < position.count; i++) uv.setXY(i, (Math.hypot(position.getX(i), position.getY(i)) / body.radius - 1.4) / 0.95, 0.5);
      const ringMaterial = new THREE.MeshStandardMaterial({ color: '#c9b98e', side: THREE.DoubleSide, transparent: true, opacity, roughness: 1, depthWrite: false });
      ringMaterials.push(ringMaterial); rings.add(new THREE.Mesh(ringGeometry, ringMaterial));
    }
    root.add(rings);
  }
  /** 优先请求地球，其余天体按需加载真实贴图。 */
  function loadTextures(): void {
    if (requested) return; requested = true;
    if (earthMaterial && cloudMaterial) {
      const earth = earthMaterial, cloud = cloudMaterial;
      for (const [file, uniform, color] of [['earth_day.jpg', 'uDay', true], ['earth_night.jpg', 'uNight', true], ['earth_normal.png', 'uNormal', false], ['earth_specular.png', 'uSpecular', false]] as const) {
        load(file, color, (texture) => { earth.uniforms[uniform].value = texture;
          if (uniform === 'uNormal') earth.uniforms.uHasNormal.value = 1;
          if (uniform === 'uSpecular') earth.uniforms.uHasSpecular.value = 1;
        });
      }
      load('earth_clouds.jpg', false, (texture) => { cloud.uniforms.uClouds.value = texture; cloud.uniforms.uFallback.value = 0; });
    } else {
      load(body.id + '.jpg', true, (texture) => {
        if (material.map) root.userData.ownedTextures.add(material.map);
        material.map = texture; material.color.set('#ffffff');
        // 真实环形山同步控制凹凸，不保留旧程序坑位。
        if (body.id === 'moon') material.bumpMap = texture;
        if (body.id === 'sun') { material.emissiveMap = texture; material.color.set('#59270e'); }
        material.roughness = 1; material.metalness = 0; material.needsUpdate = true;
      });
      if (body.id === 'saturn') load('saturn_ring.png', true, (texture) => {
        ringMaterials.forEach((ring) => { ring.map = texture; ring.color.set('#ffffff'); ring.opacity = 0.8; ring.needsUpdate = true; });
      });
    }
  }
  if (eager) loadTextures();
  return {
    root, surface, loadTextures,
    /** 仅旋转表层和云，不改变环面及轨道坐标。 */
    update(delta: number, direction: THREE.Vector3): void {
      surface.rotation.y += delta * 0.07;
      if (clouds) clouds.rotation.y = surface.rotation.y;
      if (cloudMaterial) cloudMaterial.uniforms.uTime.value += delta;
      sunDirection.copy(direction).normalize();
    },
  };
}
