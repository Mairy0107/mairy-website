// 全部空间向量使用世界坐标；兼容现有 WebGL 对数深度与后处理。
export const bodyVertex = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorld;
  varying vec3 vTangent;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main() {
    vUv = uv;
    vNormal = normalize(mat3(modelMatrix) * normal);
    // 经度切线在两极也有效，避免叉乘退化后出现暗点。
    vTangent = normalize(mat3(modelMatrix) * vec3(sin(uv.x * 6.28318530718), 0.0, cos(uv.x * 6.28318530718)));
    vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

export const earthFragment = /* glsl */ `
  uniform sampler2D uDay, uNight, uNormal, uSpecular;
  uniform vec3 uSunDirection;
  uniform float uHasNormal, uHasSpecular;
  varying vec2 vUv;
  varying vec3 vNormal, vWorld, vTangent;
  #include <common>
  #include <logdepthbuf_pars_fragment>
  void main() {
    #include <logdepthbuf_fragment>
    vec3 baseNormal = normalize(vNormal);
    vec3 tangent = normalize(vTangent);
    vec3 bitangent = normalize(cross(baseNormal, tangent));
    vec3 mapped = texture2D(uNormal, vUv).xyz * 2.0 - 1.0;
    mapped.xy *= 0.28;
    vec3 N = normalize(mix(baseNormal, mat3(tangent, bitangent, baseNormal) * normalize(mapped), uHasNormal));
    vec3 L = normalize(uSunDirection), V = normalize(cameraPosition - vWorld);
    float solar = dot(baseNormal, L);
    float day = smoothstep(-0.23, 0.20, solar);
    vec3 albedo = texture2D(uDay, vUv).rgb;
    vec3 nights = texture2D(uNight, vUv).rgb;
    float city = dot(nights, vec3(0.2126, 0.7152, 0.0722));
    vec3 nightColor = vec3(1.0, 0.60, 0.22) * pow(city, 1.2) * 1.5;
    float ocean = mix(smoothstep(0.04, 0.18, albedo.b - albedo.r), texture2D(uSpecular, vUv).r, uHasSpecular);
    vec3 H = normalize(L + V + vec3(0.00001));
    // 宽而低能量的海面反射；陆地不产生白色塑料亮点。
    float specular = pow(max(dot(N, H), 0.0), 38.0) * ocean * 0.20 * max(dot(N, L), 0.0);
    float twilight = exp(-pow(solar / 0.17, 2.0));
    float fresnel = pow(1.0 - max(dot(baseNormal, V), 0.0), 3.0);
    vec3 daylight = albedo * (0.045 + max(dot(N, L), 0.0) * 1.18);
    vec3 color = mix(albedo * 0.012 + nightColor, daylight, day);
    color += vec3(0.72, 0.85, 1.0) * specular;
    color += vec3(0.55, 0.13, 0.025) * twilight * (0.10 + fresnel * 0.45);
    color += vec3(0.12, 0.32, 0.70) * fresnel * day * 0.20;
    gl_FragColor = vec4(color, 1.0);
  }
`;

export const cloudFragment = /* glsl */ `
  uniform sampler2D uClouds;
  uniform vec3 uSunDirection;
  uniform float uTime, uFallback;
  varying vec2 vUv;
  varying vec3 vNormal, vWorld, vTangent;
  #include <common>
  #include <logdepthbuf_pars_fragment>
  void main() {
    #include <logdepthbuf_fragment>
    vec2 uv = vUv + vec2(uTime * 0.0013, 0.0);
    vec4 sampleCloud = texture2D(uClouds, uv);
    float density = mix(sampleCloud.r, sampleCloud.a, uFallback);
    float edge = texture2D(uClouds, uv + vec2(0.0012, 0.0005)).r;
    float solar = dot(normalize(vNormal), normalize(uSunDirection));
    float daylight = smoothstep(-0.25, 0.3, solar);
    vec3 light = mix(vec3(0.05, 0.065, 0.09), vec3(0.95, 0.97, 1.0), daylight);
    light = mix(light, vec3(0.8, 0.36, 0.16), exp(-pow(solar / 0.15, 2.0)) * 0.48);
    light *= 0.86 + 0.14 * edge;
    gl_FragColor = vec4(light, smoothstep(0.07, 0.88, density) * 0.83);
  }
`;

export const atmosphereFragment = /* glsl */ `
  uniform vec3 uSunDirection;
  varying vec2 vUv;
  varying vec3 vNormal, vWorld, vTangent;
  #include <common>
  #include <logdepthbuf_pars_fragment>
  void main() {
    #include <logdepthbuf_fragment>
    vec3 N = normalize(vNormal), V = normalize(cameraPosition - vWorld);
    float mu = abs(dot(N, V));
    float rim = pow(1.0 - mu, 3.5) * smoothstep(0.0, 0.20, mu);
    float solar = dot(N, normalize(uSunDirection));
    float lit = smoothstep(-0.32, 0.45, solar);
    float sunset = exp(-pow(solar / 0.23, 2.0));
    vec3 scatter = mix(vec3(0.05, 0.23, 0.65), vec3(0.22, 0.52, 1.0), lit);
    scatter = mix(scatter, vec3(1.0, 0.28, 0.06), sunset * 0.82);
    gl_FragColor = vec4(scatter, rim * (0.055 + lit * 0.54 + sunset * 0.20));
  }
`;

// 多层日冕按视线距日心的距离衰减，外缘也连续收敛。
export const coronaFragment = /* glsl */ `
  uniform float uScale;
  varying vec3 vNormal, vWorld;
  #include <common>
  #include <logdepthbuf_pars_fragment>
  void main() {
    #include <logdepthbuf_fragment>
    float mu = abs(dot(normalize(vNormal), normalize(cameraPosition - vWorld)));
    float impact = sqrt(max(0.0, 1.0 - mu * mu)) * uScale;
    float glow = exp(-max(0.0, impact - 1.0) * 5.0) * smoothstep(0.0, 0.28, mu);
    gl_FragColor = vec4(vec3(1.0, 0.43, 0.09), glow * 0.10);
  }
`;
