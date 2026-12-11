// What the guide's scripts share: the local app and local Supabase, as in wrangler.jsonc and
// tests/e2e/fixtures.ts, and signing a browser in as a seeded test persona without Google.
// Local only: staging and production have no password accounts.
import { readFileSync } from 'node:fs';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';

export const BASE_URL = 'http://localhost:4321';
export const SUPABASE_URL = 'http://127.0.0.1:54331';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
// The password every persona in supabase/seed/local_accounts.sql shares.
export const PASSWORD = 'faba-local-dev';
// The guidelines version members accept, as in src/lib/guidelines.ts.
export const GUIDELINES_VERSION = 1;

/**
 * A client with the local secret key from .dev.vars, which `npm run setup:dev-vars` writes. It
 * bypasses Row Level Security, so it only makes the demo's extra test account.
 */
export function adminClient() {
  const secretKey = readFileSync('.dev.vars', 'utf8').match(/^SUPABASE_SECRET_KEY=(\S+)/m)?.[1];
  if (!secretKey) throw new Error('.dev.vars has no SUPABASE_SECRET_KEY. Run setup:dev-vars.');
  return createClient(SUPABASE_URL, secretKey, { auth: { persistSession: false } });
}

/**
 * Signs a Playwright browser context in as a persona, such as 'member' for member.test@byui.edu,
 * by writing the session cookies the app reads, as the end-to-end tests do.
 */
export async function signIn(context, persona) {
  const cookies = [];
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookies: { getAll: () => [], setAll: (toSet) => void cookies.push(...toSet) },
  });
  const { error } = await supabase.auth.signInWithPassword({
    email: `${persona}.test@byui.edu`,
    password: PASSWORD,
  });
  if (error)
    throw new Error(`Signing in as ${persona} failed. Is local Supabase seeded? ${error.message}`);
  await context.addCookies(
    cookies.map(({ name, value }) => ({
      name,
      value,
      url: BASE_URL,
      httpOnly: true,
      sameSite: 'Lax',
    }))
  );
}
