import { useCallback, useEffect, useState } from 'react';
import { ApiError } from './api';

export interface Loadable<T> {
  data: T | null;
  error: ApiError | null;
  reload: () => void;
}

function toApiError(error: unknown): ApiError {
  return error instanceof ApiError ? error : new ApiError('Something went wrong. Please try again.', 0);
}

/** Load data when the component mounts and whenever `key` changes. */
export function useLoad<T>(load: () => Promise<T>, key: string): Loadable<T> {
  const [state, setState] = useState<{ key: string; data: T | null; error: ApiError | null }>({
    key,
    data: null,
    error: null,
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    load().then(
      (data) => current && setState({ key, data, error: null }),
      (error) => current && setState({ key, data: null, error: toApiError(error) }),
    );
    return () => {
      current = false;
    };
    // `load` is a new function on every render. `key` says when its result would differ.
  }, [key, attempt]);

  const reload = useCallback(() => {
    setState((previous) => ({ ...previous, error: null }));
    setAttempt((number) => number + 1);
  }, []);

  // Never show the previous record while the next one loads.
  const fresh = state.key === key;
  return { data: fresh ? state.data : null, error: fresh ? state.error : null, reload };
}

/** Run something when the person asks for it, and keep track of its progress. */
export function useAction<A extends unknown[], T>(run: (...args: A) => Promise<T>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [data, setData] = useState<T | null>(null);

  async function start(...args: A): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      setData(await run(...args));
    } catch (problem) {
      setData(null);
      setError(toApiError(problem));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, data, start };
}

export type View = 'overview' | 'records' | 'connections' | 'insights' | 'how';
const VIEWS: View[] = ['overview', 'records', 'connections', 'insights', 'how'];

/** The parts of the "How this works" page. */
export type Section = 'records' | 'sign-in' | 'ai';
const SECTIONS: Section[] = ['records', 'sign-in', 'ai'];

export interface Route {
  view: View;
  recordId: string | null;
  section: Section;
}

export function parseHash(hash: string): Route {
  // "#records/<id>", or "#how/<section>/<id>".
  const [name, ...rest] = hash.replace(/^#/, '').split('/');
  const view = VIEWS.find((item) => item === name) ?? 'overview';
  const section = SECTIONS.find((item) => view === 'how' && item === rest[0]) ?? 'records';
  const id = view === 'how' ? rest[1] : rest[0];
  return { view, section, recordId: (view === 'records' || view === 'how') && id ? id : null };
}

export function useRoute(): Route {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const update = () => {
      setHash(window.location.hash);
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return parseHash(hash);
}
