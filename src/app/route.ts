export type World = 'galaxy' | 'store' | 'chat';
export type Page = 'select' | 'store' | 'galaxy';
export const WORLDS: readonly World[] = ['galaxy', 'store', 'chat'];

/** 生成可静态托管并保留选择位置的首页地址。 */
export function selectorHash(world: World): string {
  return `#/select?world=${world}`;
}

/** 解析白名单 hash，未知地址回到首页。 */
export function parseRoute(hash: string): { page: Page; world: World; normalized: string } {
  const [path, query = ''] = hash.replace(/^#/, '').split('?');
  if (path === '/store' || path === '/galaxy') {
    const page = path.slice(1) as 'store' | 'galaxy';
    return { page, world: page, normalized: `#/${page}` };
  }
  const candidate = new URLSearchParams(query).get('world');
  const world = WORLDS.find((entry) => entry === candidate) ?? 'galaxy';
  return { page: 'select', world, normalized: selectorHash(world) };
}
