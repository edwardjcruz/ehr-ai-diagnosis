/** Keeps AI spending under a monthly cap. */

import { aiMonthlyBudget } from '../config';
import { db, transaction, type Database } from '../db';

// US dollars per million tokens. Checked 2026-12-22 at
// https://platform.claude.com/docs/en/about-claude/pricing
const PRICES = new Map([
  ['claude-opus-5-6', { input: 4, output: 20 }],
  ['claude-sonnet-5-6', { input: 2, output: 10 }],
]);
const LOCK_ID = 7_301_966;

export class BudgetReached extends Error {}

export function cost(model: string, inputTokens: number, outputTokens: number): number {
  const price = PRICES.get(model);
  if (!price) throw new Error(`Add the price of ${model} before using it.`);
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

export async function spentThisMonth(client: Database = db): Promise<number> {
  const { rows } = await client.query(
    `select coalesce(sum(cost_usd), 0)::float8 as total from app.ai_call
     where created_at >= date_trunc('month', now(), 'UTC')`,
  );
  return rows[0].total;
}

/**
 * Record the highest cost this call could have, or refuse it.
 *
 * The lock makes simultaneous requests take turns, so together they can't pass the cap.
 */
export async function reserve(kind: string, model: string, characters: number, maxOutputTokens: number) {
  // English text averages more than 3 characters per token. 2 leaves a margin.
  const highest = cost(model, Math.ceil(characters / 2), maxOutputTokens);
  return transaction(async (client) => {
    await client.query('select pg_advisory_xact_lock($1)', [LOCK_ID]);
    if ((await spentThisMonth(client)) + highest > aiMonthlyBudget()) throw new BudgetReached();
    const { rows } = await client.query(
      'insert into app.ai_call (kind, model, cost_usd) values ($1, $2, $3) returning id',
      [kind, model, highest],
    );
    return { id: rows[0].id as string, model };
  });
}

/** Replace the reserved amount with what the call cost. */
export async function settle(call: { id: string; model: string }, inputTokens: number, outputTokens: number) {
  await db.query('update app.ai_call set input_tokens = $2, output_tokens = $3, cost_usd = $4 where id = $1', [
    call.id,
    inputTokens,
    outputTokens,
    cost(call.model, inputTokens, outputTokens),
  ]);
}
