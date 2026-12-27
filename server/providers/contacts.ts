import { integration } from '../../shared/integrations.ts';
import { AppError } from '../errors.ts';
import { call, json, ProviderError } from './http.ts';
import { connected, requireSecrets, type KeyRing } from './keys.ts';

export interface Found { kind: 'email' | 'phone'; value: string; confidence?: string }
export interface Person { name: string; linkedinUrl?: string; domain?: string; company?: string }
export const CONTACT_PROVIDERS = ['apollo', 'rocketreach', 'hunter'] as const;
export type ContactProvider = (typeof CONTACT_PROVIDERS)[number];

/** Free mail and link-in-bio hosts say nothing about where someone works. */
const NOT_A_COMPANY = /(^|\.)(gmail\.com|linktr\.ee|bio\.link|beacons\.ai|github\.io|github\.com|medium\.com|substack\.com|youtube\.com|x\.com|twitter\.com|linkedin\.com|instagram\.com|dev\.to|notion\.site|bit\.ly)$/;
export function domainOf(site?: string | null) {
  if (!site) return undefined;
  try { const h = new URL(site.includes('://') ? site : `https://${site}`).hostname.replace(/^www\./, ''); return NOT_A_COMPANY.test(h) ? undefined : h; } catch { return undefined; }
}

const FIND: Record<ContactProvider, (key: string, p: Person) => Promise<Found[]>> = {
  async apollo(key, p) {
    const q = new URLSearchParams({ name: p.name, reveal_personal_emails: 'true' });
    if (p.linkedinUrl) q.set('linkedin_url', p.linkedinUrl);
    if (p.domain) q.set('domain', p.domain);
    const { person } = await call('apollo', `https://api.apollo.io/api/v1/people/match?${q}`, json({}, { 'x-api-key': key }));
    const mails = [person?.email && { value: person.email, confidence: person.email_status }, ...(person?.personal_emails ?? []).map((value: string) => ({ value, confidence: 'personal' }))];
    return mails.filter((m) => m && /@/.test(m.value) && !/email_not_unlocked/.test(m.value)).map((m: any) => ({ kind: 'email', ...m }));
  },
  async rocketreach(key, p) {
    const auth = { headers: { 'Api-Key': key } };
    const q = new URLSearchParams(p.linkedinUrl ? { linkedin_url: p.linkedinUrl } : { name: p.name, current_employer: p.company ?? p.domain ?? '' });
    let r = await call('rocketreach', `https://api.rocketreach.co/api/v2/person/lookup?${q}`, auth);
    for (let i = 0; i < 8 && r?.id && !['complete', 'failed'].includes(r.status); i++) {
      await new Promise((ok) => setTimeout(ok, 2500));
      r = (await call('rocketreach', `https://api.rocketreach.co/api/v2/person/checkStatus?ids=${r.id}`, auth))?.[0] ?? r;
    }
    return [
      ...(r?.emails ?? []).filter((e: any) => e.email && e.smtp_valid !== 'invalid').map((e: any) => ({ kind: 'email' as const, value: e.email, confidence: [e.type, e.grade && `grade ${e.grade}`].filter(Boolean).join(', ') })),
      ...(r?.phones ?? []).filter((x: any) => x.number).map((x: any) => ({ kind: 'phone' as const, value: x.number, confidence: x.type })),
    ];
  },
  async hunter(key, p) {
    const q = new URLSearchParams({ full_name: p.name });
    if (p.linkedinUrl) q.set('linkedin_handle', p.linkedinUrl);
    if (p.domain) q.set('domain', p.domain); else if (p.company) q.set('company', p.company);
    try {
      const { data } = await call('hunter', `https://api.hunter.io/v2/email-finder?${q}`, { headers: { 'X-API-KEY': key } });
      return data?.email ? [{ kind: 'email', value: data.email, confidence: `score ${data.score}` }] : [];
    } catch (err) {
      if (err instanceof ProviderError && err.httpStatus === 451) throw new AppError('opted_out', `${p.name} has asked Hunter not to share their details. Do not contact them by email.`, 409);
      throw err;
    }
  },
};

/** Tries the chosen service, or each connected one in turn until something is found. */
export async function findContacts(ring: KeyRing, person: Person, only?: ContactProvider): Promise<{ found: Found[]; source: string; tried: string[] }> {
  if (!person.linkedinUrl && !person.domain && !person.company)
    throw new AppError('not_enough', `Add a LinkedIn profile, website or company for ${person.name} first. A name alone could match the wrong person.`);
  const have = await connected(ring.db);
  const list = only ? [only] : CONTACT_PROVIDERS.filter((p) => have.has(p));
  if (!list.length) await requireSecrets(ring, 'apollo', 'Finding contact details');
  const tried: string[] = [];
  let failure: unknown;
  for (const id of list) {
    const { apiKey } = await requireSecrets(ring, id, 'Finding contact details');
    tried.push(integration(id)!.label);
    try {
      const found = await FIND[id](apiKey, person);
      if (found.length) return { found, source: id, tried };
    } catch (err) { if (err instanceof AppError && err.code === 'opted_out') throw err; failure = err; }
  }
  if (failure) throw failure;
  return { found: [], source: '', tried };
}
