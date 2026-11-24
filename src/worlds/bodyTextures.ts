import * as THREE from 'three';

/** 静态资源跟随 Vite 部署前缀，离线包不请求第三方。 */
export function bodyTextureUrl(file: string): string {
  return `${import.meta.env?.BASE_URL ?? '/'}textures/bodies/${file}`;
}

/** 将异步资源立即交给场景持有；失败保留调用方的程序纹理。 */
export function createBodyTextureLoader(root: THREE.Group, signal?: AbortSignal) {
  const owned = new Set<THREE.Texture>();
  root.userData.ownedTextures = owned;
  return (file: string, color: boolean, apply: (texture: THREE.Texture) => void): void => {
    if (signal?.aborted) return;
    try {
      const texture = new THREE.TextureLoader().load(bodyTextureUrl(file), (loaded) => {
        // 卸载后的迟到图片不再改写已释放的材质。
        if (!signal?.aborted) apply(loaded);
      }, undefined, () => { /* 下载失败继续显示原程序纹理。 */ });
      texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.anisotropy = 8;
      texture.wrapS = THREE.RepeatWrapping;
      owned.add(texture);
    } catch { /* 无图片解码环境时沿用同步降级纹理。 */ }
  };
}
