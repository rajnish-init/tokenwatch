import { appendFileSync, existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// Append-only JSONL ledger. One line per upstream request.
export class Ledger {
  constructor(file) {
    this.file = file;
    mkdirSync(dirname(file), { recursive: true });
  }

  record(entry) {
    const line = { ts: new Date().toISOString(), ...entry };
    appendFileSync(this.file, JSON.stringify(line) + '\n');
    return line;
  }

  entries() {
    if (!existsSync(this.file)) return [];
    return readFileSync(this.file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  }

  reset() {
    writeFileSync(this.file, '');
  }

  // period: 'day' | 'month' | 'all'
  spent(period = 'month', now = new Date()) {
    const start = periodStart(period, now);
    return this.entries()
      .filter((e) => !start || new Date(e.ts) >= start)
      .reduce((sum, e) => sum + (e.cost || 0), 0);
  }

  summary(period = 'month', now = new Date()) {
    const start = periodStart(period, now);
    const byModel = {};
    let total = 0;
    let requests = 0;
    for (const e of this.entries()) {
      if (start && new Date(e.ts) < start) continue;
      const k = e.model || 'unknown';
      byModel[k] ??= { requests: 0, inputTokens: 0, outputTokens: 0, cost: 0 };
      byModel[k].requests++;
      byModel[k].inputTokens += e.inputTokens || 0;
      byModel[k].outputTokens += e.outputTokens || 0;
      byModel[k].cost += e.cost || 0;
      total += e.cost || 0;
      requests++;
    }
    return { period, total, requests, byModel };
  }
}

export function periodStart(period, now = new Date()) {
  if (period === 'day') return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === 'month') return new Date(now.getFullYear(), now.getMonth(), 1);
  return null;
}
