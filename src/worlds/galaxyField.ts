import * as THREE from 'three';
import { galaxyStarBudget, seededRandom, spiralPositions } from './catalog';
import { bodyVertex } from './earthShaders';

const pointVertex = /* glsl */ `
  attribute float aSize;
  varying vec3 vColor;
  uniform float uPixels;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main() {
    vColor = color;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = clamp(aSize * uPixels / max(30.0, -mvPosition.z), 0.65, 3.5);
    #include <logdepthbuf_vertex>
  }
`;
const pointFragment = /* glsl */ `
  uniform float uFade;
  varying vec3 vColor;
  #include <common>
  #include <logdepthbuf_pars_fragment>
  void main() {
    #include <logdepthbuf_fragment>
    float r = length(gl_PointCoord - 0.5) * 2.0;
    if (r > 1.0) discard;
    gl_FragColor = vec4(vColor, exp(-r * r * 5.0) * (1.0 - smoothstep(0.4, 1.0, r)) * uFade);
  }
`;
const diskFragment = /* glsl */ `
  uniform float uFade;
  varying vec2 vUv;
  #include <common>
  #include <logdepthbuf_pars_fragment>
  float noise(vec2 p) { return sin(p.x * 21.3 + sin(p.y * 13.1)) * sin(p.y * 17.7 + sin(p.x * 9.4)) * 0.5 + 0.5; }
  void main() {
    #include <logdepthbuf_fragment>
    vec2 p = (vUv - 0.5) * 15600.0;
    float radius = length(p), angle = atan(p.y, p.x + 0.0001);
    float phase = angle - log(1.0 + radius / 320.0) * 2.6;
    float mainArm = pow(0.5 + 0.5 * cos(phase * 2.0 + 0.22 * sin(radius / 900.0)), 5.0);
    float branch = pow(0.5 + 0.5 * cos(phase * 3.0 + 0.8), 9.0) * 0.28;
    float dust = pow(0.5 + 0.5 * cos(phase * 2.0 + 0.32), 18.0);
    float falloff = exp(-radius / 3600.0) * (1.0 - smoothstep(5700.0, 7700.0, radius));
    float grain = 0.68 + noise(p / 420.0) * 0.20 + noise(p / 140.0) * 0.12;
    vec3 warm = vec3(0.90, 0.62, 0.32), blue = vec3(0.28, 0.44, 0.67);
    vec3 color = mix(blue, warm, exp(-radius / 1200.0));
    color *= 1.0 - dust * 0.78 * smoothstep(500.0, 1600.0, radius);
    // 稀薄 HII 暖红结节沿年轻旋臂分布，避免整条臂着色。
    color += vec3(0.35, 0.045, 0.055) * pow(noise(p / 280.0), 12.0) * mainArm;
    float density = (0.16 + 0.68 * mainArm + branch) * falloff * grain;
    gl_FragColor = vec4(color, density * uFade * 0.72);
  }
`;

/** 共享软点材质，严格限制屏幕点径，不使用额外 bloom pass。 */
function starMaterial() {
  return new THREE.ShaderMaterial({ vertexShader: pointVertex, fragmentShader: pointFragment,
    uniforms: { uPixels: { value: 1000 }, uFade: { value: 0 } }, vertexColors: true,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
}

/** 连续盘面、立体核球、恒星和跟随相机的多色温深空共同组成银河。 */
export function createGalaxyField(mobile: boolean) {
  const root = new THREE.Group(); root.name = 'galaxy-field';
  const count = galaxyStarBudget(mobile), random = seededRandom(48);
  const positions = spiralPositions(count), colors = new Float32Array(count * 3), sizes = new Float32Array(count);
  const color = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const radius = Math.hypot(positions[i * 3], positions[i * 3 + 2]);
    color.set(radius < 1300 ? '#ffe0a3' : random() < 0.72 ? '#b7d3ff' : '#f2cfac').multiplyScalar(0.35 + Math.pow(random(), 3) * 1.1);
    colors.set([color.r, color.g, color.b], i * 3); sizes[i] = 5 + Math.pow(random(), 5) * 14;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  const stars = starMaterial(); const points = new THREE.Points(geometry, stars); points.name = 'galaxy-stars'; root.add(points);

  const diskMaterial = new THREE.ShaderMaterial({ vertexShader: bodyVertex, fragmentShader: diskFragment,
    uniforms: { uFade: { value: 0 } }, side: THREE.DoubleSide, transparent: true, depthWrite: false,
  });
  const disk = new THREE.Mesh(new THREE.PlaneGeometry(15600, 15600), diskMaterial);
  disk.name = 'galaxy-density-dust-hii'; disk.rotation.x = Math.PI / 2; root.add(disk);
  const coreMaterial = new THREE.ShaderMaterial({ vertexShader: bodyVertex,
    fragmentShader: /* glsl */ `
      uniform float uFade;
      varying vec3 vNormal, vWorld;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float column = pow(abs(dot(normalize(vNormal), normalize(cameraPosition - vWorld))), 2.0);
        gl_FragColor = vec4(vec3(1.0, 0.69, 0.35), column * uFade * 0.65);
      }
    `,
    uniforms: { uFade: { value: 0 } }, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const core = new THREE.Mesh(new THREE.SphereGeometry(1050, 48, 32), coreMaterial);
  core.name = 'galaxy-bulge'; core.scale.set(1, 0.48, 0.85); root.add(core);

  const skyCount = mobile ? 1400 : 3200, skyPositions = new Float32Array(skyCount * 3);
  const skyColors = new Float32Array(skyCount * 3), skySizes = new Float32Array(skyCount);
  for (let i = 0; i < skyCount; i++) {
    const angle = random() * Math.PI * 2, y = random() * 2 - 1, r = Math.sqrt(1 - y * y);
    skyPositions.set([r * Math.cos(angle) * 28000, y * 28000, r * Math.sin(angle) * 28000], i * 3);
    color.set(random() < 0.3 ? '#ffcfa2' : '#c0d5ff').multiplyScalar(0.22 + Math.pow(random(), 4) * 0.60);
    skyColors.set([color.r, color.g, color.b], i * 3); skySizes[i] = 15 + random() * 25;
  }
  const skyGeometry = new THREE.BufferGeometry();
  skyGeometry.setAttribute('position', new THREE.BufferAttribute(skyPositions, 3));
  skyGeometry.setAttribute('color', new THREE.BufferAttribute(skyColors, 3));
  skyGeometry.setAttribute('aSize', new THREE.BufferAttribute(skySizes, 1));
  const skyMaterial = starMaterial(); skyMaterial.uniforms.uFade.value = 0.6;
  const sky = new THREE.Points(skyGeometry, skyMaterial); sky.name = 'deep-sky'; sky.frustumCulled = false; root.add(sky);
  return {
    root,
    /** 近景保持安静背景，连续缩远才显出星盘；不改变现有镜头插值。 */
    update(camera: THREE.Camera, pixels: number): void {
      const fade = THREE.MathUtils.smoothstep(camera.position.length(), 200, 6500);
      stars.uniforms.uFade.value = 0.025 + fade * 0.68;
      diskMaterial.uniforms.uFade.value = fade;
      coreMaterial.uniforms.uFade.value = fade;
      stars.uniforms.uPixels.value = pixels;
      skyMaterial.uniforms.uPixels.value = pixels;
      sky.position.copy(camera.position);
    },
  };
}
