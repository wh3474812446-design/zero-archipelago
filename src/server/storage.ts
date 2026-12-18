// 存档与回合日志：data/saves/<局id>/{map.json,state.json,turns/T0001.json}
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GameState, WorldMap } from '../shared/types.ts';

export interface TurnLog {
  turn: number;
  year: number;
  seats: Record<
    string,
    {
      player: string;
      system?: string;
      prompt: string;
      raw: string;
      thinking?: string;
      attempts: number;
      error?: string;
      parsed?: unknown;
      receipt?: unknown;
      ms: number;
    }
  >;
  narrator?: { prompt?: string; raw?: string; error?: string };
  events: unknown[];
}

export class Storage {
  constructor(private root: string) {
    mkdirSync(join(root, 'saves'), { recursive: true });
  }

  private dir(id: string): string {
    return join(this.root, 'saves', id);
  }

  private writeAtomic(path: string, data: string): void {
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, data);
    renameSync(tmp, path);
  }

  saveMap(id: string, map: WorldMap): void {
    mkdirSync(join(this.dir(id), 'turns'), { recursive: true });
    this.writeAtomic(join(this.dir(id), 'map.json'), JSON.stringify(map));
    this.writeAtomic(join(this.root, 'saves', 'latest'), id);
  }

  saveState(state: GameState): void {
    mkdirSync(join(this.dir(state.id), 'turns'), { recursive: true });
    this.writeAtomic(join(this.dir(state.id), 'state.json'), JSON.stringify(state));
  }

  saveTurnLog(id: string, log: TurnLog): void {
    mkdirSync(join(this.dir(id), 'turns'), { recursive: true });
    this.writeAtomic(join(this.dir(id), 'turns', `T${String(log.turn).padStart(4, '0')}.json`), JSON.stringify(log, null, 1));
  }

  readTurnLog(id: string, turn: number): TurnLog | null {
    const p = join(this.dir(id), 'turns', `T${String(turn).padStart(4, '0')}.json`);
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, 'utf8')) as TurnLog;
  }

  loadLatest(): { map: WorldMap; state: GameState } | null {
    const latest = join(this.root, 'saves', 'latest');
    if (!existsSync(latest)) return null;
    const id = readFileSync(latest, 'utf8').trim();
    const mapPath = join(this.dir(id), 'map.json');
    const statePath = join(this.dir(id), 'state.json');
    if (!existsSync(mapPath) || !existsSync(statePath)) return null;
    try {
      return {
        map: JSON.parse(readFileSync(mapPath, 'utf8')) as WorldMap,
        state: JSON.parse(readFileSync(statePath, 'utf8')) as GameState,
      };
    } catch (e) {
      throw new Error(`存档 ${id} 损坏，无法读取：${(e as Error).message}`);
    }
  }

  writeExport(id: string, name: string, content: string): string {
    const p = join(this.dir(id), name);
    this.writeAtomic(p, content);
    return p;
  }
}
