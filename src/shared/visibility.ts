// 信息分层（方案 §8.3）：事件对某席是否可见。服务器组装提示词和客户端视角切换共用这一份规则。
import type { GameEvent, GameState, SeatId } from './types.ts';

export function eventVisibleTo(s: GameState, e: GameEvent, seat: SeatId): boolean {
  switch (e.vis.scope) {
    case 'dm':
      return false;
    case 'private':
      return e.vis.seats.includes(seat);
    case 'public': {
      if (e.seats.includes(seat)) return true;
      if (!e.vis.islands || e.vis.islands.length === 0) return true;
      const st = s.seats[seat];
      // 公共事件只在“这件事发生的岛”对该席已确认存在、且该席在岛上有人或已登陆时可见
      return e.vis.islands.some((id) => {
        const k = st.knowledge[id];
        return !!k && k.level >= 3 && (k.landed || id === st.homeIslandId || st.explored.some((r) => r.startsWith(`${id}-`)));
      });
    }
  }
}
