/** Settings from environment variables. They are read when used, so that builds need none. */

const text = (name: string) => process.env[name]?.trim() ?? '';

const isProduction = () => process.env.NODE_ENV === 'production';

/** Where visitors reach the app. SMART providers send them back to this address. */
export function publicUrl(): string {
  // Amplify sets AMPLIFY_APP_URL in production. Set PUBLIC_URL for a custom domain or a preview.
  return (text('PUBLIC_URL') || text('AMPLIFY_APP_URL') || 'http://localhost:3000').replace(/\/+$/, '');
}

/** Secrets that protect sandbox tokens. The first one encrypts, and all of them decrypt. */
export function encryptionSecrets(): string[] {
  const secrets = text('TOKEN_ENCRYPTION_KEYS')
    .split(',')
    .map((secret) => secret.trim())
    .filter(Boolean);
  if (secrets.length === 0 && !isProduction()) return ['local-development-only-not-a-secret'];
  if (secrets.length === 0 || secrets.some((secret) => secret.length < 32)) {
    throw new Error('Set TOKEN_ENCRYPTION_KEYS to a random value of at least 32 characters.');
  }
  return secrets;
}

/** Amplify gives every deployment the address of its backend. */
export const onAmplify = () => text('AMPLIFY_BACKEND_URL') !== '';

/** How many proxies add an address to X-Forwarded-For before a request reaches the app. Not used on Amplify. */
export const trustedProxies = () => Number(text('TRUSTED_PROXIES') || 1);

/** The AI features stay off until a key is set. */
export const aiEnabled = () => text('ANTHROPIC_API_KEY') !== '';
export const aiModel = () => text('AI_MODEL') || 'claude-haiku-5-5';

export function aiMonthlyBudget(): number {
  const budget = Number(text('AI_MONTHLY_BUDGET_USD') || 20);
  if (!Number.isFinite(budget) || budget < 0) throw new Error('AI_MONTHLY_BUDGET_USD must be a number.');
  return budget;
}

export interface Provider {
  key: string;
  name: string;
  description: string;
  baseUrl: string;
  clientId: string;
  clientSecret: string;
}

/** Sandboxes only. Epic and Oracle Health become available when their settings are filled in. */
export function providers(): Provider[] {
  return [
    {
      key: 'smart-health-it',
      name: 'SMART Health IT',
      description: 'Public sandbox with synthetic patients',
      // The middle part holds the launcher's options as base64 JSON: a patient standalone launch
      // (3) for a public client (0) that must use PKCE (2). Without it, the launcher refuses the
      // launch. https://launch.smarthealthit.org shows the same URL.
      baseUrl:
        'https://launch.smarthealthit.org/v/r4/sim/' +
        'WzMsIiIsIiIsIkFVVE8iLDAsMCwwLCIiLCIiLCIiLCIiLCIiLCIiLCIiLDAsMl0/fhir',
      // This sandbox accepts any client id.
      clientId: 'havenchart-demo',
      clientSecret: '',
    },
    {
      key: 'epic',
      name: 'Epic',
      description: 'Epic on FHIR sandbox',
      baseUrl: text('EPIC_SANDBOX_URL').replace(/\/+$/, ''),
      clientId: text('EPIC_SANDBOX_CLIENT_ID'),
      clientSecret: text('EPIC_SANDBOX_CLIENT_SECRET'),
    },
    {
      key: 'oracle-health',
      name: 'Oracle Health',
      description: 'Oracle Health developer sandbox',
      baseUrl: text('ORACLE_HEALTH_SANDBOX_URL').replace(/\/+$/, ''),
      clientId: text('ORACLE_HEALTH_SANDBOX_CLIENT_ID'),
      clientSecret: text('ORACLE_HEALTH_SANDBOX_CLIENT_SECRET'),
    },
  ];
}

export const isAvailable = (provider: Provider) => Boolean(provider.baseUrl && provider.clientId);

export function getProvider(key: unknown): Provider | null {
  return providers().find((provider) => provider.key === key && isAvailable(provider)) ?? null;
}
