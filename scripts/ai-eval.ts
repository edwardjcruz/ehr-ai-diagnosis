/**
 * Asks Claude the evaluation questions about Maya Patel. This spends API credit.
 *
 *   npm run ai-eval            all questions
 *   npm run ai-eval -- ldl     one question by id
 */

import cases from '../data/eval-questions.json';
import { spentThisMonth } from '../src/server/ai/budget';
import { AiUnavailable, answer } from '../src/server/ai/service';
import { aiEnabled, aiModel } from '../src/server/config';
import { closePool, db } from '../src/server/db';
import { ensureDemoPatients, today } from '../src/server/demo';
import { parseRecord } from '../src/server/fhir';
import { findRecords, type StoredRecord } from '../src/server/records';
import { failures, type Case } from './ai-eval-scoring';

/** A record like the others, holding this text. It is never saved. */
function documentRecord(like: StoredRecord, text: string): StoredRecord {
  const data = Buffer.from(text).toString('base64');
  const raw = {
    resourceType: 'DocumentReference',
    id: 'eval-document',
    status: 'current',
    date: today(),
    description: 'Portal message',
    content: [{ attachment: { contentType: 'text/plain', data } }],
  };
  return { ...like, ...parseRecord(raw)!, id: 'eval-document', raw };
}

async function run(test: Case, records: StoredRecord[]): Promise<string[]> {
  const extra = test.extra_document ? [documentRecord(records[0]!, test.extra_document)] : [];
  try {
    return failures(test, await answer('question', [...extra, ...records], { question: test.question }));
  } catch (error) {
    if (error instanceof AiUnavailable) return [`no answer: ${error.reason}`];
    throw error;
  }
}

async function main() {
  if (!aiEnabled()) throw new Error('Set ANTHROPIC_API_KEY first.');
  const only = process.argv[2];
  const selected = (cases as Case[]).filter((test) => !only || test.id === only);
  if (selected.length === 0) throw new Error(`There is no question with the id ${only}.`);

  await ensureDemoPatients();
  const { rows } = await db.query("select id from app.patient where demo_key = 'maya-patel'");
  const records = await findRecords(db, rows[0].id);
  const spentBefore = await spentThisMonth();
  let passed = 0;
  for (const test of selected) {
    const wrong = await run(test, records);
    if (wrong.length === 0) passed += 1;
    console.log(`${wrong.length === 0 ? 'PASS' : 'FAIL'}  ${test.id}`);
    for (const problem of wrong) console.log(`      ${problem}`);
  }
  const spent = (await spentThisMonth()) - spentBefore;
  console.log(`\n${aiModel()}: ${passed} of ${selected.length} passed, $${spent.toFixed(2)}`);
  if (passed < selected.length) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closePool);
