import type { PerspectiveCamera, WebGLRenderer, WebGLRenderTarget } from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

/** 根据实际绘制短边选择整数倍放大，兼顾窄屏细节与高分屏的像素感。 */
export function storePixelSize(width: number, height: number): number {
  return Math.max(2, Math.min(5, Math.round(Math.min(width, height) / 310)));
}

/** 直接放大低分辨率场景，只在前景物体遮挡远处表面时描一层细轮廓。 */
export class PixelArtPass extends ShaderPass {
  /** 沿用透视相机的裁剪范围，将深度差还原为场景距离。 */
  constructor(camera: PerspectiveCamera) {
    super({
      name: 'StorePixelArt',
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: null },
        cameraNear: { value: camera.near },
        cameraFar: { value: camera.far },
        depthEdgeStrength: { value: 0.22 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        // 将全屏三角形的纹理坐标传给片元着色器。
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        #include <packing>
        uniform sampler2D tDiffuse;
        uniform sampler2D tDepth;
        uniform float cameraNear;
        uniform float cameraFar;
        uniform float depthEdgeStrength;
        varying vec2 vUv;

        // 在低分辨率像素中心取色，只沿深度突变的前景描边。
        void main() {
          vec2 size = vec2(textureSize(tDiffuse, 0));
          vec2 center = (floor(vUv * size) + 0.5) / size;
          gl_FragColor = vec4(texture2D(tDiffuse, center).rgb, 1.0);
          float depth = texture2D(tDepth, center).r;
          // 天空保留画布原色，模型才需要压缩高光和描边。
          if (depth < 1.0) {
            vec2 stepUV = 1.0 / size;
            float farX = max(texture2D(tDepth, center + vec2(stepUV.x, 0.0)).r,
                             texture2D(tDepth, center - vec2(stepUV.x, 0.0)).r);
            float farY = max(texture2D(tDepth, center + vec2(0.0, stepUV.y)).r,
                             texture2D(tDepth, center - vec2(0.0, stepUV.y)).r);
            float gap = perspectiveDepthToViewZ(depth, cameraNear, cameraFar)
                      - perspectiveDepthToViewZ(max(farX, farY), cameraNear, cameraFar);
            #include <tonemapping_fragment>
            gl_FragColor.rgb *= 1.0 - depthEdgeStrength * smoothstep(0.45, 1.6, gap);
          }
          #include <colorspace_fragment>
        }
      `,
    });
  }

  /** 合成器会交换读写目标，每帧绑定与当前颜色匹配的深度纹理。 */
  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget, deltaTime: number, maskActive: boolean): void {
    this.uniforms.tDepth.value = readBuffer.depthTexture;
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
  }
}
