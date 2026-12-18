// 古舆图 · 浅绛山水 调色板
export const PAL = {
  paper: '#efe5cf',
  paperLight: '#f6efdf',
  paperDark: '#e0d2b2',
  sea: '#e6e3d2',
  seaDeep: '#dcdccb',
  ink: '#2c261f',
  inkSoft: 'rgba(44,38,31,0.55)',
  inkFaint: 'rgba(44,38,31,0.22)',
  indigo: '#3f5b6b',
  indigoFaint: 'rgba(63,91,107,0.16)',
  ochre: '#b07a4a',
  ochreLight: '#e7d2a6',
  vermilion: '#c23b22',
  mist: 'rgba(246,241,229,0.82)',
  cloudFill: '#f7f2e6',
  font: '"LXGW WenKai Screen", "Kaiti SC", "STKaiti", "KaiTi", "Songti SC", serif',
};

export const SEAL_CHAR: Record<string, string> = {
  deepseek: '鱼',
  gpt: '龙',
  claude: '克',
  gemini: '米',
  grok: '姐',
};

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function rgba(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
