import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { App } from './App';

test('shows the demo banner', () => {
  render(<App />);

  expect(screen.getByRole('note').textContent).toBe('Demo: synthetic data, not for medical use');
});
