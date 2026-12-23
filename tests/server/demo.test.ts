import { expect, test } from 'vitest';
import { db } from '@/server/db';
import { DEMO_PATIENTS, demoDay, ensureDemoPatients, loadDemoPatient, shiftDates } from '@/server/demo';
import { asText, resultIds } from '@/server/fhir';
import { count, demoRecords } from './browser';

const recordIds = async () => {
  const { rows } = await db.query('select connection_id, resource_type, fhir_id, id from app.record order by 1, 2, 3');
  return rows;
};

test('shifts dates at any depth and leaves other text', () => {
  const before = { a: ['2021-08-20T10:30:00Z', '2021-08-20'], b: 'Seen 2021-08-20', c: 3 };

  expect(shiftDates(before, 1)).toEqual({ a: ['2021-08-21T10:30:00Z', '2021-08-21'], b: 'Seen 2021-08-20', c: 3 });
});

test.each([
  ['2026-12-20T23:59:59Z', '2026-12-14'],
  ['2026-12-21T00:00:00Z', '2026-12-21'],
  ['2026-12-27T12:00:00Z', '2026-12-21'],
])('on %s the demo is dated around %s', (now, day) => {
  expect(demoDay(Date.parse(now))).toBe(day);
});

test('moves the dates and keeps every id, so links keep working', async () => {
  await ensureDemoPatients('2027-03-10');
  const first = await recordIds();
  await ensureDemoPatients('2027-03-11');

  expect(await count('patient')).toBe(3);
  expect(await recordIds()).toEqual(first);
  const [appointment] = await demoRecords('maya-patel', "r.category = 'appointment'");
  expect(appointment?.date).toBe('2027-03-25');
});

test('visitors who arrive together load the patients once', async () => {
  await Promise.all([1, 2, 3, 4].map(() => ensureDemoPatients()));

  expect(await count('patient')).toBe(3);
});

test("Maya's story is current", async () => {
  const maya = DEMO_PATIENTS.find((patient) => patient.key === 'maya-patel')!;
  await loadDemoPatient(db, maya, '2027-03-10');

  const flagged = await demoRecords('maya-patel', "r.flag not in ('', 'normal')");
  expect(flagged.map(({ code, flag, date }) => [code, flag, date]).sort()).toEqual([
    ['1742-6', 'high', '2027-03-08'],
    ['18262-6', 'high', '2027-03-08'],
  ]);
});

test('LDL belongs to the lipid panel', async () => {
  await ensureDemoPatients();
  const ldl = new Set((await demoRecords('maya-patel', "r.code = '18262-6'")).map((record) => record.fhir_id));
  const reports = await demoRecords('maya-patel', "r.resource_type = 'DiagnosticReport'");

  expect(reports.length).toBeGreaterThan(0);
  for (const report of reports) {
    expect(resultIds(report.raw).some((id) => ldl.has(id))).toBe(report.title === 'Lipid Panel');
    expect(report.listed).toBe(true);
  }
  expect(await count('record', "code = '18262-6' and listed")).toBe(0);
  expect(asText(reports[0]!.raw.id)).toBe(reports[0]!.fhir_id);
});
