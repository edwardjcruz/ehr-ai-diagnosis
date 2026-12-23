/** Each visitor reads only the patient they opened or connected. */

import { beforeEach, describe, expect, test, vi } from 'vitest';
import { db } from '@/server/db';
import { ensureDemoPatients } from '@/server/demo';
import { saveRecords } from '@/server/records';
import { Browser, count, demoRecords, openMaya } from './browser';

beforeEach(() => ensureDemoPatients());

/** Give this browser's visitor a patient of their own. */
async function importPatient(browser: Browser): Promise<string> {
  const visitorId = await browser.visitorId();
  const patient = await db.query(
    `insert into app.patient (owner_id, given_name, family_name) values ($1, 'Test', 'Imported') returning id`,
    [visitorId],
  );
  const id = patient.rows[0].id;
  const connection = await db.query(
    `insert into app.connection (patient_id, name) values ($1, 'Sandbox') returning id`,
    [id],
  );
  await saveRecords(db, connection.rows[0].id, [{ resourceType: 'Condition', id: 'c', code: { text: 'Asthma' } }]);
  await db.query('update app.visitor set active_patient_id = $2 where id = $1', [visitorId, id]);
  return id;
}

const titles = async (browser: Browser): Promise<string[]> =>
  (await browser.json('/api/records')).results.map((record: { title: string }) => record.title);

test.each(['/api/overview', '/api/records', '/api/connections'])('%s needs a session', async (path) => {
  expect((await new Browser().get(path)).status).toBe(403);
});

test('a made-up session is refused', async () => {
  const browser = new Browser();
  browser.cookie = 'havenchart_session=guess';

  expect((await browser.get('/api/overview')).status).toBe(403);
});

test('a visitor reads their own patient and nothing else', async () => {
  const browser = await openMaya();
  const [own] = await demoRecords('maya-patel');
  const [other] = await demoRecords('jenee-turcotte');

  expect((await browser.get(`/api/records/${own!.id}`)).status).toBe(200);
  expect((await browser.get(`/api/records/${other!.id}`)).status).toBe(404);
  expect((await browser.get('/api/records/not-an-id')).status).toBe(404);
  expect((await new Browser().get(`/api/records/${own!.id}`)).status).toBe(403);
});

test("visitors can't read each other's imports", async () => {
  const owner = await openMaya();
  const patientId = await importPatient(owner);
  expect(await titles(owner)).toEqual(['Asthma']);
  const [record] = (await owner.json('/api/records')).results;

  const stranger = await openMaya();
  expect(await titles(stranger)).not.toContain('Asthma');
  expect((await stranger.get(`/api/records/${record.id}`)).status).toBe(404);

  // Even if the active patient were set wrongly, the owner check still applies.
  await db.query('update app.visitor set active_patient_id = $1', [patientId]);
  expect((await stranger.get('/api/overview')).status).toBe(403);
});

test.each(['nobody', null, 5, ['maya-patel']])('%j does not open a patient', async (key) => {
  expect((await new Browser().open(key)).status).toBe(400);
});

test('leaving deletes what the visitor imported', async () => {
  const browser = await openMaya();
  await importPatient(browser);

  expect((await browser.delete('/api/session')).status).toBe(204);
  expect(await count('patient', 'owner_id is not null')).toBe(0);
  expect(await count('patient', "demo_key = 'maya-patel'")).toBe(1);
  expect((await browser.get('/api/overview')).status).toBe(403);
});

test('a session ends after a day, and its data goes when someone new arrives', async () => {
  const browser = await openMaya();
  await importPatient(browser);
  await db.query("update app.visitor set created_at = now() - interval '25 hours'");
  expect((await browser.get('/api/overview')).status).toBe(403);

  await openMaya();
  expect(await count('patient', 'owner_id is not null')).toBe(0);
});

describe('responses', () => {
  test('are never cached, because they differ for each visitor', async () => {
    const browser = await openMaya();

    for (const path of ['/api/session', '/api/overview', '/api/records/missing']) {
      expect((await browser.get(path)).headers.get('cache-control')).toBe('private, no-store');
    }
  });

  test('set a cookie that scripts and other sites cannot use', async () => {
    vi.stubEnv('PUBLIC_URL', 'https://demo.example');
    const cookie = (await new Browser().open()).headers.get('set-cookie');

    expect(cookie).toMatch(/; HttpOnly; SameSite=Lax; Secure$/);
  });

  test('do not store the session token', async () => {
    const token = (await openMaya()).cookie.split('=')[1]!;
    const { rows } = await db.query('select * from app.visitor');

    expect(JSON.stringify(rows)).not.toContain(token);
  });

  test('hide unexpected errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(db, 'query').mockRejectedValueOnce(new Error('password=hunter2'));
    const response = await new Browser().get('/api/health');

    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('hunter2');
  });
});
