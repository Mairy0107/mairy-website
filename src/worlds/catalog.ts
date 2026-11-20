export interface BodyDefinition {
  id: string; name: string; english: string; type: string; diameter: string; period: string; description: string;
  radius: number; orbit: number; year: number; color: string;
}

// 尺度经压缩用于连续漫游；信息面板展示真实天文近似值。
export const BODIES: readonly BodyDefinition[] = [
  { id: 'sun', name: '太阳', english: 'Sun', type: '恒星 · G 型主序星', diameter: '1,392,700 km', period: '约 2.3 亿年（绕银心）', description: '太阳系的能量来源。核心的核聚变让这颗恒星持续发光。', radius: 6, orbit: 0, year: 0, color: '#ffb75c' },
  { id: 'mercury', name: '水星', english: 'Mercury', type: '类地行星', diameter: '4,879 km', period: '88 天', description: '最靠近太阳的行星，布满撞击坑的表面记录着漫长历史。', radius: 0.65, orbit: 13, year: 0.24, color: '#a3998a' },
  { id: 'venus', name: '金星', english: 'Venus', type: '类地行星', diameter: '12,104 km', period: '224.7 天', description: '厚重的二氧化碳大气包裹着炽热地表，是天空中明亮的邻居。', radius: 1.05, orbit: 19, year: 0.615, color: '#d6b778' },
  { id: 'earth', name: '地球', english: 'Earth', type: '类地行星', diameter: '12,742 km', period: '365.25 天', description: '海洋、陆地与云层交织的家园。转向背日的一侧，可以看见城市的微光。', radius: 1.15, orbit: 27, year: 1, color: '#2d78a5' },
  { id: 'mars', name: '火星', english: 'Mars', type: '类地行星', diameter: '6,779 km', period: '687 天', description: '铁氧化物赋予火星红色外表。两极冰盖与干涸河道提示着过去的水。', radius: 0.85, orbit: 36, year: 1.88, color: '#b96543' },
  { id: 'jupiter', name: '木星', english: 'Jupiter', type: '气态巨行星', diameter: '139,820 km', period: '11.86 年', description: '太阳系最大的行星，大气条带与延续数百年的风暴构成鲜明轮廓。', radius: 3.6, orbit: 53, year: 11.86, color: '#c3a88c' },
  { id: 'saturn', name: '土星', english: 'Saturn', type: '气态巨行星', diameter: '116,460 km', period: '29.45 年', description: '无数冰粒和岩屑组成宽阔的环。环面薄得惊人，边缘视角尤其独特。', radius: 3, orbit: 76, year: 29.45, color: '#c7b78d' },
  { id: 'uranus', name: '天王星', english: 'Uranus', type: '冰巨行星', diameter: '50,724 km', period: '84.02 年', description: '甲烷使大气呈现青色。极大的自转轴倾角让它近乎侧躺着公转。', radius: 2, orbit: 98, year: 84.02, color: '#9acbca' },
  { id: 'neptune', name: '海王星', english: 'Neptune', type: '冰巨行星', diameter: '49,244 km', period: '164.8 年', description: '遥远的蓝色行星。寒冷的大气中仍有强劲的风与不断演化的风暴。', radius: 1.9, orbit: 119, year: 164.8, color: '#4263bf' },
  { id: 'moon', name: '月球', english: 'Moon', type: '地球的天然卫星', diameter: '3,475 km', period: '27.3 天（绕地球）', description: '月海与陨石坑铺陈在表面。月球以几乎相同的一面朝向地球。', radius: 0.31, orbit: 3.4, year: 0.075, color: '#b6b5ae' },
];

/** 固定种子随机数使程序纹理和银河在刷新后保持一致。 */
export function seededRandom(seed = 37): () => number {
  return () => {
    seed = Math.imul(1664525, seed) + 1013904223 | 0;
    return (seed >>> 0) / 4294967296;
  };
}

/** 四条旋臂与薄盘厚度形成银河，绝非均匀球壳。 */
export function spiralPositions(count: number, seed = 91): Float32Array {
  const random = seededRandom(seed);
  const positions = new Float32Array(count * 3);
  for (let index = 0; index < count; index++) {
    const radius = 70 + Math.pow(random(), 0.7) * 6800;
    const angle = index % 4 * Math.PI / 2 + Math.log(1 + radius / 160) * 1.45 + (random() - 0.5) * 0.4;
    positions[index * 3] = Math.cos(angle) * radius;
    positions[index * 3 + 1] = (random() - 0.5) * (35 + 240 * Math.exp(-radius / 900));
    positions[index * 3 + 2] = Math.sin(angle) * radius;
  }
  return positions;
}
