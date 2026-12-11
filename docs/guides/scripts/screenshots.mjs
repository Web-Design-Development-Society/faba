// Phone-sized screenshots for the member guide (docs/guides/README.md), from the local app only.
// Run docs/guides/scripts/demo-data.mjs first, with `npm run dev` running, then:
//
//   node docs/guides/scripts/screenshots.mjs [name ...]
//
// With names, such as `discover rsvp-sheet`, it takes only those. Each picture is the screen of a
// phone 390 points wide, saved as docs/guides/screens/<name>.jpg.
/* global window -- used only in callbacks that run inside the page */
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { BASE_URL, PASSWORD, adminClient, signIn } from './local.mjs';

const OUT = new URL('../screens/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const only = process.argv.slice(2);

// Astro's dev toolbar is only on the local dev server, so it's hidden, and scrolling jumps.
const CLEAN = 'astro-dev-toolbar{display:none!important} html{scroll-behavior:auto!important}';

// The full Chromium, not the headless shell, which always blocks notifications.
const browser = await chromium.launch({ channel: 'chromium' });

/** A phone-sized browser signed in as `persona`, or signed out with null. */
async function phone(persona) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: 'light',
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'America/Denver',
  });
  if (persona) await signIn(context, persona);
  const page = await context.newPage();
  return { context, page };
}

/** Opens `path`, with the toolbar hidden. */
async function open(page, path) {
  await page.goto(BASE_URL + path, { waitUntil: 'networkidle' });
  await page.addStyleTag({ content: CLEAN });
}

/** Scrolls so `locator` is `margin` points below the top of the screen. */
async function scrollTo(page, locator, margin = 16) {
  const box = await locator.first().boundingBox();
  const top = await page.evaluate(() => window.scrollY);
  await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, top + box.y - margin));
}

/** Saves what's on the screen now as `name`, unless only other names were asked for. */
async function shot(page, name) {
  await page.waitForTimeout(150);
  await page.screenshot({ path: new URL(`${name}.jpg`, OUT).pathname, type: 'jpeg', quality: 82 });
  console.log(`  ${name}`);
}
/** Saves just `locator`, such as one card, as `name`. */
async function part(locator, name) {
  await locator.first().screenshot({
    path: new URL(`${name}.jpg`, OUT).pathname,
    type: 'jpeg',
    quality: 88,
  });
  console.log(`  ${name}`);
}
const wanted = (...names) => !only.length || names.some((name) => only.includes(name));

/** The activities the demo made, by title, as the signed-in page can see them. */
async function activityId(page, title) {
  await open(page, `/search?q=${encodeURIComponent(title)}`);
  const href = await page
    .locator('a[href^="/activities/"]')
    .filter({ hasText: new RegExp(title, 'i') })
    .first()
    .getAttribute('href');
  return href.replace(/[?#].*/, '');
}

// Signed out: the landing page.
if (wanted('landing')) {
  const { context, page } = await phone(null);
  await open(page, '/');
  await shot(page, 'landing');
  await context.close();
}

// A new member's Welcome, as a short-lived test account.
if (wanted('welcome')) {
  const admin = adminClient();
  const email = 'newcomer.test@byui.edu';
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: 'Nia Newcomer' },
  });
  if (error) throw new Error(`Making the newcomer failed: ${error.message}`);
  try {
    const { context, page } = await phone('newcomer');
    await open(page, '/welcome');
    await shot(page, 'welcome');
    await context.close();
  } finally {
    await admin.auth.admin.deleteUser(data.user.id);
  }
}

