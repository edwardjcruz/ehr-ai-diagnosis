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
      },
    },
  });
  render(<App />);
  fireEvent.change(await screen.findByLabelText('Ask about your records'), { target: { value: 'LDL?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send question' }));

  const source = await screen.findByRole('link', { name: 'LDL, Dec 20, 2026' });
  expect(source.getAttribute('href')).toBe('#records/abc');
  expect(screen.getByText('Not everything was found.')).toBeTruthy();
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
