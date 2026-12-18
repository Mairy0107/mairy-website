import * as THREE from 'three';
import { isObjectKey } from '../../shared/interaction';
import type { ObjectKey, StyleIndex, WeatherMode } from '../../shared/interaction';
import type { Weather } from './weather';
import type { SceneSettings } from './settings';

type ColorMaterial = THREE.MeshToonMaterial | THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;

export interface ObjectInteraction {
  objects: Map<ObjectKey, THREE.Group>;
  pickTargets: THREE.Mesh[];
  setStyle: (key: ObjectKey, style: StyleIndex) => void;
  /** 同步天气与路面湿度。 */
  setWeatherMode: (mode: WeatherMode) => void;
  dispose: () => void;
}

// 第一款保留原色，其余配色与库内中文样式名称相对应。
const STYLES: Record<ObjectKey, readonly [{ color: string; glow: string }, { color: string; glow: string }]> = {
  store: [{ color: '#326c70', glow: '#80eee1' }, { color: '#dba0b8', glow: '#ff9dcc' }],
  vending: [{ color: '#75bfc7', glow: '#94eeec' }, { color: '#e6b65e', glow: '#ffda90' }],
  bike: [{ color: '#86c2a4', glow: '#b3f4cf' }, { color: '#466780', glow: '#9ecfff' }],
  umbrella: [{ color: '#8c93cb', glow: '#b3baff' }, { color: '#c96c66', glow: '#ffada3' }],
  bins: [{ color: '#b68c6c', glow: '#e1b994' }, { color: '#466b88', glow: '#9cd5ff' }],
  lamp: [{ color: '#b7cbdc', glow: '#d2edff' }, { color: '#977db6', glow: '#d4a2ff' }],
  notice: [{ color: '#b88aa4', glow: '#f2c7e0' }, { color: '#cbb078', glow: '#ffe1a4' }],
  poles: [{ color: '#a18467', glow: '#e5bc91' }, { color: '#3e6d61', glow: '#8aceb5' }],
  guardrail: [{ color: '#628d98', glow: '#a9dae4' }, { color: '#b77651', glow: '#efaf82' }],
  ac: [{ color: '#dfd2b6', glow: '#fff0cc' }, { color: '#3e7373', glow: '#91d6d6' }],
};

/** 隔离可换色材质，并同步天气和路面湿度。 */
export function createObjectInteraction(scene: THREE.Scene, settings: SceneSettings, weather?: Pick<Weather, 'setMode'>, road?: { setWetness: (wet: boolean) => void }): ObjectInteraction {
  const objects = new Map<ObjectKey, THREE.Group>();
  scene.traverse((object) => {
    // 仅登记物件根组（name 与 key 一致），忽略便利店内部带 storePart 的子组。
    if (object instanceof THREE.Group && isObjectKey(object.name) && object.userData.objectKey === object.name) {
      objects.set(object.name, object);
    }
  });
  const restore: Array<() => void> = [];
  const owned = new Set<THREE.Material>();
  const tracks = settings.objects.map((definition) => {
    const root = objects.get(definition.objectKey)!;
    root.userData.displayName = definition.displayName;
    const materials: Array<{ material: ColorMaterial; color: THREE.Color; emissive?: THREE.Color }> = [];
    const lights: Array<{ light: THREE.Light; color: THREE.Color }> = [];
    const cache = new Map<THREE.Material, THREE.Material>();
    /** 为物件内可换色材质创建副本，纹理文字、玻璃和商品保留原貌。 */
    function isolate(source: THREE.Material): THREE.Material {
      if (!(source instanceof THREE.MeshToonMaterial || source instanceof THREE.MeshStandardMaterial || source instanceof THREE.MeshBasicMaterial)
        || source.map || source.transparent) return source;
      const existing = cache.get(source);
      if (existing) return existing;
      const material = source.clone();
      cache.set(source, material);
      owned.add(material);
      materials.push({
        material,
        color: material.color.clone(),
        emissive: 'emissive' in material ? material.emissive.clone() : undefined,
      });
      return material;
    }
    root.traverse((object) => {
      if (object instanceof THREE.Light) lights.push({ light: object, color: object.color.clone() });
      if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh) return;
      const source = object.material;
      object.material = Array.isArray(source) ? source.map(isolate) : isolate(source);
      restore.push(() => { object.material = source; });
    });
    return { key: definition.objectKey, materials, lights };
  });

  /** 从原始色值计算样式，多次切换仍可精确恢复第一款。 */
  function setStyle(key: ObjectKey, style: StyleIndex): void {
    const track = tracks.find((entry) => entry.key === key)!;
    const palette = STYLES[key][style === 2 ? 1 : 0];
    const color = new THREE.Color(palette.color);
    for (const entry of track.materials) {
      entry.material.color.copy(entry.color);
      if (style !== 0) {
        const brightness = Math.max(entry.color.r, entry.color.g, entry.color.b);
        entry.material.color.copy(color).multiplyScalar(0.35 + brightness * 0.65);
      }
      if (entry.emissive && 'emissive' in entry.material) {
        entry.material.emissive.copy(entry.emissive);
        if (style !== 0 && entry.emissive.getHex() !== 0) entry.material.emissive.set(palette.glow);
      }
    }
    for (const entry of track.lights) entry.light.color.copy(style === 0 ? entry.color : new THREE.Color(palette.glow));
    settings.interaction.styles[key] = style;
  }

  /** 按天气同步降雨、风效、闪电和路面湿度。 */
  function syncWeather(): void {
    const { weatherMode } = settings.interaction;
    weather?.setMode(weatherMode);
    road?.setWetness(weatherMode === 'rain' || weatherMode === 'thunderstorm');
  }

  /** 手动选择后才以当前天气保存，继续兼容旧雨水字段。 */
  function setWeatherMode(mode: WeatherMode): void {
    settings.savedWeather = undefined;
    settings.interaction.weatherMode = mode;
    settings.interaction.rainEnabled = mode === 'rain' || mode === 'thunderstorm';
    syncWeather();
  }

  syncWeather();
  for (const object of settings.objects) setStyle(object.objectKey, settings.interaction.styles[object.objectKey] ?? object.defaultStyle);
  // 缓存实体网格供射线使用，让底座和小巷墙也能遮挡背后的物件。
  const pickTargets: THREE.Mesh[] = [];
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    // InstancedMesh 商品也参与拾取，便于悬停显示货架名称。
    if (object instanceof THREE.InstancedMesh) { pickTargets.push(object); return; }
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    // 门扇玻璃本体也可点击，固定橱窗不扩展为进门区域。
    if (object.parent?.userData.storeDoor || materials.some((material) => !material.transparent)) pickTargets.push(object);
  });
  return {
    objects, pickTargets, setStyle, setWeatherMode,
    /** 恢复原材质后释放交互副本，原资源仍由场景统一清理。 */
    dispose(): void {
      restore.forEach((reset) => reset());
      owned.forEach((material) => material.dispose());
    },
  };
}
