import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

/** 将街角的光照、天气和辉光一起拼成色块，直接输出到明信片取景的画布。 */
export class MosaicPass extends ShaderPass {
  /** 复用 Three 的输出色彩转换，拼缝在转换后绘制，保持日夜都可辨认。 */
  constructor() {
    super({
      name: 'StoreMosaic',
      uniforms: { tDiffuse: { value: null }, tileSize: { value: 8 } },
      vertexShader: /* glsl */ `
        void main() {
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform float tileSize;

        // 釉色只随格子坐标变化，静止时不会闪烁。
        float glaze(vec2 cell) {
          vec3 p = fract(cell.xyx * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z) - 0.5;
        }

        void main() {
          vec2 pixel = gl_FragCoord.xy;
          vec2 size = vec2(textureSize(tDiffuse, 0));
          vec2 origin = floor(pixel / tileSize) * tileSize;
          float halfTile = tileSize * 0.5;
          vec2 center = origin + halfTile;
          vec2 offset = vec2(1.0, -1.0) * tileSize * 0.25;

          // 四个象限各取一次双线性采样。色差小的天空、墙面共用整块均色。
          vec3 a = texture2D(tDiffuse, (center - offset.xx) / size).rgb;
          vec3 b = texture2D(tDiffuse, (center + offset.xy) / size).rgb;
          vec3 c = texture2D(tDiffuse, (center + offset.yx) / size).rgb;
          vec3 d = texture2D(tDiffuse, (center + offset.xx) / size).rgb;
          vec3 average = (a + b + c + d) * 0.25;
          vec3 range = max(max(a, b), max(c, d)) - min(min(a, b), min(c, d));
          float detail = smoothstep(0.035, 0.14, max(range.r, max(range.g, range.b)));

          // 招牌、轮辐等轮廓逐渐细分为四块，镜头移动时避免突然切换粒度。
          vec2 quadrant = step(center, pixel);
          vec3 local = mix(mix(a, b, quadrant.x), mix(c, d, quadrant.x), quadrant.y);
          gl_FragColor = vec4(mix(average, local, detail), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>

          // 左上沿微亮，右下沿留一像素细缝。小块减弱边线，避免遮住细节。
          vec2 pos = pixel - origin;
          vec2 sub = pos - quadrant * halfTile;
          float shade = mix(step(1.0, min(pos.y, tileSize - pos.x)), step(1.0, min(sub.y, halfTile - sub.x)), detail);
          float light = mix(step(1.0, min(pos.x, tileSize - pos.y)), step(1.0, min(sub.x, halfTile - sub.y)), detail);
          float relief = smoothstep(1.0, 5.0, mix(tileSize, halfTile, detail));
          vec3 color = gl_FragColor.rgb + glaze(origin) * 0.042;
          color = mix(color, vec3(1.0, 0.98, 0.91), (1.0 - light) * relief * 0.09);
          color = mix(color, vec3(0.14, 0.22, 0.27), (1.0 - shade) * relief * 0.16);
          gl_FragColor.rgb = clamp(color, 0.0, 1.0);
        }
      `,
    });
  }

  /** 按后处理目标的短边取偶数像素，横竖屏共用方格，细分后仍对齐像素。 */
  override setSize(width: number, height: number): void {
    const halfTile = Math.round(Math.min(width, height) / 210);
    this.uniforms.tileSize.value = 2 * Math.max(2, Math.min(5, halfTile));
  }
}
