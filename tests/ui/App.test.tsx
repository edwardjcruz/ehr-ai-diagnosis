import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from '@/ui/App';

const maya = {
  given_name: 'Maya',
  full_name: 'Maya Patel',
  birth_date: '1988-04-12',
  demo_key: 'maya-patel',
};
const noPatient = { patient: null, demo_patients: [], ai_enabled: true };
const withMaya = { ...noPatient, patient: maya };
const emptyOverview = {
  patient: maya,
  blood_pressure: null,
  heart_rate: null,
  next_appointment: null,
  lab_review: { checked: 0, without_range: 0, outside_range: [] },
  recent: [],
  connections: [],
};

type Reply = { status?: number; body: unknown };

/** Answer each "METHOD path" with a fixed reply, and fail the test on any other request. */
function serve(replies: Record<string, Reply>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options: RequestInit) => {
      const reply = replies[`${options.method} ${url}`];
      if (!reply) throw new Error(`Unexpected request: ${options.method} ${url}`);
      return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
    }),
  );
}

beforeEach(() => {
  window.location.hash = '';
  vi.stubGlobal('scrollTo', vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('shows the demo banner before anything has loaded', () => {
  serve({ 'GET /api/session': { body: noPatient } });
  render(<App />);

  expect(screen.getByRole('note').textContent).toBe('Demo: synthetic data, not for medical use');
});

test('opens the demo patient from the welcome screen', async () => {
  serve({
    'GET /api/session': { body: noPatient },
    'POST /api/session': { body: withMaya },
    'GET /api/overview': { body: emptyOverview },
  });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /Explore the demo/ }));

  expect(await screen.findByRole('heading', { name: /Maya/ })).toBeTruthy();
});

test('offers a retry when the server fails', async () => {
  serve({ 'GET /api/session': { status: 500, body: null } });
  render(<App />);
  const retry = await screen.findByRole('button', { name: /try again/i });

  serve({ 'GET /api/session': { body: noPatient } });
  fireEvent.click(retry);
  expect(await screen.findByRole('button', { name: /Explore the demo/ })).toBeTruthy();
});

test('links each AI statement to its source and shows what is missing', async () => {
  window.location.hash = '#insights';
  serve({
    'GET /api/session': { body: withMaya },
    'GET /api/overview': { body: emptyOverview },
    'POST /api/ai/ask': {
      body: {
        statements: [{ text: 'Your LDL was 134 mg/dL.', sources: [{ id: 'abc', title: 'LDL', date: '2026-12-20' }] }],
        notices: [{ kind: 'missing', text: 'Not everything was found.' }],
        records_used: 5,
        records_total: 5,
        model: 'claude-haiku-5-5',
        sent: [
          { reference: 'R1', id: 'abc', heading: '2026-12-20, Lab results', line: 'LDL: 134 mg/dL' },
          { reference: 'R2', id: 'def', heading: '2026-12-20, Lab results', line: 'HDL: 50 mg/dL' },
        ],
        dropped: ['number'],
      },
    },
  });
  render(<App />);
  fireEvent.change(await screen.findByLabelText('Ask about your records'), { target: { value: 'LDL?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send question' }));

  const source = await screen.findByRole('link', { name: 'LDL, Dec 20, 2026' });
  expect(source.getAttribute('href')).toBe('#records/abc');
  expect(screen.getByText('Not everything was found.')).toBeTruthy();

  // The answer's own link explains it, with the cited record marked.
  fireEvent.click(screen.getByRole('link', { name: 'See how this answer was made' }));
  window.location.hash = '#how/ai';
  expect(await screen.findByRole('heading', { name: 'LDL?' })).toBeTruthy();
  expect(screen.getByText(/dropped 1 statement because it had a number/)).toBeTruthy();
  expect(screen.getByText(/LDL: 134/).className).toBe('cited');
  expect(screen.getByText(/HDL: 50/).className).toBe('');
});

test('hides the AI buttons when no key is set', async () => {
  window.location.hash = '#insights';
  serve({
    'GET /api/session': { body: { ...withMaya, ai_enabled: false } },
    'GET /api/overview': { body: emptyOverview },
  });
  render(<App />);

  expect(await screen.findByText(/AI answers aren’t set up/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Draft my questions' })).toBeNull();
});

test('shows where each field came from in the FHIR resource', async () => {
  window.location.hash = '#how/records/abc';
  serve({
    'GET /api/session': { body: withMaya },
    'GET /api/records/abc': {
      body: {
        id: 'abc',
        type: 'Observation',
        title: 'LDL',
        source: 'Maple Clinic',
        results: [],
        fhir: { code: { coding: [{ code: '18262-6', display: 'LDL' }] }, valueQuantity: { value: 134 } },
        fields: [
          { label: 'Title', shown: 'LDL', path: 'code.coding[0].display', raw: 'LDL', note: '' },
          { label: 'Value', shown: '134', path: 'valueQuantity.value', raw: '134', note: '' },
        ],
      },
    },
  });
  render(<App />);

  const json = await screen.findByLabelText('FHIR resource');
  expect([...json.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['"LDL"', '134']);
  expect(JSON.parse(json.textContent!).valueQuantity.value).toBe(134);
  expect(screen.getByText('code.coding[0].display')).toBeTruthy();
});

test('lists the sign-in steps', async () => {
  window.location.hash = '#how/sign-in';
  serve({
    'GET /api/session': { body: withMaya },
    'GET /api/sign-in': {
      body: {
        provider: 'Test sandbox',
        base_url: 'https://ehr.example/fhir',
        redirect_uri: 'https://app.example/callback',
        authorize: { code_challenge_method: 'S256' },
        token: { code_verifier: 'SECRET_VERIFIER' },
        searches: ['Condition?patient=PATIENT_ID'],
        launch_minutes: 10,
      },
    },
  });
  render(<App />);

  expect(await screen.findAllByRole('heading', { level: 3 })).toHaveLength(7);
  expect(screen.getByText(/GET Condition\?patient=PATIENT_ID/)).toBeTruthy();
});

test('shows a drafted answer outside its card', async () => {
  window.location.hash = '#insights';
  serve({
    'GET /api/session': { body: withMaya },
    'GET /api/overview': { body: emptyOverview },
    'POST /api/ai/visit-questions': {
      body: {
        statements: [{ text: 'What does my ALT mean?', sources: [] }],
        notices: [],
        records_used: 1,
        records_total: 1,
      },
    },
  });
  render(<App />);
  expect(screen.queryByRole('region', { name: 'Questions for your next visit' })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Draft my questions' }));

  const answer = await screen.findByText('What does my ALT mean?');
  expect(answer.closest('section')?.getAttribute('aria-label')).toBe('Questions for your next visit');
  expect(answer.closest('.insight-card')).toBeNull();
});
