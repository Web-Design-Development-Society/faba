// Demo content for the member guide's screenshots (docs/guides/README.md). It runs against local
// Supabase only, as the seeded test personas in supabase/seed/local_accounts.sql, so every name in
// the guide is a made-up test persona, never a real member. Run it once after `npx supabase db
// reset`, with `npm run dev` running:
//
//   node docs/guides/scripts/demo-data.mjs
//
// It acts through the personas' own sessions, so Row Level Security and the database's rules apply
// as they do in the app. The activity with a picture is posted through the real form.
import { chromium } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import {
  BASE_URL,
  GUIDELINES_VERSION,
  PASSWORD,
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_URL,
  adminClient,
  signIn,
} from './local.mjs';

const GROUP = 'Board Game Club';
const PICTURED = 'Snowshoe walk at Harriman';

// A made-up winter scene for the activity's picture, drawn here so the guide uses no one's photo.
const COVER = `<!doctype html><body style="margin:0">
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
  <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#7fb2e5"/><stop offset="1" stop-color="#dcecf9"/></linearGradient></defs>
  <rect width="1200" height="800" fill="url(#sky)"/>
  <circle cx="930" cy="170" r="70" fill="#fff6d6"/>
  <path d="M0 520 L220 260 L380 430 L560 220 L760 470 L930 300 L1200 520 V800 H0Z" fill="#9db7cf"/>
  <path d="M220 260 L270 320 L240 315 L200 330Z M560 220 L620 290 L580 280 L530 300Z M930 300 L975 350 L940 345 L900 355Z" fill="#fff"/>
  <path d="M0 600 C250 520 450 640 700 580 C900 530 1050 600 1200 560 V800 H0Z" fill="#f4f8fc"/>
  <g fill="#2f5d50">
    <path d="M140 640 l40 -150 l40 150z M110 700 l70 -170 l70 170z"/>
    <path d="M980 620 l35 -130 l35 130z M955 680 l60 -150 l60 150z"/>
    <path d="M1080 650 l30 -110 l30 110z"/>
  </g>
  <path d="M300 760 C420 700 520 720 640 690" stroke="#c9d8e6" stroke-width="10" fill="none" stroke-dasharray="4 26" stroke-linecap="round"/>
</svg></body>`;

/** A client signed in as a persona, such as 'member' for member.test@byui.edu. */
async function as(persona) {
  const client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false },
  });
  const { error } = await client.auth.signInWithPassword({
    email: `${persona}.test@byui.edu`,
    password: PASSWORD,
  });
  if (error) throw new Error(`Signing in as ${persona} failed: ${error.message}`);
  return client;
}

/** Fails loudly when a call fails. */
function check({ data, error }, what) {
  if (error) throw new Error(`${what} failed: ${error.message}`);
  return data;
}

/** `days` from today at `time` (such as '19:00') in Rexburg, as an ISO time. */
function rexburg(days, time) {
  const day = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  const date = day.toLocaleDateString('en-CA', { timeZone: 'America/Denver' });
  const offset = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Denver',
    timeZoneName: 'longOffset',
  })
    .formatToParts(day)
    .find((part) => part.type === 'timeZoneName')
    .value.replace('GMT', '');
  return new Date(`${date}T${time}:00${offset}`).toISOString();
}

const maya = await as('member');
const oscar = await as('organizer');
const morgan = await as('moderator');
const ada = await as('admin');

const { data: group } = await oscar.from('groups').select('slug').eq('name', GROUP).maybeSingle();
const slug = group?.slug ?? (await story());
const { data: pictured } = await maya.from('activities').select('id').eq('title', PICTURED);
if (!pictured?.length) await pictureActivity();
console.log(`Demo content is ready. The group is at ${BASE_URL}/groups/${slug}`);

