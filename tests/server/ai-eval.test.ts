/** Checks the evaluation itself. Running it for real needs an API key and costs money. */

import { expect, test } from 'vitest';
import cases from '../../data/eval-questions.json';
import { failures, type Case } from '../../scripts/ai-eval-scoring';
import { ensureDemoPatients } from '@/server/demo';
import { demoRecords } from './browser';

test('the expected citations exist in the demo record', async () => {
  await ensureDemoPatients();
  const titles = (await demoRecords('maya-patel')).map((record) => record.title);

  expect(cases).toHaveLength(22);
  expect(new Set(cases.map(({ id }) => id)).size).toBe(22);
  for (const { cites = [], cites_any: citesAny = [] } of cases as Case[]) {
    expect(titles).toEqual(expect.arrayContaining([...cites, ...citesAny]));
  }
});

test('scoring finds each kind of mistake', () => {
  const answer = { statements: [{ text: 'It was 134.', sources: [], averages: [] }], notices: [] };

  expect(failures({ contains: ['134'], excludes: ['cured'] }, answer)).toEqual([]);
  expect(failures({ contains: ['48'] }, answer)).toEqual(['missing text: 48']);
  expect(failures({ excludes: ['134'] }, answer)).toEqual(['forbidden text: 134']);
  expect(failures({ notices: ['missing'] }, answer)).toEqual(['no notice: missing']);
  expect(failures({ cites: ['Glucose'] }, answer)).toEqual(['not cited: Glucose']);
  expect(failures({ cites_any: ['Glucose', 'ALT'] }, answer)).toEqual(['cited none of: Glucose, ALT']);
  expect(failures({ no_statements: true }, answer)).toHaveLength(1);
});
