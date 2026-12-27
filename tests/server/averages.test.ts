import { expect, test } from 'vitest';
import { labAverages } from '@/server/averages';
import { parseRecord, type Json } from '@/server/fhir';
import type { StoredRecord } from '@/server/records';

let count = 0;
function result(value: number, date: string, { unit = 'mg/dL', code = '18262-6', ...quantity }: Json = {}) {
  count += 1;
  const id = `r${count}`;
  const raw = {
    resourceType: 'Observation',
    id,
    category: [{ coding: [{ code: 'laboratory' }] }],
    code: { coding: [{ code, display: 'LDL' }] },
    effectiveDateTime: date,
    valueQuantity: { value, unit, ...quantity },
  };
  return { ...parseRecord(raw)!, id, connection_id: 'c', listed: true, source: 'Lab' } as StoredRecord;
}

test('averages the results of one test, oldest first', () => {
  const [average, ...others] = labAverages([result(120, '2026-11-01'), result(101, '2026-01-01')]);

  expect(others).toEqual([]);
  expect(average).toMatchObject({ title: 'LDL', unit: 'mg/dL', value: 110.5, value_text: '110.5' });
  expect(average!.results.map((item) => item.date)).toEqual(['2026-01-01', '2026-11-01']);
});

test.each([
  ['different units', result(3.1, '2026-01-01', { unit: 'mmol/L' })],
  ['different tests', result(100, '2026-01-01', { code: '2093-3' })],
  ['a result without a date', result(100, '')],
  ['a result that is only a limit', result(10, '2026-01-01', { comparator: '<' })],
])('gives no average for %s', (_, other) => {
  expect(labAverages([result(120, '2026-11-01'), other])).toEqual([]);
});

test('ignores observations that are not labs', () => {
  const vitals = [result(70, '2026-01-01'), result(80, '2026-02-01')];
  expect(labAverages(vitals.map((item) => ({ ...item, category: 'vital' })))).toEqual([]);
});
