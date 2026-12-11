import type { APIContext } from 'astro';
import { defineMiddleware } from 'astro:middleware';
// Importing astro:env/server checks every variable in env.schema, so a missing or invalid one
// fails every request with an error that names it.
import { ALLOWED_EMAIL_DOMAIN } from 'astro:env/server';
import { isAllowedEmail } from './lib/server/auth';
import { createSupabase } from './lib/server/supabase';

// Pages anyone can open without signing in (design document section 9.7, INFO-01, INFO-02). New
// members read the guidelines here before they accept them on Welcome. About, Privacy, Guidelines and
// Help are prerendered, so the middleware skips them anyway.
const PUBLIC_PATHS = new Set([
  '/',
  '/about',
  '/privacy',
  '/auth/login',
  '/auth/callback',
  '/auth/logout',
  '/not-eligible',
  '/goodbye',
  '/guidelines',
  '/help',
  '/api/health',
]);

// A member's calendar feed (CAL-01) is read by calendar apps, which don't sign in. Its token is the
// credential, and the page checks it.
const isPublicPath = (pathname: string) =>
  PUBLIC_PATHS.has(pathname) || (pathname.startsWith('/calendar/') && pathname.endsWith('.ics'));

export const onRequest = defineMiddleware(async (context, next) => {
  // Prerendered pages are built once for everyone, so there's no session to read.
  if (context.isPrerendered) return next();

  // Astro routes unmatched requests through the server-rendered 404 page. Let that response
  // render before checking sign-in, so unknown URLs stay 404s instead of becoming login redirects.
  if (context.routePattern === '/404') return noStore(await next(), context.cookies);

  const supabase = createSupabase(context);
  context.locals.supabase = supabase;

  // getClaims() checks the session's signature, and refreshes the session when it has expired.
  // Never trust getSession() to say who's signed in.
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  context.locals.user = claims ? { id: claims.sub, email: claims.email ?? '' } : null;

  // A session whose email isn't byui.edu, for example after the account's email changed.
  if (context.locals.user && !isAllowedEmail(context.locals.user.email, ALLOWED_EMAIL_DOMAIN)) {
    await supabase.auth.signOut({ scope: 'local' });
    context.locals.user = null;
    if (context.url.pathname !== '/not-eligible') {
      return noStore(context.redirect('/not-eligible'));
    }
  }

  const back = encodeURIComponent(context.url.pathname + context.url.search);
  if (!context.locals.user && !isPublicPath(context.url.pathname)) {
    return noStore(context.redirect(`/auth/login?next=${back}`));
  }

  // The signed-in member's status and display details, for the pages that need sign-in.
  context.locals.member = null;
  if (context.locals.user && !isPublicPath(context.url.pathname)) {
    const { data: member } = await supabase.rpc('get_session_context').maybeSingle();
    context.locals.member = member;
    // A suspended member sees only Access paused (MOD-04). Row Level Security gives them nothing
    // else anyway.
    if (member?.status === 'suspended' && context.url.pathname !== '/paused') {
      return noStore(context.redirect('/paused'));
    }
    // A member whose address is no longer byui.edu is signed out (AUTH-05).
    if (member?.status === 'ineligible') {
      await supabase.auth.signOut({ scope: 'local' });
      return noStore(context.redirect('/not-eligible'));
    }
    // Until they accept the current guidelines, members see only Welcome (PROF-01).
    if (member && !member.guidelines_ok && context.url.pathname !== '/welcome') {
      return noStore(context.redirect(`/welcome?next=${back}`));
    }
  }

  return noStore(await next(), context.cookies);
});

// Pages depend on who's signed in, and refreshed sessions set cookies, so browsers and
// Cloudflare must never cache them. Nor should search engines index them (FR-PROF-7). A response
// that sets its own short, private cache, as a picture does (src/pages/api/media/[id].ts), keeps
// it, so a page doesn't download its pictures again each time it opens (UI-27). It doesn't when
// the request set a cookie, such as a refreshed session.
function noStore(response: Response, cookies?: APIContext['cookies']) {
  const own = response.headers.get('Cache-Control') ?? '';
  const setsCookie =
    !cookies || !cookies.headers().next().done || response.headers.has('Set-Cookie');
  if (!own.startsWith('private, max-age=') || setsCookie) {
    response.headers.set('Cache-Control', 'private, no-store');
  }
  response.headers.set('X-Robots-Tag', 'noindex');
  return response;
}
