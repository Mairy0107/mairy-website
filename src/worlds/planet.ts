import * as THREE from 'three';
import { seededRandom } from './catalog';
import type { BodyDefinition } from './catalog';
import { generateEarthMaps, noise3 } from './earthTerrain';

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
    if (key !== 'height' && key !== 'roughness') texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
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
export function createPlanet(body: BodyDefinition) {
  const root = new THREE.Group();
  const sunDirection = new THREE.Vector3(-1, 0.15, 0.4).normalize();
  const geometry = new THREE.SphereGeometry(body.radius, 64, 40);
  const material = new THREE.MeshStandardMaterial({ color: body.color, roughness: 0.88 });
  const surface = new THREE.Mesh(geometry, material);
  surface.userData.bodyId = body.id;
  root.add(surface);
  let clouds: THREE.Mesh | undefined;
  if (body.id === 'sun') {
    material.emissive.set('#ffac3c'); material.emissiveIntensity = 2.2;
  } else if (body.id === 'earth') {
    let textures: ReturnType<typeof earthTextures> | undefined;
    try { textures = earthTextures(); } catch { /* 纹理生成失败仍保留纯色海洋与大气。 */ }
    if (textures) {
      material.color.set('#ffffff'); material.map = textures.day;
      material.bumpMap = textures.height; material.bumpScale = body.radius * 0.018;
      material.roughnessMap = textures.roughness; material.roughness = 1;
      material.emissive.set('#fff2da'); material.emissiveMap = textures.night; material.emissiveIntensity = 0.8;
      /** 将夜灯约束在背日半球，避免白昼城市也发光。 */
      material.onBeforeCompile = (shader): void => {
        shader.uniforms.uSunDirection = { value: sunDirection };
        shader.vertexShader = 'varying vec3 vEarthNormal;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvEarthNormal = normalize(mat3(modelMatrix) * normal);');
        shader.fragmentShader = 'varying vec3 vEarthNormal;\nuniform vec3 uSunDirection;\n' + shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= 1.0 - smoothstep(-0.18, 0.12, dot(normalize(vEarthNormal), uSunDirection));');
      };
      clouds = new THREE.Mesh(new THREE.SphereGeometry(body.radius * 1.018, 64, 40), new THREE.MeshStandardMaterial({ map: textures.clouds, transparent: true, opacity: 0.8, depthWrite: false, roughness: 1 }));
      root.add(clouds);
    }
    const atmosphere = new THREE.MeshStandardMaterial({ color: '#749fc4', emissive: '#45739c', emissiveIntensity: 0.5, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending });
    /** 以菲涅耳衰减保留柔和的大气边缘，兼容标准材质的对数深度。 */
    atmosphere.onBeforeCompile = (shader): void => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', 'diffuseColor.a *= pow(1.0 - abs(dot(geometryNormal, geometryViewDir)), 2.4);\n#include <opaque_fragment>');
    };
    root.add(new THREE.Mesh(new THREE.SphereGeometry(body.radius * 1.035, 64, 40), atmosphere));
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
  if (body.id === 'saturn') {
    const rings = new THREE.Group(); rings.rotation.x = -Math.PI / 2 + 0.38;
    for (const [inner, outer, opacity] of [[1.4, 1.75, 0.65], [1.8, 2.15, 0.42], [2.2, 2.35, 0.2]]) {
      rings.add(new THREE.Mesh(new THREE.RingGeometry(body.radius * inner, body.radius * outer, 100), new THREE.MeshStandardMaterial({ color: '#c9b98e', side: THREE.DoubleSide, transparent: true, opacity, roughness: 1 })));
    }
    root.add(rings);
  }
  return {
    root, surface,
    /** 仅旋转表层和云，不改变环面及轨道坐标。 */
    update(delta: number, direction: THREE.Vector3): void {
      surface.rotation.y += delta * 0.07;
      if (clouds) clouds.rotation.y += delta * 0.085;
      sunDirection.copy(direction).normalize();
    },
  };
}
