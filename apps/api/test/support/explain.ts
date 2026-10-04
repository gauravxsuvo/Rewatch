import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { DbExecutor } from '../../src/db/client';
import type { TestContext } from './app';

/** Helpers of the volume suites: run a repository function through EXPLAIN ANALYZE and read the plan. */

export type PlanNode = {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Actual Rows': number;
  'Actual Loops': number;
  'Actual Total Time'?: number;
  Plans?: PlanNode[];
};

export type Plan = { 'Execution Time': number; Plan: PlanNode };

export const flatten = (node: PlanNode): PlanNode[] => [
  node,
  ...(node.Plans ?? []).flatMap(flatten),
];

const dialect = new PgDialect();

/**
 * Runs a repository function against a connection that explains instead of answering, three
 * times, and keeps the fastest: the structure of a plan is what is asserted, and its time is a
 * budget that a stall of a busy machine (the whole suite runs at once) must not fail. A function
 * that runs several statements gives the plan of the last.
 */
export function explainer(ctx: () => TestContext) {
  return async function explain(run: (db: DbExecutor) => Promise<unknown>): Promise<Plan> {
    let plan: Plan | undefined;
    const capture = {
      execute: async (query: SQL) => {
        const { sql: text, params } = dialect.sqlToQuery(query);
        const result = await ctx().database.pool.query(
          `EXPLAIN (ANALYZE, FORMAT JSON) ${text}`,
          params,
        );
        plan = result.rows[0]['QUERY PLAN'][0];
        return { rows: [], rowCount: 0 };
      },
    } as unknown as DbExecutor;
    let best: Plan | undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await run(capture);
      if (!best || plan!['Execution Time'] < best['Execution Time']) best = plan;
    }
    return best!;
  };
}

/** The slowest nodes of a plan, for the message of a failed time budget. */
export const slowest = (plan: Plan) =>
  flatten(plan.Plan)
    .map((n) => ({ n, ms: (n['Actual Total Time'] ?? 0) * n['Actual Loops'] }))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 5)
    .map(
      ({ n, ms }) =>
        n['Node Type'] +
        ' ' +
        (n['Index Name'] ?? n['Relation Name'] ?? '') +
        ' ' +
        ms.toFixed(0) +
        'ms rows=' +
        n['Actual Rows'] +
        ' loops=' +
        n['Actual Loops'],
    )
    .join(' | ');

export const scansOf = (plan: PlanNode, relation: string) =>
  flatten(plan).filter(
    (node) => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === relation,
  );
