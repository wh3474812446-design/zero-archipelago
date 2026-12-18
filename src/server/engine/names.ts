// 名字池（随机生成，开跑前可在 config/game.config.json 覆盖岛名与主角名）。
import type { Rng } from '../../shared/rng.ts';
import type { Biome, SettlementKind } from '../../shared/types.ts';

export const MAIN_ISLAND_NAMES = ['苍洲', '赤屿', '澜丘', '雾岬', '鲸墟', '青隅', '蓬丘', '玄礁', '白汀', '炎屿', '霜洲', '鹤渚'];
export const ISLET_NAMES = ['孤礁', '沉船滩', '星石屿', '雁岩', '潮生洲', '龟背礁', '骨贝滩', '望夫石', '雷鸣礁'];

export const HERO_NAMES: { name: string; sex: 'm' | 'f' }[] = [
  { name: '阿深', sex: 'm' },
  { name: '砚白', sex: 'm' },
  { name: '青禾', sex: 'f' },
  { name: '鹿鸣', sex: 'm' },
  { name: '星回', sex: 'm' },
  { name: '小满', sex: 'f' },
  { name: '云栖', sex: 'f' },
  { name: '远帆', sex: 'm' },
  { name: '采薇', sex: 'f' },
  { name: '澄', sex: 'f' },
];

const FEMALE = [
  '阿莼', '芷', '蘅', '晞', '汀兰', '苇娘', '阿杏', '阿穗', '鹭', '鸢', '蕖', '菱', '荇', '蔓', '葵', '芩', '葭', '阿螺',
  '雪芽', '秋荻', '春溪', '映水', '拾贝', '晚萤', '星禾', '素纨', '茵', '苓', '栀', '蘩', '萱', '槿', '榴娘', '麦娘',
  '鱼姑', '珠', '贝儿', '潮音', '渔歌', '莲生', '月牙', '谷雨', '白露', '芒种', '阿桑', '阿蒲', '阿芦', '阿荷', '阿柳',
  '阿梅', '采菱', '织云', '灯儿', '火塘', '石榴', '青萍', '小雀', '阿蝉', '霁月', '寒枝',
];
const MALE = [
  '石生', '苇生', '柘', '禾丰', '竹影', '越', '岚', '霁', '舟', '楫', '礁生', '海宁', '松年', '阿栗', '阿麦', '阿鲤',
  '阿岩', '阿樵', '阿陶', '阿犁', '大川', '山樵', '野火', '赤柏', '青崖', '渡', '衡', '骁', '牧', '耕', '峻', '拓',
  '黑石', '白鹿', '苍鹰', '夜狐', '长弓', '鸣镝', '磐', '惊蛰', '立夏', '冬至', '寒露', '阿蛮', '阿牛', '阿虎', '阿豹',
  '阿狼', '斧头', '老桨', '铁背', '鱼骨', '火石', '风歌', '望潮', '守田', '砺', '岱', '泓', '濯',
];

const PREFIX = [
  '东', '西', '南', '北', '上', '下', '大', '小', '青', '白', '赤', '黑', '黄', '苍', '石', '松', '柳', '芦', '鹿', '熊',
  '鹰', '鹤', '渔', '盐', '泉', '风', '雾', '月', '日', '桑', '竹', '枫', '栗', '荻', '蒲', '龟', '蛇', '虎', '羊', '鸦',
  '雁', '樵', '陶', '火', '雷', '云', '霞', '晴', '寒', '暖', '长', '深', '回', '曲', '双', '三', '九', '千', '红', '老',
];
const SUFFIX_COAST = ['湾', '滩', '岬', '浦', '矶', '渚', '汀', '港', '澳'];
const SUFFIX: Record<Biome, string[]> = {
  plains: ['原', '坪', '野', '甸', '畈', '田'],
  forest: ['林', '樾', '薮', '丛', '木'],
  hills: ['冈', '丘', '坡', '陵', '坳'],
  mountains: ['岭', '峰', '嶂', '崖', '岩'],
  marsh: ['泽', '洼', '淖', '沼', '塘'],
};

export const NPC_ROLES = ['渔夫', '猎手', '陶匠', '织女', '巫祝', '樵夫', '采药人', '石匠', '船匠', '歌者', '少年', '牧人'];

export const PIRATE_NAMES = ['黑帆帮', '鲨牙帮', '赤浪帮', '海蛇众', '鬼鲛帮'];
export const GUARDIAN_NAMES = ['守墓人', '石面祭团', '无言者', '骨笛众'];
export const MERCHANT_SHIPS = [
  { name: '长风', captain: '老盐' },
  { name: '沧浪', captain: '贝娘' },
  { name: '白鹭', captain: '独眼葛' },
];

export class NamePool {
  private used = new Set<string>();

  constructor(private rng: Rng) {}

  reserve(name: string): void {
    this.used.add(name);
  }

  person(sex: 'm' | 'f'): string {
    const pool = sex === 'f' ? FEMALE : MALE;
    for (let i = 0; i < 40; i++) {
      const n = this.rng.pick(pool);
      if (!this.used.has(n)) {
        this.used.add(n);
        return n;
      }
    }
    // 名字池耗尽时加序号，仍保证唯一
    for (let k = 2; ; k++) {
      const n = `${this.rng.pick(pool)}${['二', '三', '四', '五', '六', '七', '八', '九'][k % 8]}`;
      if (!this.used.has(n)) {
        this.used.add(n);
        return n;
      }
    }
  }

  region(biome: Biome, coastal: boolean, taken: Set<string>): string {
    const suffixes = coastal && this.rng.chance(0.6) ? SUFFIX_COAST : SUFFIX[biome];
    for (let i = 0; i < 60; i++) {
      const n = this.rng.pick(PREFIX) + this.rng.pick(suffixes);
      if (!taken.has(n)) {
        taken.add(n);
        return n;
      }
    }
    for (let i = 0; ; i++) {
      const n = this.rng.pick(PREFIX) + this.rng.pick(PREFIX) + this.rng.pick(suffixes);
      if (!taken.has(n)) {
        taken.add(n);
        return n;
      }
    }
  }
}

export function settlementName(rng: Rng, regionName: string, kind: SettlementKind): string {
  const base = regionName.slice(0, 2);
  switch (kind) {
    case 'village':
      return base + rng.pick(['社', '聚', '村', '屯']);
    case 'fishing':
      return base + rng.pick(['渔寨', '渔村', '网屯']);
    case 'hamlet':
      return base + rng.pick(['猎寨', '山寨', '樵寨']);
    case 'temple':
      return base + rng.pick(['神祠', '祭台', '巫祠']);
    case 'pirate_cove':
      return rng.pick(['黑帆坞', '鲨牙寨', '暗礁窝', '鬼鲛坞']);
    case 'trade_post':
      return base + rng.pick(['埠', '市', '津']);
    case 'founded':
      return base + rng.pick(['新聚', '新邑', '新寨']);
  }
}