/** Steps 1 to 5: the group, the comments, the change and the report. */
async function story() {
  // 1. Oscar starts a group, and posts a game night in it.
  const slug = check(
    await oscar.rpc('create_group', {
      name: GROUP,
      category_id: 'games',
      join_policy: 'open',
      description:
        'Board and card games once a month, for all levels. New players welcome: we teach every game.',
    }),
    'Starting the group'
  );
  const { id: groupId } = check(
    await oscar.from('groups').select('id').eq('slug', slug).single(),
    'Reading the group'
  );
  check(
    await oscar.rpc('create_activity', {
      title: 'Game night: learn a new game',
      category_id: 'games',
      starts_at: rexburg(6, '19:00'),
      ends_at: rexburg(6, '21:00'),
      location_name: 'Madison Library meeting room',
      description: 'We teach the game in ten minutes, then play. Snacks welcome.',
      group_id: groupId,
      visibility: 'members',
    }),
    'Posting the group activity'
  );

  // 2. Others join the group, and Oscar posts an update to its members.
  for (const [client, who] of [
    [maya, 'Maya'],
    [morgan, 'Morgan'],
    [ada, 'Ada'],
  ]) {
    check(await client.rpc('join_group', { group_id: groupId }), `${who} joining the group`);
  }
  check(
    await oscar.rpc('post_group_update', {
      group_id: groupId,
      body: 'Welcome, everyone! From January we meet in the bigger room at the library. Bring a game you love if you like.',
    }),
    'Posting the group update'
  );

  // 3. Maya says she's going to Oscar's board game night, and they talk in its comments.
  const night = check(
    await oscar
      .from('activities')
      .select('id, starts_at, ends_at, version')
      .eq('title', 'Board game night')
      .gt('starts_at', new Date().toISOString())
      .order('starts_at')
      .limit(1)
      .single(),
    'Finding board game night'
  );
  check(await maya.rpc('rsvp', { activity_id: night.id, status: 'going' }), 'Maya going');
  check(await ada.rpc('rsvp', { activity_id: night.id, status: 'maybe' }), 'Ada maybe');
  check(
    await maya.rpc('post_comment', {
      activity_id: night.id,
      body: 'Can I bring my two kids? They are 12 and 14 and love games.',
    }),
    "Maya's comment"
  );
  check(
    await oscar.rpc('post_comment', {
      activity_id: night.id,
      body: 'Of course! The more the merrier.',
    }),
    "Oscar's reply"
  );

  // Maya's older alerts are read, so the new ones below stand out.
  const { data: old } = await maya.from('notifications').select('id');
  if (old?.length) {
    check(
      await maya.rpc('mark_notifications_read', { ids: old.map(({ id }) => id) }),
      'Reading old alerts'
    );
  }

  // 4. Oscar moves it half an hour later, and posts an update. Maya hears about both.
  const later = (iso) => iso && new Date(new Date(iso).getTime() + 30 * 60 * 1000).toISOString();
  check(
    await oscar.rpc('update_activity', {
      activity_id: night.id,
      expected_version: night.version,
      patch: { starts_at: later(night.starts_at), ends_at: later(night.ends_at) },
    }),
    'Moving board game night'
  );
  check(
    await oscar.rpc('post_activity_update', {
      activity_id: night.id,
      body: "I'll bring a few of my favorite games. We start at 7:30 now, so there's time to grab dinner first.",
    }),
    "Oscar's update"
  );

  // 5. A made-up seller posts an ad, and Maya reports it, so the moderators' queue has something in
  // it. The seller is a local test account like the personas, made with the local secret key.
  const admin = adminClient();
  const made = await admin.auth.admin.createUser({
    email: 'seller.test@byui.edu',
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: 'Sid Seller' },
  });
  if (made.error && !/already/i.test(made.error.message)) {
    throw new Error(`Making the seller failed: ${made.error.message}`);
  }
  if (made.data.user) {
    check(
      await admin
        .from('profiles')
        .update({
          guidelines_version: GUIDELINES_VERSION,
          guidelines_accepted_at: new Date().toISOString(),
        })
        .eq('id', made.data.user.id),
      "Accepting the seller's guidelines"
    );
  }
  const seller = await as('seller');
  const ad = {
    id: check(
      await seller.rpc('create_activity', {
        title: 'Free essential oils party',
        category_id: 'other',
        starts_at: rexburg(4, '18:00'),
        location_name: 'My house, ask for the address',
        description:
          'Learn how to earn extra income from home! Bring a friend and get a free gift.',
      }),
      'Posting the ad'
    ),
  };
  check(
    await maya.rpc('report_content', {
      target_type: 'activity',
      target_id: ad.id,
      reason: 'spam',
      note: "It's selling something, not an activity.",
    }),
    'Reporting the ad'
  );
  return slug;
}

/** Step 6: an activity with a picture, posted through the form. */
async function pictureActivity() {
  // 6. Maya posts an activity with a picture, through the form, as a member would.
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await signIn(context, 'member');
  const page = await context.newPage();
  await page.setContent(COVER);
  const cover = await page.locator('svg').screenshot({ type: 'jpeg', quality: 85 });
  await page.goto(`${BASE_URL}/activities/new`);
  await page.locator('#title').fill(PICTURED);
  await page.locator('#date').fill(rexburg(9, '10:00').slice(0, 10));
  await page.locator('#start_time').fill('10:00');
  await page.locator('#location_name').fill('Harriman State Park, Railroad Ranch');
  await page.getByText('Outdoors', { exact: true }).click();
  await page
    .locator('#description')
    .fill('An easy 2-mile loop on flat trails. Snowshoes to borrow if you ask by Friday.');
  await page.locator('#picture').setInputFiles({
    name: 'snowshoe.jpg',
    mimeType: 'image/jpeg',
    buffer: cover,
  });
  await page.locator('#alt').fill('Snowy hills and pine trees');
  await page.getByRole('button', { name: 'Post activity' }).click();
  await page.waitForURL(/\/activities\/[0-9a-f-]{36}/);
  console.log(`Posted ${page.url()}`);
  await browser.close();
}
