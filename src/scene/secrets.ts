import * as THREE from 'three';
import type { ObjectKey } from '../../shared/interaction';
import { toon } from '../materials/palette';
import { group, ring, rod } from '../objects/primitives';

/** 用圆润的低面数轮廓、白爪和卷尾做一只在橱窗下晒太阳的橘猫。 */
function createCat(store: THREE.Group): THREE.Group {
  const cat = group(store, [1.94, 0, 2.52], 0.52);
  cat.name = 'awning-cat';
  const orange = toon('#da925f');
  const cream = toon('#fff1cf');
  const ink = toon('#433933');
  const sphere = new THREE.SphereGeometry(1, 12, 9);
  /** 复用同一球体，按身体部位缩放并贴合地面。 */
  function oval(material: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number): void {
    const part = new THREE.Mesh(sphere, material);
    part.position.set(x, y, z);
    part.scale.set(w, h, d);
    part.castShadow = true;
    cat.add(part);
  }
  oval(orange, 0, 0.25, 0, 0.235, 0.28, 0.2);
  oval(cream, 0, 0.22, 0.09, 0.16, 0.21, 0.14);
  oval(orange, 0, 0.54, 0.055, 0.255, 0.215, 0.21);
  oval(cream, 0, 0.49, 0.233, 0.115, 0.072, 0.049);
  oval(ink, 0, 0.51, 0.28, 0.025, 0.016, 0.013);
  for (const side of [-1, 1]) {
    oval(cream, side * 0.1, 0.045, 0.15, 0.072, 0.048, 0.095);
    oval(ink, side * 0.1, 0.576, 0.248, 0.028, 0.034, 0.021);
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.115, 0.21, 4), orange);
    ear.position.set(side * 0.164, 0.71, 0.055);
    ear.rotation.z = -side * 0.32;
    cat.add(ear);
  }
  const tail = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.1, 0.1, -0.13), new THREE.Vector3(0.38, 0.06, -0.06),
    new THREE.Vector3(0.43, 0.055, 0.13), new THREE.Vector3(0.26, 0.06, 0.21),
  ]);
  cat.add(new THREE.Mesh(new THREE.TubeGeometry(tail, 14, 0.052, 7, false), orange));
  return cat;
}

/** 拾取和配色登记完成后再挂载彩蛋，复用原物件变换，不增加交互目录项。 */
export function createSecrets(store: THREE.Group, props: THREE.Group, reduced: boolean) {
  const cat = createCat(store);
  const can = group(props.getObjectByName('vending-body')!, [-0.02, 0.39, 0.54]);
  can.name = 'soda-can';
  rod(can, new THREE.Vector3(0, -0.155, 0), new THREE.Vector3(0, 0.155, 0), 0.099, '#ef9965', 16);
  for (const y of [-0.15, 0.15]) ring(can, 0.094, 0.013, [0, y, 0], '#e8eddf').rotation.x = Math.PI / 2;
  ring(can, 0.101, 0.025, [0, 0.018, 0], '#fff2ce').rotation.x = Math.PI / 2;
  const bell = group(props.getObjectByName('bike-frame')!, [0.48, 1.06, 0.16]);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 8), toon('#eeb960'));
  bell.add(cap);
  const waves = group(bell, [0, 0.12, 0]);
  waves.name = 'bell-waves';
  const gold = new THREE.MeshBasicMaterial({ color: '#ffe496' });
  for (const radius of [0.23, 0.42, 0.61]) {
    const arc = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.028, 6, 24, Math.PI * 0.61), gold);
    arc.rotation.z = Math.PI * 0.195;
    waves.add(arc);
  }
  can.visible = waves.visible = false;
  let drop = Infinity;
  let ringTime = Infinity;

  /** 重复点按复用同一罐饮料和铃声弧线。 */
  function activate(key: ObjectKey): void {
    if (key === 'vending') drop = 0;
    if (key === 'bike') ringTime = 0;
  }

  /** 用场景时钟推进出罐、下落和滚动，减少动态时直接显示结果。 */
  function update(delta: number, sunny: boolean): boolean {
    // 饮料停稳后复用静态阴影，仅出现、滚动和消失时重绘。
    const dirty = cat.visible !== sunny || drop <= 0.72 || (can.visible && drop + delta >= 3);
    cat.visible = sunny;
    drop += delta;
    ringTime += delta;
    can.visible = drop < 3;
    if (can.visible) {
      const t = reduced ? 1 : Math.min(1, drop / 0.72);
      const fall = THREE.MathUtils.clamp((t - 0.2) / 0.42, 0, 1);
      can.position.y = 0.39 - 0.30 * fall * fall;
      can.position.z = 0.55 + 0.87 * (2 * t - t * t);
      can.rotation.z = Math.PI / 2;
      can.rotation.x = (can.position.z - 0.55) / 0.1;
    }
    waves.visible = ringTime < 0.84;
    if (waves.visible) waves.scale.setScalar(reduced ? 1 : 0.78 + 0.36 * Math.sin(ringTime * 10) ** 2);
    return dirty;
  }
  return { activate, update };
}
