import { getDatabase } from '../sqlite.js';

export type CostType = 'estimate' | 'actual';
export type CostCategory = 'llm' | 'tts' | 'visual' | 'music' | 'research' | 'encoding' | 'other';

export interface Cost {
  id: number;
  jobId: string;
  type: CostType;
  category: CostCategory;
  amount: number;
  units?: string;
  quantity?: number;
  createdAt: string;
}

export interface CostSummary {
  total: number;
  byCategory: Record<CostCategory, number>;
  details: Cost[];
}

export function recordCost(
  jobId: string,
  type: CostType,
  category: CostCategory,
  amount: number,
  units?: string,
  quantity?: number
): void {
  const db = getDatabase();
  const stmt = db.prepare(`
    INSERT INTO costs (job_id, type, category, amount, units, quantity)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  stmt.run(jobId, type, category, amount, units || null, quantity || null);
}

export function getCostsForJob(jobId: string, type?: CostType): Cost[] {
  const db = getDatabase();
  let stmt;
  let rows: Record<string, unknown>[];

  if (type) {
    stmt = db.prepare('SELECT * FROM costs WHERE job_id = ? AND type = ?');
    rows = stmt.all(jobId, type) as Record<string, unknown>[];
  } else {
    stmt = db.prepare('SELECT * FROM costs WHERE job_id = ?');
    rows = stmt.all(jobId) as Record<string, unknown>[];
  }

  return rows.map(mapRowToCost);
}

export function getCostSummary(jobId: string, type: CostType): CostSummary {
  const costs = getCostsForJob(jobId, type);

  const byCategory: Record<CostCategory, number> = {
    llm: 0,
    tts: 0,
    visual: 0,
    music: 0,
    research: 0,
    encoding: 0,
    other: 0,
  };

  let total = 0;

  for (const cost of costs) {
    byCategory[cost.category] += cost.amount;
    total += cost.amount;
  }

  return { total, byCategory, details: costs };
}

export function getTotalCostForChannel(channelSlug: string, type: CostType): number {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT SUM(c.amount) as total
    FROM costs c
    JOIN jobs j ON c.job_id = j.id
    WHERE j.channel_slug = ? AND c.type = ?
  `);
  const row = stmt.get(channelSlug, type) as { total: number | null };
  return row.total || 0;
}

export function getCostBreakdownForChannel(
  channelSlug: string,
  type: CostType
): Record<CostCategory, number> {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT c.category, SUM(c.amount) as total
    FROM costs c
    JOIN jobs j ON c.job_id = j.id
    WHERE j.channel_slug = ? AND c.type = ?
    GROUP BY c.category
  `);
  const rows = stmt.all(channelSlug, type) as Array<{ category: CostCategory; total: number }>;

  const breakdown: Record<CostCategory, number> = {
    llm: 0,
    tts: 0,
    visual: 0,
    music: 0,
    research: 0,
    encoding: 0,
    other: 0,
  };

  for (const row of rows) {
    breakdown[row.category] = row.total;
  }

  return breakdown;
}

function mapRowToCost(row: Record<string, unknown>): Cost {
  return {
    id: row.id as number,
    jobId: row.job_id as string,
    type: row.type as CostType,
    category: row.category as CostCategory,
    amount: row.amount as number,
    units: row.units as string | undefined,
    quantity: row.quantity as number | undefined,
    createdAt: row.created_at as string,
  };
}

export function formatCostSummary(summary: CostSummary): string {
  const lines: string[] = [];

  lines.push(`Total: $${summary.total.toFixed(4)}`);
  lines.push('');
  lines.push('By Category:');

  for (const [category, amount] of Object.entries(summary.byCategory)) {
    if (amount > 0) {
      lines.push(`  ${category}: $${amount.toFixed(4)}`);
    }
  }

  return lines.join('\n');
}