// Maya Member, the everyday member.
{
  const { context, page } = await phone('member');
  const night = await activityId(page, 'Board game night');
  const snow = await activityId(page, 'Snowshoe walk at Harriman');

  if (wanted('discover')) {
    await open(page, '/discover');
    await shot(page, 'discover');
  }
  // Two close-ups: the bottom bar, and one card that says ✓ Going.
  if (wanted('bottom-bar')) {
    // Post rises above the bar, so the picture starts higher.
    // The page behind it is hidden, so only the bar shows.
    await open(page, '/discover');
    await page.addStyleTag({ content: 'body > :not(nav.tabs) { opacity: 0 !important }' });
    const bar = await page.locator('nav.tabs').boundingBox();
    const rise = 18;
    await page.screenshot({
      path: new URL('bottom-bar.jpg', OUT).pathname,
      type: 'jpeg',
      quality: 88,
      clip: { x: bar.x, y: bar.y - rise, width: bar.width, height: bar.height + rise },
    });
    console.log('  bottom-bar');
  }
  if (wanted('card')) {
    await open(page, '/discover');
    const card = page.locator('article').filter({ hasText: '✓ Going' }).first();
    await part(card, 'card');
  }
  if (wanted('filters')) {
    await open(page, '/discover?cat=outdoors');
    await scrollTo(page, page.getByText('See what your fellow faculty', { exact: false }));
    await shot(page, 'filters');
  }
  if (wanted('search')) {
    await open(page, '/search?q=hike');
    await shot(page, 'search');
  }
  if (wanted('activity')) {
    await open(page, night);
    await shot(page, 'activity');
  }
  if (wanted('activity-going')) {
    await open(page, night);
    await scrollTo(page, page.getByRole('heading', { name: /who's going/i }));
    await shot(page, 'activity-going');
  }
  if (wanted('comments')) {
    await open(page, night);
    await scrollTo(page, page.getByRole('heading', { name: /updates/i }));
    await shot(page, 'comments');
  }
  if (wanted('rsvp-sheet')) {
    await open(page, night);
    await page.getByRole('button', { name: '✓ Going' }).last().click();
    await page.getByRole('dialog').waitFor();
    await shot(page, 'rsvp-sheet');
  }
  if (wanted('calendar')) {
    await open(page, night);
    await page.getByRole('button', { name: 'Add to calendar' }).click();
    await page.getByRole('dialog').waitFor();
    await shot(page, 'calendar');
  }
  if (wanted('activity-menu')) {
    await open(page, night);
    await page.getByLabel('More actions').click();
    await shot(page, 'activity-menu');
  }
  if (wanted('report')) {
    await open(page, `${night}/report`);
    await page.getByLabel('Spam / commercial').check();
    await shot(page, 'report');
  }
  if (wanted('new-activity', 'new-activity-more')) {
    await open(page, '/activities/new');
    await page.locator('#title').fill('Lunch and a walk around campus');
    await page.locator('#location_name').fill('Manwaring Center, main doors');
    await page.getByText('Food & Socials', { exact: true }).click();
    await page
      .locator('#description')
      .fill('Grab lunch together, then an easy 20-minute walk. Everyone welcome.');
    if (wanted('new-activity')) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot(page, 'new-activity');
    }
    if (wanted('new-activity-more')) {
      await page.getByText('More options').click();
      await scrollTo(page, page.getByText('Picture (optional)'));
      await shot(page, 'new-activity-more');
    }
  }
  if (wanted('cover')) {
    await open(page, snow);
    await shot(page, 'cover');
  }
  if (wanted('plans')) {
    await open(page, '/plans');
    await shot(page, 'plans');
  }
  if (wanted('groups')) {
    await open(page, '/groups');
    await shot(page, 'groups');
  }
  if (wanted('group')) {
    await open(page, '/groups/board-game-club');
    await shot(page, 'group');
  }
  if (wanted('group-updates')) {
    await open(page, '/groups/board-game-club');
    await scrollTo(page, page.getByRole('heading', { name: 'Members' }));
    await shot(page, 'group-updates');
  }
  if (wanted('alerts')) {
    await open(page, '/notifications');
    await shot(page, 'alerts');
  }
  if (wanted('profile')) {
    await open(page, '/people/00000000-0000-4000-8000-000000000002');
    await shot(page, 'profile');
  }
  if (wanted('me')) {
    await open(page, '/me');
    await shot(page, 'me');
  }
  if (wanted('me-more')) {
    await open(page, '/me');
    await scrollTo(page, page.locator('#theme'));
    await shot(page, 'me-more');
  }
  if (wanted('edit-profile')) {
    await open(page, '/me/edit');
    await shot(page, 'edit-profile');
  }
  if (wanted('settings-notifications')) {
    await open(page, '/me/notifications');
    await shot(page, 'settings-notifications');
  }
  if (wanted('settings-push')) {
    await open(page, '/me/notifications');
    await page.getByRole('button', { name: 'Turn on for this device' }).waitFor();
    await scrollTo(page, page.getByRole('heading', { name: /push to your phone/i }));
    await shot(page, 'settings-push');
  }
  if (wanted('delete')) {
    await open(page, '/me/delete');
    await shot(page, 'delete');
  }
  await context.close();
}

// Oscar Organizer, who hosts board game night and owns the group.
{
  const { context, page } = await phone('organizer');
  const night = await activityId(page, 'Board game night');
  if (wanted('organizer-activity')) {
    await open(page, night);
    await scrollTo(page, page.getByRole('heading', { name: /who's going/i }));
    await shot(page, 'organizer-activity');
  }
  if (wanted('edit-activity')) {
    // More options is open, since it has an end time.
    await open(page, `${night}/edit`);
    await scrollTo(page, page.getByText('Spots', { exact: true }));
    await shot(page, 'edit-activity');
  }
  if (wanted('post-update')) {
    await open(page, `${night}/update`);
    await page
      .locator('textarea')
      .fill('Heads up: the library closes at 10, so we wrap up at 9:45.');
    await shot(page, 'post-update');
  }
  if (wanted('new-group')) {
    await open(page, '/groups/new');
    await shot(page, 'new-group');
  }
  if (wanted('group-organizer')) {
    await open(page, '/groups/board-game-club');
    await scrollTo(page, page.getByRole('heading', { name: 'Coming up' }));
    await shot(page, 'group-organizer');
  }
  await context.close();
}

// Morgan Moderator.
if (wanted('mod')) {
  const { context, page } = await phone('moderator');
  await open(page, '/mod');
  await shot(page, 'mod');
  await context.close();
}

await browser.close();
