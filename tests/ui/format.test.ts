import { expect, test } from 'vitest';
import { ticks } from '@/ui/components/TrendChart';
import { formatDate, formatRecentDate, greeting, initials } from '@/ui/format';
import { parseHash } from '@/ui/hooks';

test('formats full and partial FHIR dates without shifting the day', () => {
  expect(formatDate('2026-08-02')).toBe('Aug 2, 2026');
  expect(formatDate('2026-08')).toBe('Aug 2026');
  expect(formatDate('2026')).toBe('2026');
  expect(formatDate('')).toBe('No date');
});

test('names today and yesterday', () => {
  const now = new Date(2026, 2, 1, 23, 30);
  expect(formatRecentDate('2026-03-01', now)).toBe('Today');
  expect(formatRecentDate('2026-02-28', now)).toBe('Yesterday');
});

test('greets by the time of day', () => {
  expect(greeting(new Date(2026, 0, 1, 8))).toBe('Good morning');
  expect(greeting(new Date(2026, 0, 1, 12))).toBe('Good afternoon');
  expect(greeting(new Date(2026, 0, 1, 2))).toBe('Good evening');
});

test('uses the first and last name for initials', () => {
  expect(initials('Maya Patel')).toBe('MP');
  expect(initials('Bret Abdul Hayes')).toBe('BH');
  expect(initials('')).toBe('');
});

test('reads the screen and record from the address', () => {
  expect(parseHash('#records/abc')).toEqual({ view: 'records', section: 'records', recordId: 'abc' });
  expect(parseHash('#insights/abc')).toEqual({ view: 'insights', section: 'records', recordId: null });
  expect(parseHash('#nonsense')).toEqual({ view: 'overview', section: 'records', recordId: null });
  expect(parseHash('#how/ai')).toEqual({ view: 'how', section: 'ai', recordId: null });
  expect(parseHash('#how/records/abc')).toEqual({ view: 'how', section: 'records', recordId: 'abc' });
});

test('picks round axis values that cover the data', () => {
  expect(ticks(96, 134)).toEqual([90, 100, 110, 120, 130, 140]);
  const single = ticks(5, 5);
  expect(single[0]).toBeLessThanOrEqual(5);
  expect(single.at(-1)).toBeGreaterThanOrEqual(5);
});
