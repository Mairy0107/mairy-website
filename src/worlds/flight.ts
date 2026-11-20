import * as THREE from 'three';

export interface FlightPose {
  from: THREE.Vector3;
  targetFrom: THREE.Vector3;
  offset: THREE.Vector3;
  distance: number;
}

/** 以观察目标为中心对数缩放，原位起飞并精确抵达，不创建逐帧临时向量。 */
export function updateFlightPose(flight: FlightPose, destination: THREE.Vector3, progress: number, position: THREE.Vector3, target: THREE.Vector3): void {
  const eased = THREE.MathUtils.smoothstep(progress, 0, 1);
  target.lerpVectors(flight.targetFrom, destination, eased);
  position.copy(flight.from).sub(flight.targetFrom);
  const startDistance = Math.max(position.length(), 0.2);
  const distance = Math.exp(THREE.MathUtils.lerp(Math.log(startDistance), Math.log(flight.distance), eased));
  if (position.lengthSq() < 0.0001) position.copy(flight.offset);
  position.normalize();
  const dot = THREE.MathUtils.clamp(position.dot(flight.offset), -1, 1);
  if (dot > 0.999) position.lerp(flight.offset, eased);
  else if (dot < -0.999) {
    // 相反方向也沿确定的半圆转向，避免线性插值中点突然翻转。
    const x = position.x, y = position.y, z = position.z;
    const px = Math.abs(x) < 0.8 ? 0 : -z;
    const py = Math.abs(x) < 0.8 ? z : 0;
    const pz = Math.abs(x) < 0.8 ? -y : x;
    const length = Math.hypot(px, py, pz);
    const cosine = Math.cos(Math.PI * eased), sine = Math.sin(Math.PI * eased);
    position.set(x * cosine + px / length * sine, y * cosine + py / length * sine, z * cosine + pz / length * sine);
    if (eased === 1) position.copy(flight.offset);
  } else {
    const angle = Math.acos(dot), sine = Math.sin(angle);
    position.multiplyScalar(Math.sin((1 - eased) * angle) / sine).addScaledVector(flight.offset, Math.sin(eased * angle) / sine);
  }
  position.setLength(distance).add(target);
}
