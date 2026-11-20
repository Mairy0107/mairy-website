// 本地手绘地理轮廓仅用于艺术可视化，多尺度球面噪声生成海岸、地貌与云系。
const CONTINENTS = [
  [[-168,72],[-153,71],[-142,69],[-128,70],[-118,75],[-96,73],[-86,68],[-65,60],[-53,51],[-66,46],[-76,45],[-80,33],[-81,25],[-86,30],[-91,29],[-97,23],[-87,21],[-83,11],[-77,8],[-82,8],[-91,16],[-104,20],[-110,30],[-117,32],[-124,42],[-128,51],[-137,59],[-151,60],[-163,55],[-168,61]],
  [[-81,12],[-72,11],[-62,10],[-59,6],[-51,3],[-48,-1],[-35,-6],[-38,-14],[-40,-22],[-48,-28],[-53,-34],[-62,-41],[-68,-55],[-74,-51],[-75,-40],[-72,-28],[-75,-15],[-81,-5]],
  [[-17,35],[-5,36],[10,37],[12,32],[23,32],[32,31],[35,23],[43,12],[51,11],[46,3],[40,-10],[35,-20],[32,-28],[24,-35],[18,-34],[13,-24],[11,-16],[13,-5],[9,4],[2,5],[-6,5],[-15,11],[-17,22]],
  [[-10,36],[-9,43],[-2,44],[-5,49],[3,51],[9,55],[7,60],[16,69],[28,71],[31,65],[45,68],[60,69],[73,72],[97,77],[113,73],[132,71],[144,63],[160,61],[178,67],[179,60],[163,55],[156,50],[144,45],[138,36],[128,40],[123,33],[122,24],[113,21],[109,14],[105,9],[104,1],[100,5],[98,17],[92,22],[87,21],[80,8],[75,13],[72,22],[65,25],[58,23],[52,16],[44,12],[36,30],[32,35],[27,40],[24,38],[22,41],[17,40],[13,45],[8,44],[3,42]],
  [[112,-22],[114,-16],[123,-14],[131,-12],[137,-17],[142,-11],[145,-18],[152,-25],[154,-29],[150,-36],[141,-39],[134,-33],[127,-33],[117,-35],[114,-30]],
  [[-53,59],[-43,61],[-40,68],[-23,71],[-19,78],[-31,83],[-48,82],[-60,76],[-58,68]],
  [[47,-13],[51,-17],[49,-25],[44,-25],[44,-20]],
  [[-8,50],[-4,51],[-5,55],[-3,59],[-7,58],[-10,54]],
  [[130,31],[134,34],[137,37],[141,41],[145,44],[143,39],[139,35],[133,32]],
  [[95,5],[102,0],[106,-6],[104,-6],[98,-1]],
  [[109,7],[117,7],[119,0],[115,-4],[110,-2]],
  [[130,-3],[141,-2],[151,-7],[148,-10],[137,-8]],
  [[166,-34],[178,-38],[174,-43],[167,-47],[166,-44],[172,-39]],
];

/** 平滑阈值用于海岸过渡、积雪和云层厚薄。 */
function smooth(a: number, b: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** 整数散列避免随机依赖，使纹理刷新及测试结果一致。 */
function hash(x: number, y: number, z: number): number {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  n = Math.imul(n ^ n >>> 13, 1274126177);
  return ((n ^ n >>> 16) >>> 0) / 4294967295;
}

/** 三维连续噪声在球面采样，日期变更线和两极没有纹理接缝。 */
export function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const a = smooth(0, 1, x - ix), b = smooth(0, 1, y - iy), c = smooth(0, 1, z - iz);
  const x00 = hash(ix, iy, iz) * (1 - a) + hash(ix + 1, iy, iz) * a;
  const x10 = hash(ix, iy + 1, iz) * (1 - a) + hash(ix + 1, iy + 1, iz) * a;
  const x01 = hash(ix, iy, iz + 1) * (1 - a) + hash(ix + 1, iy, iz + 1) * a;
  const x11 = hash(ix, iy + 1, iz + 1) * (1 - a) + hash(ix + 1, iy + 1, iz + 1) * a;
  return (x00 * (1 - b) + x10 * b) * (1 - c) + (x01 * (1 - b) + x11 * b) * c;
}

/** 分形叠加提供从大陆尺度到细小山脊的不同频率。 */
function fractal(x: number, y: number, z: number, octaves = 4): number {
  let sum = 0, amplitude = 0.55, weight = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise3(x, y, z) * amplitude; weight += amplitude;
    x = x * 2.03 + 17; y = y * 2.03 - 11; z = z * 2.03 + 5;
    amplitude *= 0.5;
  }
  return sum / weight;
}

/** 粗网格计算带符号海岸距离，像素阶段插值，避免逐像素遍历所有边。 */
function coastGrid(): Float32Array {
  const grid = new Float32Array(360 * 181);
  for (let y = 0; y <= 180; y++) for (let x = 0; x < 360; x++) {
    const lon = x - 180, lat = 90 - y;
    let union = -180;
    for (const polygon of CONTINENTS) {
      let inside = false, distance = Infinity;
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [ax, ay] = polygon[j], [bx, by] = polygon[i];
        if ((ay > lat) !== (by > lat) && lon < (bx - ax) * (lat - ay) / (by - ay) + ax) inside = !inside;
        const dx = bx - ax, dy = by - ay;
        const t = Math.max(0, Math.min(1, ((lon - ax) * dx + (lat - ay) * dy) / (dx * dx + dy * dy)));
        distance = Math.min(distance, Math.hypot(lon - ax - dx * t, lat - ay - dy * t));
      }
      union = Math.max(union, inside ? distance : -distance);
    }
    // 南极海岸也有曲折，避免原来沿纬线切出一条白色直边。
    grid[y * 360 + x] = Math.max(union, -lat - 73 + Math.sin(lon * 0.07) * 2 + Math.sin(lon * 0.21));
  }
  return grid;
}
let coast: Float32Array | undefined;

