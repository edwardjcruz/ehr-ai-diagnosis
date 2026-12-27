import { expect, test } from 'vitest';
import { db } from '@/server/db';
import { ensureDemoPatients } from '@/server/demo';
import { fieldSources, valueAt } from '@/server/fhir-paths';
import { Browser, demoRecords, openMaya } from './browser';

async function findRecord(browser: Browser, title: string, category: string) {
  const { results } = await browser.json(`/api/records?category=${category}`);
  const { id } = results.find((record: { title: string }) => record.title === title);
  return browser.json(`/api/records/${id}`);
}

test('health needs the database but no session', async () => {
  expect(await new Browser().json('/api/health')).toEqual({ status: 'ok' });
});

test('the overview sums up the record', async () => {
  const data = await (await openMaya()).json('/api/overview');

  expect(data).toMatchObject({
    patient: { given_name: 'Maya' },
    blood_pressure: { value_text: '118/76', change: -5 },
    heart_rate: { value_text: '72' },
    next_appointment: { title: 'Follow-up visit' },
  });
  expect(data.lab_review.outside_range.map((result: { title: string }) => result.title).sort()).toEqual([
    'Alanine aminotransferase (ALT)',
    'Low Density Lipoprotein Cholesterol',
  ]);
  expect(data.connections.map((item: { name: string }) => item.name)).toEqual(['Maple Clinic', 'Allied Health']);
});

test('a patient without vitals or appointments', async () => {
  const browser = new Browser();
  await browser.open('jenee-turcotte');
  await db.query("delete from app.record where category = 'vital'");

  const data = await browser.json('/api/overview');
  expect(data.blood_pressure).toBeNull();
  expect(data.next_appointment).toBeNull();
  expect(data.lab_review).toMatchObject({ outside_range: [], checked: 0 });
  expect(data.lab_review.without_range).toBeGreaterThan(0);
});

test('records come in pages and filter by category', async () => {
  const browser = await openMaya();
  const { count, has_more: hasMore, results } = await browser.json('/api/records');
  expect(results).toHaveLength(20);
  expect(hasMore).toBe(true);

  const lastPage = Math.ceil(count / 20);
  const last = await browser.json(`/api/records?page=${lastPage}`);
  expect(last.has_more).toBe(false);
  expect(last.results).toHaveLength(count - 20 * (lastPage - 1));

  for (const category of ['lab', 'visit', 'medication', 'document']) {
    const page = await browser.json(`/api/records?category=${category}`);
    expect(new Set(page.results.map((record: { category: string }) => record.category))).toEqual(new Set([category]));
  }
  expect((await browser.get('/api/records?category=x')).status).toBe(400);
  for (const page of ['0', '-1', '1.5', 'x', String(lastPage + 1)]) {
    expect((await browser.get(`/api/records?page=${page}`)).status).toBe(404);
  }
});

test("a panel shows its results in the lab's order", async () => {
  const data = await findRecord(await openMaya(), 'Lipid Panel', 'lab');

  expect(data.results.map((result: { title: string }) => result.title)).toEqual([
    'Total Cholesterol',
    'High Density Lipoprotein Cholesterol',
    'Triglycerides',
    'Low Density Lipoprotein Cholesterol',
  ]);
  expect(data.results[3]).toMatchObject({ range_text: '129 or below', flag: 'high' });
  expect(data.fhir.resourceType).toBe('DiagnosticReport');
});

test('a result shows its trend', async () => {
  const browser = await openMaya();
  const [ldl] = await demoRecords('maya-patel', "r.code = '18262-6' and r.value = 134");
  const { trend } = await browser.json(`/api/records/${ldl!.id}`);

  const values = trend.points.map((point: { value: number }) => point.value);
  expect(values.length).toBeGreaterThanOrEqual(4);
  expect(values.slice(-2)).toEqual([114, 134]);
  expect(trend).toMatchObject({ range_low: null, range_high: 129 });
  expect(trend.average.value).toBeCloseTo(values.reduce((sum: number, value: number) => sum + value) / values.length);
  expect(trend.average.results.map((result: { id: string }) => result.id)).toEqual(
    trend.points.map((point: { id: string }) => point.id),
  );
});

test('vital signs and single results have no average', async () => {
  const browser = await openMaya();
  for (const where of ["r.category = 'vital' and r.value is not null", "r.code = '4548-4'"]) {
    const [record] = await demoRecords('maya-patel', where);
    expect((await browser.json(`/api/records/${record!.id}`)).trend.average).toBeNull();
  }
});

test('a document shows its text', async () => {
  const data = await findRecord(await openMaya(), 'Cardiology follow-up note', 'document');

  expect(data.text).toContain('normal sinus rhythm');
  expect(data.details).toContainEqual({ label: 'Author', value: 'Dr. Daniel Okafor' });
});

test('the path of every field leads to the value that the parser read', async () => {
  await ensureDemoPatients();
  for (const key of ['maya-patel', 'dedra-bergnaum', 'jenee-turcotte']) {
    for (const record of await demoRecords(key)) {
      const fields = new Map(fieldSources(record).map((field) => [field.label, field]));
      const read = (label: string) => valueAt(record.raw, fields.get(label)!.path);

      // The parser only shortens titles and dates.
      expect(String(read('Title')).replace(/\s*\[[^\]]*\]/g, '')).toContain(record.title);
      if (record.date_text) expect(String(read('Date')).startsWith(record.date_text)).toBe(true);
      if (record.code) expect(read('Code')).toBe(record.code);
      if (record.status) expect(read('Status')).toBe(record.status);
      if (record.range_low !== null) expect(read('Range starts at')).toBe(record.range_low);
      if (record.range_high !== null) expect(read('Range ends at')).toBe(record.range_high);
      if (record.value !== null) expect(read(fields.has('Systolic') ? 'Systolic' : 'Value')).toBe(record.value);
      if (record.unit && !fields.has('Systolic')) expect(read('Unit')).toBe(record.unit);
      if (record.flag) expect(fields.get('Flag')!.path || fields.get('Flag')!.note).toBeTruthy();
    }
  }
});

test('the sign-in steps show the requests without secrets', async () => {
  const data = await new Browser().json('/api/sign-in');

  expect(data.authorize).toMatchObject({ code_challenge_method: 'S256', state: 'RANDOM_STATE' });
  expect(data.authorize.scope).toContain('patient/Observation.rs');
  expect(data.token.code_verifier).toBe('SECRET_VERIFIER');
  expect(data.searches).toContain('Observation?patient=PATIENT_ID&_count=100&category=laboratory');
});
