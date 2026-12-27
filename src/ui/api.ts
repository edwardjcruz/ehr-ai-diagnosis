export type Flag = '' | 'normal' | 'high' | 'low' | 'abnormal';

export interface Patient {
  given_name: string;
  full_name: string;
  birth_date: string | null;
  demo_key: string | null;
}

export interface Session {
  patient: Patient | null;
  demo_patients: { key: string; name: string }[];
  ai_enabled: boolean;
}

export interface RecordItem {
  id: string;
  type: string;
  category: string;
  title: string;
  date: string;
  status: string;
  source: string;
  value_text: string;
  unit: string;
  range_text: string;
  flag: Flag;
}

export interface TrendPoint {
  id: string;
  date: string;
  value: number;
  value_text: string;
  diastolic: number | null;
  flag: Flag;
  range_text: string;
}

/** An average that the app calculated from the patient's own results. */
export interface Average {
  title: string;
  unit: string;
  value: number;
  value_text: string;
  /** Oldest first. */
  results: { id: string; date: string }[];
}

export interface Trend {
  unit: string;
  points: TrendPoint[];
  range_low: number | null;
  range_high: number | null;
  range_text: string;
  average: Average | null;
}

/** Where a field of a record came from. The path is empty when the app worked the field out. */
export interface FieldSource {
  label: string;
  shown: string;
  path: string;
  raw: string;
  note: string;
}

export interface RecordDetail extends RecordItem {
  details: { label: string; value: string }[];
  text: string;
  results: RecordItem[];
  trend: Trend | null;
  fhir: unknown;
  fields: FieldSource[];
}

export interface RecordPage {
  count: number;
  has_more: boolean;
  results: RecordItem[];
}

export interface Connection {
  id: string;
  name: string;
  specialty: string;
  connected_at: string;
  last_synced_at: string;
  is_demo: boolean;
}

export interface Provider {
  key: string;
  name: string;
  description: string;
  available: boolean;
}

export interface Vital {
  id: string;
  value_text: string;
  unit: string;
  date: string;
  change: number | null;
  history: number[];
}

export interface LabReview {
  checked: number;
  without_range: number;
  outside_range: RecordItem[];
}

export interface Overview {
  patient: Patient;
  blood_pressure: Vital | null;
  heart_rate: Vital | null;
  next_appointment: { id: string; title: string; date: string; start: string | null } | null;
  lab_review: LabReview;
  recent: RecordItem[];
  connections: Connection[];
}

export interface Notice {
  kind: 'emergency' | 'advice' | 'missing';
  text: string;
}

export interface Answer {
  statements: {
    text: string;
    sources: { id: string; title: string; date: string }[];
    averages: Average[];
  }[];
  notices: Notice[];
  records_used: number;
  records_total: number;
  model: string;
  /** The lines that the model read. An average that the app calculated has no id. */
  sent: { reference: string; id: string | null; heading: string; line: string; cited: boolean }[];
  dropped: ('empty' | 'source' | 'number' | 'average')[];
}

export interface SignIn {
  provider: string;
  base_url: string;
  redirect_uri: string;
  authorize: Record<string, string>;
  token: Record<string, string>;
  searches: string[];
  launch_minutes: number;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly notices: Notice[] = [],
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("The app couldn't reach the server. Check your connection and try again.", 0);
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 429) {
      throw new ApiError('That was a lot of requests. Please wait a while and try again.', 429);
    }
    const detail = typeof data?.detail === 'string' ? data.detail : 'Something went wrong. Please try again.';
    throw new ApiError(detail, response.status, data?.notices);
  }
  return data as T;
}

export const api = {
  session: () => request<Session>('GET', 'session'),
  openDemo: (patient?: string) => request<Session>('POST', 'session', patient ? { patient } : {}),
  leave: () => request<void>('DELETE', 'session'),
  overview: () => request<Overview>('GET', 'overview'),
  records: (category: string, page: number) =>
    request<RecordPage>('GET', `records?page=${page}${category ? `&category=${category}` : ''}`),
  record: (id: string) => request<RecordDetail>('GET', `records/${encodeURIComponent(id)}`),
  connections: () => request<Connection[]>('GET', 'connections'),
  providers: () => request<Provider[]>('GET', 'providers'),
  signIn: () => request<SignIn>('GET', 'sign-in'),
  authorize: (provider: string) => request<{ url: string }>('POST', 'connections/authorize', { provider }),
  sync: (id: string) => request<Connection>('POST', `connections/${id}/sync`),
  disconnect: (id: string) => request<void>('DELETE', `connections/${id}`),
  labSummary: (record?: string) => request<Answer>('POST', 'ai/lab-summary', record ? { record } : {}),
  visitQuestions: () => request<Answer>('POST', 'ai/visit-questions', {}),
  ask: (question: string) => request<Answer>('POST', 'ai/ask', { question }),
};