/** 插值经纬度距离场，经度循环而纬度在两极夹取。 */
function coastDistance(lon: number, lat: number): number {
  coast ??= coastGrid();
  const u = ((lon + 180) % 360 + 360) % 360, v = Math.max(0, Math.min(180, 90 - lat));
  const x = Math.floor(u), y = Math.min(179, Math.floor(v)), a = u - x, b = v - y;
  const next = (x + 1) % 360;
  return (coast[y * 360 + x] * (1 - a) + coast[y * 360 + next] * a) * (1 - b)
    + (coast[(y + 1) * 360 + x] * (1 - a) + coast[(y + 1) * 360 + next] * a) * b;
}

/** 同一球面地貌用于昼面、起伏、海陆粗糙度和陆地夜灯，两个场景完全复用。 */
export function sampleEarth(longitude: number, latitude: number) {
  const lon = longitude * Math.PI / 180, lat = latitude * Math.PI / 180;
  const x = Math.cos(lat) * Math.cos(lon), y = Math.sin(lat), z = Math.cos(lat) * Math.sin(lon);
  const broad = fractal(x * 3 + 8, y * 3, z * 3);
  const detail = fractal(x * 28, y * 28, z * 28, 3);
  const terrain = fractal(x * 11 + 31, y * 11, z * 11);
  const distance = coastDistance(longitude + (broad - 0.5) * 6, latitude + (terrain - 0.5) * 3) + (detail - 0.5) * 2.6;
  const land = smooth(-0.45, 0.55, distance);
  const dry = smooth(0.48, 0.7, broad + Math.exp(-Math.pow((Math.abs(latitude) - 25) / 13, 2)) * 0.28);
  const ridge = Math.pow(1 - Math.abs(terrain * 2 - 1), 9) * smooth(0.4, 0.7, broad);
  const snow = smooth(62, 79, Math.abs(latitude) + (terrain - 0.5) * 15);
  const shelf = Math.exp(-Math.abs(distance) * 0.7) * (1 - land);
  const ocean = [9 + broad * 6 + shelf * 11, 29 + broad * 13 + shelf * 24, 53 + broad * 21 + shelf * 24];
  const vegetation = [28 + terrain * 52 + dry * 75 + ridge * 35, 57 + terrain * 64 + dry * 15 + ridge * 14, 36 + terrain * 40 + dry * 14 + ridge * 14];
  const day = ocean.map((channel, i) => {
    const soil = vegetation[i] * (1 - snow) + [207, 218, 216][i] * snow;
    return channel * (1 - land) + soil * land + (detail - 0.5) * 6 * land;
  });
  // 风场扭曲和高频细丝代替规则白椭圆；厚云与半透明卷云共存。
  const wind = broad * 2.4 + Math.sin(lat * 6) * 0.5;
  const cloudField = fractal(x * 7 + wind, y * 12 + 43, z * 7 - wind, 4);
  const filament = noise3(x * 70 + terrain * 5, y * 35, z * 70) * 0.16;
  const clouds = smooth(0.49, 0.72, cloudField + filament - 0.04) * 0.9;
  // 城市呈局部聚集，沿海更密集，高纬和干旱内陆减少，不再均匀撒金点。
  const city = smooth(0.58, 0.74, noise3(x * 36 + 71, y * 36, z * 36));
  const light = land > 0.98 && snow < 0.2 && dry < 0.85 && latitude > -52 && hash(Math.round(x * 8000), Math.round(y * 8000), Math.round(z * 8000)) > 0.988 - city * 0.09
    ? city * (0.25 + 0.75 * Math.exp(-Math.abs(distance) / 7)) : 0;
  return { day, land, clouds, light, height: land * (0.25 + terrain * 0.4 + ridge * 0.35), roughness: 0.32 + land * 0.6 };
}

/** 生成离线像素缓冲，浏览器只负责上传本地纹理，测试可直接检查结果。 */
export function generateEarthMaps(width = 1024, height = 512) {
  const maps = {
    day: new Uint8ClampedArray(width * height * 4), night: new Uint8ClampedArray(width * height * 4),
    clouds: new Uint8ClampedArray(width * height * 4), height: new Uint8ClampedArray(width * height * 4),
    roughness: new Uint8ClampedArray(width * height * 4),
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sample = sampleEarth(x / (width - 1) * 360 - 180, 90 - y / (height - 1) * 180);
    const offset = (y * width + x) * 4;
    maps.day.set([...sample.day, 255], offset);
    maps.night.set([255 * sample.light, 190 * sample.light, 105 * sample.light, 255], offset);
    maps.clouds.set([240, 247, 250, sample.clouds * 255], offset);
    maps.height.set([sample.height * 255, sample.height * 255, sample.height * 255, 255], offset);
    maps.roughness.set([sample.roughness * 255, sample.roughness * 255, sample.roughness * 255, 255], offset);
  }
  return maps;
}
