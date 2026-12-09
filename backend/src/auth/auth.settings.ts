import { legalDocuments } from '../legal/legal-pages.js';
import { googleBrowserSettings } from './google-browser.settings.js';

export interface PolicyDocument {
  id: string;
  title: string;
  version: string;
  url: string;
  required: boolean;
}
export function authSettings(env: Record<string, unknown>) {
  const requirePolicies = env.AUTH_REQUIRE_POLICY_DOCUMENTS ?? 'false';
  if (!['true', 'false'].includes(requirePolicies as string))
    throw new Error('AUTH_REQUIRE_POLICY_DOCUMENTS must be true or false');
  if (
    env.GOOGLE_CLIENT_IDS !== undefined &&
    typeof env.GOOGLE_CLIENT_IDS !== 'string'
  )
    throw new Error('GOOGLE_CLIENT_IDS must be a string');
  const googleClientIds = ((env.GOOGLE_CLIENT_IDS ?? '') as string)
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  if (
    googleClientIds.some(
      (x) => !/^\d+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(x),
    )
  )
    throw new Error(
      'GOOGLE_CLIENT_IDS must contain Google web OAuth client IDs',
    );
  const provider = env.MAIL_PROVIDER ?? 'disabled';
  if (
    typeof provider !== 'string' ||
    !['disabled', 'resend'].includes(provider)
  )
    throw new Error('MAIL_PROVIDER must be disabled or resend');
  const https = (value: unknown) => {
    try {
      const u = new URL(String(value));
      return (
        u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        !u.hash &&
        !u.search
      );
    } catch {
      return false;
    }
  };
  if (
    provider === 'resend' &&
    (typeof env.RESEND_API_KEY !== 'string' ||
      !env.RESEND_API_KEY ||
      typeof env.MAIL_FROM !== 'string' ||
      !env.MAIL_FROM ||
      !https(env.PASSWORD_RESET_URL))
  )
    throw new Error(
      'Resend requires RESEND_API_KEY, MAIL_FROM and an HTTPS PASSWORD_RESET_URL without query/fragment',
    );
  let policies: PolicyDocument[] = [];
  try {
    if (
      env.AUTH_POLICY_DOCUMENTS !== undefined &&
      typeof env.AUTH_POLICY_DOCUMENTS !== 'string'
    )
      throw new Error();
    policies = env.AUTH_POLICY_DOCUMENTS
      ? JSON.parse(env.AUTH_POLICY_DOCUMENTS as string)
      : [];
  } catch {
    throw new Error('AUTH_POLICY_DOCUMENTS must be a JSON array');
  }
  if (
    !Array.isArray(policies) ||
    policies.length > 10 ||
    policies.some(
      (p) =>
        !p ||
        !['terms', 'privacy', 'marketing'].includes(p.id) ||
        typeof p.title !== 'string' ||
        !p.title.trim() ||
        p.title.length > 120 ||
        typeof p.version !== 'string' ||
        !/^[A-Za-z0-9._-]{1,80}$/.test(p.version) ||
        typeof p.required !== 'boolean' ||
        !https(p.url),
    ) ||
    new Set(policies.map((p) => p.id)).size !== policies.length
  )
    throw new Error('Invalid AUTH_POLICY_DOCUMENTS');
  if (
    policies.length &&
    (!policies.some((p) => p.id === 'terms' && p.required) ||
      !policies.some((p) => p.id === 'privacy' && p.required))
  )
    throw new Error('Published policies require terms and privacy documents');
  for (const p of policies) {
    if (p.id !== 'terms' && p.id !== 'privacy') continue;
    const path = new URL(p.url).pathname;
    if (path !== `/legal/${p.id}`) continue;
    if (
      p.version !== legalDocuments[p.id].version ||
      p.version.startsWith('draft-')
    )
      throw new Error(
        `Published ${p.id} version must match an approved legal page`,
      );
  }
  return {
    googleClientIds,
    googleBrowserEnabled: googleBrowserSettings(env).enabled,
    mailEnabled: provider === 'resend',
    policies,
    registrationEnabled: requirePolicies !== 'true' || policies.length > 0,
  };
}
