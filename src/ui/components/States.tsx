import type { ReactNode } from 'react';
import type { ApiError } from '../api';

export function Loading({ label = 'Loading your records' }: { label?: string }) {
  return (
    <div className="panel state" role="status">
      <span className="spinner" aria-hidden="true" />
      <p>{label}…</p>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  return (
    <div className="panel state" role="alert">
      <h2>This didn’t load</h2>
      <p>{error.message}</p>
      {onRetry && (
        <button className="primary small" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="panel state">
      <h2>{title}</h2>
      {children}
    </div>
  );
}
