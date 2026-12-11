# FABA: Faculty Association Board Activities

## Software Design Document

|                    |                                                                                        |
| ------------------ | -------------------------------------------------------------------------------------- |
| **Status**         | Draft v0.1, for review by the FABA board and the development team                      |
| **Date**           | 2026-10-21                                                                             |
| **Codebase state** | Astro 7.4 minimal starter. No adapter, database, or auth is configured yet             |
| **Scope**          | Product, UX, architecture, data, delivery, and testing for Phases 0 to 6               |
| **Not in scope**   | Application code. This document is the input to implementation, not the implementation |

### How to read this document

- **Product and board readers:** Sections 1 to 5, 7, 13, and the [unresolved questions](#unresolved-questions-to-answer-before-development) at the end.
- **Developers:** "Decisions at a glance" below, then Sections 8 to 12 and 14.
- **Assumptions** appear as **Assumption:** callouts. Each one includes a recommended default so work can start, and anything flagged that way should be confirmed or overridden.
- **Requirement and story IDs** (such as `ACT-03` and `FR-RSVP-2`) are stable. Use them in issues, pull requests, and tests.

### Decisions at a glance

| Topic               | Decision                                                                                                                                                                                                                    | Section   |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Rendering           | Astro `output: 'server'` (on-demand by default). Only static public pages (about, privacy, guidelines, help) use `prerender = true`. The landing page stays on-demand so it can send signed-in members straight to Discover | 9.2       |
| Runtime             | **One Cloudflare Worker** runs the whole Astro app: pages, Astro Actions, and a few API routes. There is no separate API service                                                                                            | 9.1, 9.3  |
| Data access         | Server-side only. The Worker calls Supabase with **the signed-in user's JWT** and the publishable key, so Row Level Security (RLS) applies to every user request. Multi-step operations run as Postgres functions (RPC)     | 9.6, 9.8  |
| Browser to Supabase | **None** in early phases. The browser talks only to the FABA Worker, and auth cookies are `HttpOnly`                                                                                                                        | 9.4       |
| Sessions            | `@supabase/ssr` with the PKCE flow and cookie-based sessions. Middleware calls `getClaims()` on every request. `getSession()` is never trusted for authorization                                                            | 9.7       |
| Eligibility gate    | Four layers: Google `hd=byui.edu` hint, then the Supabase **before-user-created** auth hook, then a callback check, then an RLS helper. Together they form a lightweight gate, **not** employment verification              | 9.7       |
| Notifications       | Postgres writes one `notifications` row per recipient in the same transaction as the change that caused it. Notifications are shown in the app                                                                              | 8.8, 9.12 |
| Scheduled jobs      | `pg_cron` in Supabase for data jobs (reminders, cleanup, recurring-activity generation)                                                                                                                                     | 9.3       |
| Environments        | Local (Supabase CLI) → per-PR preview (against the staging database) → staging → production. Staging and production use separate Supabase projects and share a Google OAuth client (ADR-020)                                | 11        |
| CI/CD               | GitHub Actions. Database migrations run before each Worker deploy and follow expand/contract so a rollback never breaks the database                                                                                        | 11        |
| Phasing changes     | Basic **"I'm going" RSVP** and **minimal moderation** move into Phase 1, ahead of the suggested outline, because neither the product nor user-generated content is safe or useful without them                              | 5         |

---

## 1. Executive summary

### The problem

BYU-Idaho has roughly **600 full-time** and **2,000 part-time** faculty. Faculty social life (hikes, game nights, pickleball, potlucks, book clubs) is organized today through scattered message threads, group texts, and word of mouth. That causes predictable problems:

- **Discovery is luck.** If you are not on the right thread you never hear about the activity. Part-time faculty, who are about 77% of all faculty and are often remote or on campus only briefly, are the most likely to miss out.
- **Organizing is high-friction.** Organizers cannot easily gauge interest, share updates, or tell people about a change of plans.
- **Official channels are the wrong tool.** University announcement lists and calendars are built for official business. Informal social activity either clutters them or never reaches them.

### The proposed solution

FABA is a **mobile-first web app** where faculty sign in with their school Google account and can:

1. See what is happening soon.
2. Say "I'm in" with one tap.
3. Post their own activity in under a minute.
4. Get in-app updates when plans change.

Over later phases FABA adds recurring activities, interest groups, and informal leagues.

### Intended users

All faculty with an `@byui.edu` Google account, plus a small team of FABA board members who moderate and curate. **Assumption:** realistic engagement is 300 to 800 active accounts in year one, with tens (not thousands) of concurrent users at peak.

### Value

| For                          | Value                                                                                                     |
| ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| Faculty                      | One trusted, informal place to find people and things to do, without joining a dozen group threads        |
| Part-time and remote faculty | A visible on-ramp to the faculty community, including online activities                                   |
| Organizers                   | Activities posted in seconds, attendance visible at a glance, attendees notified of changes automatically |
| FABA board                   | Less coordination overhead, and aggregate, privacy-respecting insight into what faculty enjoy             |

### Design stance

FABA is a **small application**. Load is not a design driver. **Simplicity, privacy, speed on phones, and maintainability by a small team** are. Every choice below favors fewer moving parts.

---

## 2. Goals and non-goals

### Goals

| #   | Goal                                                | How we will know (suggested targets, refined in Phase 0)                                                                                                 |
| --- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | Make faculty activities easy to discover on a phone | Median time from opening the app to seeing upcoming activities under 2 seconds on 4G. At least 40% of weekly visitors open an activity detail            |
| G2  | Make organizing low-friction                        | A new activity can be published in 60 seconds or less with no more than 5 required fields. At least 30 organizer-created activities per month by month 3 |
| G3  | Increase participation and connection               | At least 50% of activities get 3 or more "going" RSVPs. Repeat attendance (people attending 2 or more activities a semester) keeps growing               |
| G4  | Include part-time and remote faculty                | Part-time share of active users trends toward their share of faculty. Online activities exist every month                                                |
| G5  | Keep people informed without noise                  | Fewer than 10% of users mute notifications. Cancellation and change notifications reach 100% of affected attendees in-app                                |
| G6  | Protect privacy and keep the space welcoming        | Zero data exposure to non-members. Reported content is reviewed within 2 business days                                                                   |
| G7  | Stay cheap and maintainable                         | Hosting costs about $35/month or less. A new developer can run the app locally in under 30 minutes                                                       |

### Non-goals

FABA will **not**:

- **Act as an official university communication channel**, or claim authority over official announcements. Every page footer states this.
- **Verify employment**, distinguish full-time from part-time status, or integrate with HR, payroll, the faculty directory, the student information system, or campus SSO.
- **Replace** university calendars, announcement lists, the LMS, or departmental tools.
- **Handle money**: no payments, ticketing, dues, or reimbursements. A free-text "cost note" is allowed.
- **Offer chat**: no direct messages, group chat, or threaded discussion in early phases. One-way organizer updates cover the core need.
- **Be a social network**: no followers, likes, feeds ranked by algorithm, stories, or photo galleries.
- **Be public**: no activity, profile, or attendee data is visible to anyone who is not signed in.
- **Ship native apps.** The web app is installable to the home screen in Phase 3 (as a PWA). Native apps are not planned.
- **Manage liability**: no waivers or insurance. A participation disclaimer is shown (see [open questions](#unresolved-questions-to-answer-before-development)).

---

## 3. Users and roles

### 3.1 Roles

FABA has **two global roles** (member and moderator/admin) and **two contextual roles** (organizer of a specific activity, and organizer of a specific group or league). Contextual roles come from ownership, not from an account setting. Anyone can become an organizer by creating something.

| Role                                      | Who                                                                                                  | How someone gets it                                                      | Introduced     |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------- |
| **Unauthenticated visitor**               | Anyone with the URL                                                                                  | Default                                                                  | Phase 1        |
| **Member** (authenticated faculty member) | A person signed in with an eligible `@byui.edu` Google account who accepted the community guidelines | Signs in and completes the one-screen welcome                            | Phase 1        |
| **Activity organizer**                    | A member who created an activity, or was added as a co-organizer (Phase 3)                           | Creates an activity                                                      | Phase 1        |
| **Group or league organizer**             | A member who owns or co-organizes a group or league                                                  | Creates a group or league, or is promoted by its owner                   | Phases 3 and 4 |
| **Moderator**                             | A FABA board member or trusted volunteer                                                             | Granted by an admin                                                      | Phase 1        |
| **Admin** (board administrator)           | One to three board leaders, including at least one technical owner                                   | Set by database migration or SQL runbook in Phase 1. Admin UI in Phase 3 | Phase 1        |

A member can be suspended (cannot sign in or act) or deactivated (deleted or left). Neither state is a role. Both are profile statuses.

### 3.2 Responsibilities

- **Visitor:** none. Sees only the landing page, "about", privacy notice, community guidelines, and the sign-in button.
- **Member:** follows the community guidelines and keeps RSVPs reasonably accurate.
- **Activity organizer:** keeps details accurate, cancels rather than ghosts, posts updates when plans change, and keeps any private location details appropriate.
- **Group or league organizer:** keeps membership and schedules current, handles disputes informally, and escalates to moderators when needed.
- **Moderator:** reviews reports within 2 business days, hides inappropriate content, suspends members for serious or repeated violations, and records a reason for every action (written to the audit log automatically).
- **Admin:** everything a moderator can do, plus managing moderators and categories, featuring board activities, reviewing the audit log, and owning the privacy notice and guidelines.

### 3.3 Permission matrix

Legend: ✅ allowed · 🔸 only for their own items, or items they organize · — not allowed. P*n* means the permission arrives in Phase _n_.

| Capability                                   | Visitor | Member                       | Activity organizer | Group/league organizer | Moderator            | Admin                |
| -------------------------------------------- | ------- | ---------------------------- | ------------------ | ---------------------- | -------------------- | -------------------- |
| View landing, guidelines, privacy            | ✅      | ✅                           | ✅                 | ✅                     | ✅                   | ✅                   |
| Browse and view activities                   | —       | ✅                           | ✅                 | ✅                     | ✅                   | ✅                   |
| View member profiles                         | —       | ✅                           | ✅                 | ✅                     | ✅                   | ✅                   |
| See member email                             | —       | Only if that member opted in | Same               | Same                   | ✅                   | ✅                   |
| RSVP                                         | —       | ✅                           | ✅                 | ✅                     | ✅                   | ✅                   |
| See attendee list                            | —       | ✅                           | ✅                 | ✅                     | ✅                   | ✅                   |
| See private location details (P2)            | —       | When going                   | 🔸                 | 🔸 (group activities)  | ✅                   | ✅                   |
| Create activity                              | —       | ✅                           | ✅                 | ✅                     | ✅                   | ✅                   |
| Edit or cancel activity                      | —       | —                            | 🔸                 | 🔸 (group activities)  | Hide only            | Hide only            |
| Post organizer update (P2)                   | —       | —                            | 🔸                 | 🔸                     | —                    | —                    |
| Remove an attendee (P3)                      | —       | —                            | 🔸                 | 🔸                     | ✅                   | ✅                   |
| Create group (P3) or league (P4)             | —       | ✅                           | ✅                 | ✅                     | ✅                   | ✅                   |
| Manage group members, teams, schedule        | —       | —                            | —                  | 🔸                     | Hide or archive only | Hide or archive only |
| Report content or a member                   | —       | ✅                           | ✅                 | ✅                     | ✅                   | ✅                   |
| View reports queue, hide content             | —       | —                            | —                  | —                      | ✅                   | ✅                   |
| Suspend or reinstate a member                | —       | —                            | —                  | —                      | ✅                   | ✅                   |
| Feature an activity as a board activity (P2) | —       | —                            | —                  | —                      | —                    | ✅                   |
| Manage categories and moderators             | —       | —                            | —                  | —                      | —                    | ✅                   |
| View audit log                               | —       | —                            | —                  | —                      | Own actions          | ✅                   |
| View aggregate analytics (P5)                | —       | —                            | —                  | —                      | ✅                   | ✅                   |

Moderators deliberately **cannot edit** another person's activity. They can only hide it, with a reason the organizer can see. This keeps authorship honest and the audit trail simple.

---

## 4. Core user journeys

Tap counts assume the user is signed in and starts on the Home (Discover) screen, unless stated otherwise. "Tap" means one deliberate touch, and typing counts separately.

### J1. Signing in with Google (first time)

1. The visitor opens FABA and sees the landing page (UI-37): the big FABA logo, whose two people give each other a high five, the motto, a one-sentence purpose statement with three short points, a **Continue with Google** button, and a note that the app is for BYU-Idaho faculty with an `@byui.edu` account.
2. They tap **Continue with Google**. Google shows the account chooser, pre-filtered toward `byui.edu` accounts by the `hd` hint.
3. They choose their `@byui.edu` account and consent. Only the basic scopes are requested: name, email, and profile picture.
4. FABA lands them on **Welcome** (a single screen). Their display name and photo are prefilled from Google. They see three short community guidelines, one checkbox ("I'm a BYU-Idaho faculty member and I'll follow these guidelines"), and a **Let's go** button.
5. They arrive on Home.

**Taps:** about 4 (Continue, choose account, check the box, Let's go).
**Returning users:** one tap on Continue with Google, or zero while the session is still valid.

**Edge cases:**

- **Non-`@byui.edu` account:** a friendly "FABA is for BYU-Idaho faculty" page appears, with a **Try a different account** button that forces Google's account chooser. No FABA account is created.
- **Google error or cancel:** the user returns to the landing page with an inline message ("Sign-in was cancelled. Try again?").
- **Suspended member:** a "Your access is paused" page appears with a way to contact the board.
- **Deep link while signed out** (for example, an activity URL shared in a text): after sign-in the user goes straight to that activity.

### J2. Viewing upcoming activities

1. The user opens FABA and sees Home immediately. The page is server-rendered, with no loading spinner on first paint.
2. If they are going to something in the next 7 days, a **Your next plan** card appears at the top. (UI-24 removed it on 2026-11-17. A sentence at the top says what Discover is for.)
3. A chronological list follows, grouped by day ("Today", "Tomorrow", "Sat, Oct 24"). Each card shows the category icon, title, time, place, going count, and the user's own RSVP state.
4. **Show more** at the bottom loads the next 20 (cursor pagination).

**Taps:** 0 to see activities, 1 to open a detail.

### J3. Searching and filtering

1. Filter chips sit directly under the header: **All · This week · This weekend · Outdoors · Games · Sports · Online · Family-friendly**. One tap applies a chip, and the filter lives in the URL so links are shareable.
2. The search icon opens a full-width search field with recent searches. Results update on submit (Phase 2). Search covers title, description, place, and organizer name.
3. **More filters** opens a bottom sheet for date range, category, in person or online, has spots left, and free. A **Clear** action is always visible.

**Taps:** 1 for a common filter, 2 plus typing for a search.

**Edge cases:**

- **No results:** the empty state suggests clearing filters and offers **Start one yourself**.

### J4. Creating an activity

1. The user taps **＋** (center of the bottom navigation).
2. A single-screen form appears with five required fields:
   - **What** (title)
   - **When** (date and start time, with quick picks "Today", "Tomorrow", "This Sat")
   - **Where** (place name, or an **Online** toggle that turns the field into a link)
   - **Category** (chips)
   - **Details** (optional description)
3. **More options** (collapsed) holds: end time, capacity, guests welcome, cost note, what to bring, private details for attendees, the group and who can see it (GRP-03), and **Repeats** (REC-01): Doesn't repeat, Weekly, Every 2 weeks, Monthly on the same date, or Monthly on the same weekday, the last two named from the chosen date ("Monthly on the 2nd Tuesday", where a 5th is the last), with a **Last date** that's empty to keep going and at most 12 months after the first. A series' dates are separate activities, made 8 weeks ahead and topped up daily by `pg_cron` on the series' calendar in Rexburg time, each with the organizer going, the tags and the details for attendees, and each saying how often it repeats. A series counts as one post toward the daily limit.
4. **Post** publishes immediately, with no draft or approval step. The user lands on the new activity's page with a "Posted!" toast and a **Share** button (native share sheet).
5. The organizer is automatically marked as going.

**Taps:** about 6 plus typing. **Target:** publish in 60 seconds or less.

**Edge cases:**

- **Start time in the past:** inline error.
- **End time before start time:** inline error.
- **Connection drops:** the form keeps the entered values (a local draft in browser storage) and retries.
- **Daily limit:** creating more than 10 activities in a day gets a friendly limit message.
- **Copy a past activity** (Phase 2): on the page of an activity they organized that's over or cancelled, the organizer chooses **Post again**, beside **Edit**. Create opens with everything prefilled except the date and times, including the tags and the details for attendees, and says "Copied from Board game night. Pick a new date and time." A moderator-hidden activity can't be copied. The new activity keeps only `copied_from_id`, for analytics.

### J5. Editing or cancelling an activity

1. The organizer opens their activity and taps **Edit** (visible only to organizers).
2. The same form appears, prefilled. They change the time and tap **Save**.
3. **Phase 2 onward:** if the time, date, or place changed and people are going, a confirmation reads "12 people are going. We'll let them know about the change." Attendees get an "Activity changed" notification showing old and new values.
4. **Cancel activity** lives at the bottom of the edit screen as a destructive button. It asks for an optional short reason and needs one confirmation. The activity stays visible with a **Cancelled** banner (so people who did not see a notification are not confused), drops out of default discovery, and notifies attendees (Phase 2).

**Taps:** edit is about 3 plus typing, cancel is 3.

**Edge cases:**

- **Editing a past activity:** only the description can change (for example, to add a thank-you note).
- **Un-cancel:** allowed until the start time. It notifies attendees that the activity is back on.
- **Two organizers editing at once** (Phase 3): optimistic concurrency. The second save is told to refresh.

### J6. RSVPing to an activity

1. On a card or the detail page, the user taps **I'm in**. The button flips immediately to **✓ Going** (optimistic), the count increments, and an "You're going. Undo" toast shows for 5 seconds.
2. Tapping **✓ Going** opens a small sheet with three options:
   - **Can't make it** (withdraw)
   - **Maybe** (Phase 2)
   - **Bringing guests: 0/1/2/3** (Phase 2, only when the organizer allows guests)
3. **Full activities** (Phase 2): the button reads **Full** and is disabled. **Phase 3:** **Join waitlist**, with automatic promotion and a notification.

**Taps:** 1 to RSVP, 2 to change.

**Edge cases:**

- **Cancelled or past activities:** RSVP is disabled.
- **Last spot taken by someone else at the same moment:** the server is authoritative. The UI reverts and explains "Just filled up."
- **Without JavaScript:** the button is a normal form POST and still works.

### J7. Viewing attendees

1. On the detail page, a row of avatars with a count ("12 going · 3 maybe") is tappable.
2. A bottom sheet lists attendees: avatar, display name, and department. The organizer appears first with a badge, and guests are shown as "+2".
3. Tapping a name opens that member's profile.

**Taps:** 1 to view, 2 to reach a profile.

**Privacy:** only members see attendee lists. "Can't make it" responses are never shown to anyone except the person who gave them. The organizer additionally sees "maybe" responses and guest counts.

### J8. Receiving an in-app notification (Phase 2)

1. An organizer changes an activity's time. The user's bell icon shows a badge (for example **2**) on their next page load, or within about 60 seconds while the app is open in the foreground.
2. They tap the bell and see the **Notification center**: newest first, unread items emphasized, each with an icon, one-line summary ("Board game night moved to 7:30 PM, Fri"), and relative time.
3. Tapping a notification marks it read and opens the activity. **Mark all read** is available at the top.

**Taps:** 2 from any screen to reach the relevant activity.

**Edge cases:**

- **Notification for a hidden or deleted activity:** the notification stays, but opens a "No longer available" state.
- **Repeat edits:** several edits within 10 minutes collapse into one notification (deduplication key per activity, recipient, and window).

### J9. Organizing a recurring activity (Phase 3)

1. In the create form, under **More options**, the organizer toggles **Repeats**.
2. They choose a pattern: **Weekly** (default, on the same weekday as the chosen date), **Every 2 weeks**, or **Monthly**, which can be **Monthly on the same date** or on **the nth weekday** (for example, the 2nd Tuesday).
3. They choose an end: **On a date**. A quick pick for "end of semester" appears if admins have entered semester dates. The default is "8 weeks", rolling.
4. **Post** creates the series. Individual dates appear in discovery as separate activities labeled **Weekly**.
5. Attendees can tap **I'm in for all upcoming** once, or RSVP to individual dates.
6. When editing, the organizer chooses **Just this date** or **This and all future dates**. Cancelling one date is the common case and takes 2 taps.

**Edge cases:**

- **Holidays:** no automatic skipping. The organizer cancels individual dates.
- **Time zone and daylight saving:** occurrences are generated in the series' local time zone (default `America/Denver`), so 7:00 PM stays 7:00 PM across daylight saving changes.

### J10. Creating or joining an informal league (Phase 4)

**Organizer flow:**

1. **Groups → ＋ → League** opens a short form: sport or game, season name and dates, format (teams or individual ladder), team size range, and registration open or closed.
2. Members register as a **player** (optionally with a note such as "beginner" or "can sub") or as a **free agent**.
3. The organizer creates teams and assigns players (a manual list, with **Auto-balance** offered later as a Could Have).
4. The organizer builds the schedule: add games one by one, or generate a round robin. Each game is an activity, so RSVP, reminders, and change notifications work with no extra code.
5. After each game, either captain enters the score. The other captain or the organizer confirms. Standings update automatically.

**Member flow:**

1. A member finds the league under **Groups** or through a "Registration open" activity card.
2. They tap **Join season**, then **Player** or **Free agent**.
3. **My plans** shows their games, and they RSVP "Can play" or "Can't play" so captains know who is coming.

**Edge cases:**

- **Uneven teams:** handled manually by the organizer.
- **Forfeits:** recorded as a status, not a score.
- **Mid-season joins:** allowed; the organizer assigns them to a team.
- **Disputes:** handled by the organizer, with moderators only for conduct issues.

---

## 5. Phased product roadmap

### 5.1 Changes from the suggested outline, and why

| Change                                                                                          | Reason                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A basic **"I'm going" RSVP**, going count, and attendee list move from Phase 2 into **Phase 1** | Without them, Phase 1 is only a bulletin board, and organizers cannot see who is coming, which is the main reason to use FABA instead of a group thread. The feature is one table and one action. Capacity, maybe, guests, and waitlists stay in Phases 2 and 3 |
| **Edit and cancel** move into **Phase 1**                                                       | Anyone who can post must be able to fix a typo or call an activity off. The _notifications_ about changes stay in Phase 2                                                                                                                                       |
| **Minimal moderation** (report, hide, suspend, audit log) moves into **Phase 1**                | User-generated content exists from day one, so the board needs a way to respond from day one. The richer moderation tools stay in Phase 3                                                                                                                       |

**Assumption:** the team is about 2 developers plus part-time product/design help from the board. Duration estimates below are rough calendar weeks for that team and should be re-estimated in Phase 0.

### 5.2 Roadmap overview

```mermaid
flowchart LR
  P0["Phase 0<br/>Discovery and foundation<br/>~2-3 wks"] --> P1["Phase 1 (MVP)<br/>Sign in · profiles · activities<br/>basic RSVP · minimal moderation<br/>~5-6 wks"]
  P1 --> P2["Phase 2<br/>Participation and awareness<br/>search · filters · in-app notifications<br/>~5-6 wks"]
  P2 --> P3["Phase 3<br/>Community<br/>groups · recurring · waitlist · follows<br/>~6-8 wks"]
  P3 --> P4["Phase 4<br/>Informal leagues<br/>~6-8 wks"]
  P4 --> P5["Phase 5<br/>Advanced reminders · analytics"]
  P5 --> P6["Phase 6<br/>Scale, optimize, long-term<br/>ongoing"]
```

Every phase ends in a production release that is usable on its own. If funding or energy stops after any phase, FABA still works.

---

### Phase 0: Discovery and technical foundation

**Main objective:** Answer the blocking questions and stand up a "walking skeleton": a deployed app where a real `@byui.edu` user can sign in, see seeded data, and sign out, in staging and production, through the full CI/CD pipeline.

**Features included**

- **Dropped:** stakeholder interviews with 6 to 10 faculty. Zack Alvey acts as the faculty expert for FABA's needs and requirements instead (FND-01).
- A pilot group of about 25 faculty, recruited for the Phase 1 soft launch (FND-11).
- Answers to the [unresolved questions](#unresolved-questions-to-answer-before-development), recorded as decisions in `docs/adr/`.
- Confirmation with BYU-Idaho IT that `@byui.edu` Google Workspace accounts can authorize a third-party OAuth app (see risk R-AUTH-2).
- Repository setup: Cloudflare adapter, linting, formatting, type checking, test runners, and GitHub Actions.
- Supabase projects (staging, production), Cloudflare Workers (staging, production), Google OAuth clients (dev, staging, production), and domain setup.
- Auth spike: Google sign-in, domain gate, `HttpOnly` cookie sessions, and email-change behavior.
- Low-fidelity wireframes for Home, Activity detail, Create, and Welcome. Tested on phones with 5 faculty.
- Community guidelines (draft), privacy notice (draft), and participation disclaimer (draft).

**Intentionally excluded:** any user-facing feature beyond sign-in and a placeholder home; visual polish.

**User stories:** `FND-02` to `FND-11`. `FND-01` was dropped. `FND-10` covers skeleton versions of `AUTH-01` to `AUTH-03`.

**Acceptance criteria**

- A real `@byui.edu` account can sign in on staging and production. A personal Gmail account is rejected and no `auth.users` row is created.
- A PR produces a preview URL. Merging to `main` deploys to staging. A release tag with approval deploys to production.
- Database migrations run automatically in CI and in deploys. pgTAP tests run in CI.
- The privacy notice, guidelines, and disclaimer are approved by the board.

**Dependencies:** board sponsorship; IT confirmation on Google Workspace OAuth; a domain decision; Cloudflare and Supabase accounts with a payment method.

**Risks:** Google Workspace blocks third-party apps (R-AUTH-2); university branding or approval delays (R-POL-1); unclear ownership (R-OPS-1).

**Definition of done**

- The walking skeleton is deployed to production behind the domain gate.
- ADRs are recorded for rendering mode, data access, environments, and auth.
- The Phase 1 backlog is estimated and prioritized.

**Suggested success metrics:** a new developer runs the app locally in under 30 minutes; a CI run takes under 10 minutes; every blocking question has an answer or a decision with an owner.

---

### Phase 1: MVP (sign in, profiles, activities, basic RSVP, minimal moderation)

**Main objective:** Faculty can find and post activities and say "I'm going." The board can respond to problems. This is the smallest version that is worth telling faculty about.

**Features included**

- **Sign in, sign out, and sessions:** Google sign-in, domain gate, welcome with guidelines acceptance, sign out, deep-link return.
- **Profiles:** display name, avatar, optional department and short bio, optional "show my email to other faculty" toggle, and an optional "I'm based in the Rexburg area / elsewhere" setting.
- **Activities:** create, view, edit, cancel, and un-cancel. Fields are title, date and time, place or online link, category, and description. An optional end time and cost note sit under **More options**.
- **Discovery:** a chronological Home feed of upcoming activities grouped by day, with category chips (in-URL filters) and a **Your next plan** card. (UI-24 removed the card on 2026-11-17.)
- **RSVP (basic):** "I'm in" and "Can't make it", a going count, and an attendee list. The organizer is auto-going.
- **My activities:** a simple list of what I'm going to and what I organize.
- **Moderation (minimal):** report an activity or profile; a moderator queue; hide and unhide an activity (with a reason shown to the organizer); suspend and reinstate a member; an automatic audit log.
- **Fixed category list**, managed by migration: Outdoors · Sports & Fitness · Games · Food & Socials · Arts & Crafts · Learning & Hobbies · Service · Family · Online & Remote · Other.
- **Footer disclaimer** ("informal, not an official BYU-Idaho channel") and participation disclaimer.
- **Account deletion** (self-service).

**Intentionally excluded:** notifications of any kind (the on-screen state is the confirmation), search, capacity, maybe, guests, waitlists, recurring activities, groups, leagues, images or uploads, comments, and admin UI for categories and moderators (SQL runbooks are used instead).

**User stories:** `AUTH-01` to `AUTH-05`, `PROF-01` to `PROF-05`, `ACT-01` to `ACT-06`, `RSVP-01` to `RSVP-03`, `MOD-01` to `MOD-06`, `HIST-02`, `INFO-01`, `OPS-01`.

**Acceptance criteria**

- All Phase 1 Must Have stories pass their acceptance criteria in staging.
- RLS tests prove that a signed-out user and a non-eligible JWT can read **nothing** from any table.
- Home renders in under 2.0 seconds (Largest Contentful Paint) on a mid-range Android phone over throttled 4G. Total JavaScript is 30 KB or less (gzipped) per page.
- WCAG 2.2 AA automated checks (axe) pass on all pages. A manual screen-reader pass is done on iOS VoiceOver and Android TalkBack.
- A pilot group of about 25 faculty (board members plus volunteers, including part-time) uses the app for 2 weeks with no Severity 1 issues open.

**Dependencies:** Phase 0 complete; guidelines, privacy notice, and disclaimer approved; at least 2 moderators named.

**Risks:** low initial content ("empty room", R-ADOPT-1); students with `@byui.edu` accounts (R-AUTH-1); scope creep toward notifications (R-SCOPE-1).

**Definition of done**

- Released to production. The board announces FABA through its normal channels, with the board seeding 10 to 15 real activities before the announcement.
- Runbooks exist for: grant moderator, merge or transfer an account, handle a takedown request, restore from backup.

**Suggested success metrics (first 6 weeks after announcement)**

- At least 200 accounts, at least 25% of them part-time.
- At least 25 activities posted by at least 12 distinct organizers.
- At least 50% of activities reach 3 or more going.
- At least 35% of members return in a second week.
- Zero unauthorized data exposure. The median time to resolve a report is 2 business days or less.

---

### Phase 2: Participation and awareness

**Main objective:** Help people find the right activity quickly and keep attendees informed without leaving the app.

**Features included**

- **Search and filters:** keyword search (Postgres full-text search); date filters (Today, This week, This weekend, custom range); in person or online; has spots; free; family-friendly; curated tags.
- **Richer RSVP:** optional capacity with a **Full** state; "Maybe"; guest count (when the organizer allows guests).
- **My plans tab:** upcoming RSVPs and organized activities, plus a **Past** list.
- **In-app notifications:**
  - **Notification center**, with an unread badge on the bell.
  - **Activity changed** (time, date, or place) and **activity cancelled or restored**, sent to everyone going or maybe.
  - **Organizer updates:** a short one-way post to attendees, shown on the activity page and sent as a notification.
  - **RSVP confirmation:** created as already-read, so it appears in history without inflating the badge.
  - **Organizer digest-style notices:** batched "3 new people are going to Board game night", at most one per activity per hour.
  - **In-app reminders:** the morning of the activity, or 2 hours before for evening activities.
  - **Board announcements:** an admin features an activity, and every member gets one notification. Guidance is 2 or fewer per month.
  - **Mute an activity:** stop updates from one activity.
- **"New since your last visit"** marker on Home, instead of a notification for every new activity.
- **Private details for attendees:** an exact address, gate code, or meeting link, visible only to going attendees and organizers.
- **Add to calendar:** a per-activity `.ics` download and a Google Calendar link.
- **Post again:** duplicate a past activity.
- **Share:** native share sheet. The shared link requires sign-in.

**Intentionally excluded:** notification preferences beyond per-activity mute (Phase 3); new-activity notifications for category follows (Phase 3); waitlist (Phase 3); real-time push (polling only); comments.

**User stories:** `SRCH-01` to `SRCH-03`, `RSVP-04` to `RSVP-06`, `RSVP-08`, `NOTIF-01` to `NOTIF-08`, `ACT-07` to `ACT-09`, `ACT-11`, `MOD-07`.

**Acceptance criteria**

- When an activity's time, date, or place changes, a notification appears for every going and maybe attendee within one page load. Deduplication collapses edits made within 10 minutes.
- The unread count is correct after mark-read, mark-all-read, and new notifications (integration tests).
- Search returns relevant results for title, description, place, and organizer name within 300 ms server time for the expected data volume.
- Capacity is never exceeded under concurrent RSVPs (a concurrency test with 20 parallel requests).
- Private details are never present in the HTML or API responses for non-attendees (RLS test plus end-to-end test).

**Dependencies:** Phase 1 in production; `pg_cron` enabled in Supabase (for reminders); the notification copy deck reviewed by the board.

**Risks:** notification overload (R-NOTIF-1); permission errors around private details (R-DB-1).

**Definition of done:** released; notification types documented in `docs/notifications.md` (type, trigger, recipients, copy, dedupe rule); support FAQ updated.

**Suggested success metrics**

- At least 60% of weekly active users open the notification center weekly.
- Less than 5% of attendee-activity pairs are muted.
- At least 40% of discovery sessions use a chip or search.
- More than 10% of activities use "Post again" by the end of the phase.

---

### Phase 3: Community (groups, recurring activities, follows, stronger moderation)

**Main objective:** Support ongoing communities (the Tuesday pickleball crowd, the hiking club) rather than one-off events, and give moderators better tools as volume grows.

**Features included**

- **Interest groups:** create, join, and leave. Join policy is open or approval. Groups have organizers, group activities, and group updates (one-way posts). Activity visibility is "all members" or "group members only".
- **Recurring activities:** weekly, every 2 weeks, or monthly series; edit "just this date" or "this and future"; cancel one date; "I'm in for all upcoming".
- **Waitlist** with automatic promotion and a notification.
- **Co-organizers** on activities.
- **Follows:** follow categories or groups, and get "New activity in Outdoors" notifications. These are batched: at most one notification per follow per day.
- **Notification preferences:** per-type on/off for in-app delivery, stored with a `channel` column (only `in_app` exists yet).
- **Organizer tools:** remove an attendee, see guest totals, export the attendee list as CSV (names only).
- **Moderation:** report groups; moderator notes; reason templates; admin UI for categories and moderators; audit log viewer.
- **PWA:** web app manifest and an installable icon. The service worker is limited to an offline fallback page.
- **Personal calendar feed** (Could Have): a private, revocable iCal URL listing activities I'm going to.
- **History:** a "Past" archive for my attended and organized activities, and group activity history.

**Intentionally excluded:** leagues, teams, scores; comments (re-evaluate at the end of the phase); image uploads.

**User stories:** `GRP-01` to `GRP-05`, `REC-01` to `REC-04`, `RSVP-07`, `RSVP-09`, `ACT-10`, `NOTIF-09`, `NOTIF-10`, `MOD-08`, `HIST-01`, `CAL-01`, `PWA-01`, `UI-01`.

**Acceptance criteria**

- Generating recurring dates is correct across daylight saving transitions (unit-tested for the 2027 transitions).
- Group-only activities are invisible to non-members in every list, search, notification, and `.ics` endpoint (RLS tests).
- Waitlist promotion is first-in, first-out and atomic under concurrent cancellations.
- Follow notifications are batched to at most one per follow per day.

**Dependencies:** Phase 2 notification model; moderators trained on the new tools.

**Risks:** a group sprawl of empty groups (mitigated by auto-archiving groups with no activity after 6 months); permission complexity (R-DB-1).

**Definition of done:** released; a group organizer guide is published; an RLS test matrix covers groups.

**Suggested success metrics**

- At least 10 active groups (with an activity in the last 30 days).
- At least 30% of activities belong to a series or group.
- Waitlist promotions accepted (not withdrawn) at a rate of 70% or more.

---

### Phase 4: Informal leagues and team management

**Main objective:** Let faculty run casual seasonal leagues (pickleball, basketball, bowling, chess, video games) without spreadsheets.

**Features included**

- **League** as a type of group, with **seasons** (name, dates, registration open or closed).
- **Registration** as a player or free agent, with an optional note.
- **Teams:** name, color, and captain. The organizer assigns players. An individual-ladder format is also supported for one-on-one sports and games.
- **Schedule:** games are activities linked to two teams. Add them manually or generate a single round robin. Byes are handled.
- **Availability:** the RSVP labels on game activities become "Can play" and "Can't play". Captains see their roster's availability.
- **Scores and standings:** a captain reports the score and the opponent or organizer confirms. Win-loss-tie standings use configurable points. Forfeits are recorded as a status.
- **Substitute requests** (Could Have): a captain posts "need 1 sub", which notifies the league's free agents.

**Intentionally excluded:** brackets and playoffs (Could Have, later); player statistics; payments and dues; officials; scheduling optimization.

**User stories:** `LEAG-01` to `LEAG-08`.

**Acceptance criteria**

- A season can be set up, registered, teamed, scheduled, played, scored, and closed in staging by a non-developer in under 30 minutes for 6 teams.
- Standings recompute correctly from confirmed scores only (unit-tested).
- Only captains, organizers, and moderators can enter or confirm scores.

**Dependencies:** Phase 3 groups and the activity model.

**Risks:** complicated league management (R-LEAG-1); disputes over scores (mitigated: organizer has final say; scores are informal).

**Definition of done:** released; a league organizer guide is published; one real league completes a season during the phase.

**Suggested success metrics:** at least 2 leagues in the first semester; at least 80% of games have a confirmed score within 3 days; returning players next season.

---

### Phase 5: Advanced reminders and analytics

**Main objective:** Let members choose when they're reminded, and give the board aggregate insight.

**Features included**

- **Advanced reminders:** the member chooses a lead time (none, 2 hours, the morning of, 1 day before).
- **Board analytics dashboard** (aggregate only, minimum cohort size of 10): weekly active members, activities posted, RSVPs, the full-time and part-time split (self-reported, optional), and category popularity.

**Intentionally excluded:** per-person tracking.

**User stories:** `NOTIF-13`, `ANLY-01`.

**Acceptance criteria**

- Reminders follow each member's chosen lead time.
- Analytics totals for groups smaller than 10 are suppressed.

**Dependencies:** Phase 2 data.

**Risks:** notification overload (R-NOTIF-1).

---

### Phase 6: Scaling, optimization, and long-term improvements

**Main objective:** Keep FABA fast, cheap, accessible, and maintainable as usage grows and volunteers change.

**Candidate features (prioritize with data)**

- **Real-time notification badge** using Supabase Realtime, instead of 60-second polling.
- **Web Push** as a channel. The delivery pipeline already supports it, and installed PWAs on iOS 16.4+ and Android support it.
- **Image uploads** for activity covers and group banners, using Cloudflare Images or R2, with moderation.
- **Comments** on activities (flat, moderated), if Phase 3 feedback supports them.
- **A clearer look** from the 2026 mockups (`mockups/discover.webp`, `mockups/new_activity_and_alerts.webp`): FABA blue and icons throughout, cards that show the whole time and place, filters that fit the screen, an easier activity page and form, and alerts as cards. Then a bolder cut-paper look (`mockups/discover_collage.webp`, UI-14): heavy condensed capitals, paper on FABA blue, and stickers. UI-16 then made the paper square, with shadows, on a photo of torn paper, which later came off for a soft light-blue gradient. UI-17 gave activity cards bigger text, fewer pieces and a blue date column.
- **Playoff brackets** for leagues.
- **Data retention automation**, and a data export ("download my data").
- **Performance:** query review with `pg_stat_statements`, edge caching of non-personalized fragments, Smart Placement tuning.
- **Third-party accessibility audit.**
- **Handover kit:** architecture walkthrough recording, runbooks, an on-call rota for volunteer maintainers.

**Intentionally excluded:** native apps, payments, chat. These stay out unless the board explicitly re-scopes FABA.

**User stories (candidates):** `NOTIF-19` to `NOTIF-21`, `ACT-12`, `MEDIA-01` to `MEDIA-05`, `UI-02` to `UI-37`, `GRP-06`, `LEAG-09`, `PRIV-01`, `PRIV-02`, `PERF-01`, `A11Y-01`, `OPS-02` to `OPS-05`, `INFO-02`.

**Definition of done:** this is an ongoing phase. Review it each semester against the metrics and costs.

**Suggested success metrics:**

- 75th-percentile Largest Contentful Paint under 2.0 seconds sustained.
- Error rate below 0.5%.
- Hosting cost per active member stays flat or falls.
- Mean time to restore under 1 hour.

---

## 6. User stories

### 6.1 Conventions

- **Priority** uses MoSCoW, measured against the phase it is listed in:
  - **Must:** the phase cannot ship without it.
  - **Should:** important, but the phase can ship without it if time runs out. It then moves to the next phase.
  - **Could:** include it only if it is cheap.
  - **Won't Have Yet:** explicitly out of scope for now.
- **Size** estimates the work for one developer, including the database, the page, and the tests. It uses the scale from Section 14: **S** is at most half a day, **M** is 1 to 2 days, and **L** is 3 to 5 days. Stories are sized at their phase's kickoff, starting with Phase 1.
- Phase 0 stories are for the people building and running FABA (the FABA board, technical owners, and developers). They set up the project rather than add member features.
- Phase 1 and 2 stories are written at implementation detail. Phase 3 and later stories are intentionally lighter, and should be refined during that phase's kickoff using what the team has learned.
- Phase 6 stories are candidates. Prioritize them each semester using metrics and costs.
- A dropped story keeps its ID and is marked **Priority:** Dropped, with a **Status** line giving the date and the reason. Its issue is closed as not planned.
- "Member" means an authenticated, eligible, non-suspended faculty member who has accepted the guidelines.

### 6.2 Story index

| Area                   | Phase 0          | Phase 1            | Phase 2                     | Phase 3                            | Phase 4            | Phase 5  | Phase 6                              |
| ---------------------- | ---------------- | ------------------ | --------------------------- | ---------------------------------- | ------------------ | -------- | ------------------------------------ |
| Foundation             | FND-02 to FND-11 |                    |                             |                                    |                    |          |                                      |
| Auth                   |                  | AUTH-01 to AUTH-05 |                             |                                    |                    |          |                                      |
| Profiles               |                  | PROF-01 to PROF-05 |                             |                                    |                    |          |                                      |
| Public pages           |                  | INFO-01            |                             |                                    |                    |          | INFO-02                              |
| Activities             |                  | ACT-01 to ACT-06   | ACT-07 to ACT-09, ACT-11    | ACT-10                             |                    |          | ACT-12                               |
| RSVP                   |                  | RSVP-01 to RSVP-03 | RSVP-04 to RSVP-06, RSVP-08 | RSVP-07, RSVP-09                   |                    |          |                                      |
| Search                 |                  |                    | SRCH-01 to SRCH-03          |                                    |                    |          |                                      |
| Notifications          |                  |                    | NOTIF-01 to NOTIF-08        | NOTIF-09, NOTIF-10                 |                    | NOTIF-13 | NOTIF-19 to NOTIF-21                 |
| Moderation             |                  | MOD-01 to MOD-06   | MOD-07                      | MOD-08                             |                    |          |                                      |
| Groups / recurring     |                  |                    |                             | GRP-01 to GRP-05, REC-01 to REC-04 |                    |          | GRP-06                               |
| History / calendar     |                  | HIST-02            |                             | HIST-01, CAL-01                    |                    |          |                                      |
| Leagues                |                  |                    |                             |                                    | LEAG-01 to LEAG-08 |          | LEAG-09                              |
| Analytics              |                  |                    |                             |                                    |                    | ANLY-01  |                                      |
| App and media          |                  |                    |                             | PWA-01, UI-01                      |                    |          | MEDIA-01 to MEDIA-05, UI-02 to UI-37 |
| Privacy                |                  |                    |                             |                                    |                    |          | PRIV-01, PRIV-02                     |
| Operations and quality |                  | OPS-01             |                             |                                    |                    |          | OPS-02 to OPS-05, PERF-01, A11Y-01   |

### 6.3 Phase 0 stories

#### FND-01 · Hear from faculty before building

- **Role:** FABA board · **Priority:** Dropped · **Phase:** 0
- **Status:** Dropped on 2026-10-29. Zack Alvey is already clear on the need for FABA and acts as the faculty expert for its needs and requirements, so there are no faculty interviews. Pilot-group recruitment moved to FND-11.
- **Story:** As the FABA board, I want to hear from a mix of faculty before the team builds anything, so that the MVP fits how faculty actually find and organize activities.
- **Acceptance criteria**
  1. 6 to 10 faculty are interviewed, including at least 3 part-time and 2 remote, about how they find activities today, what gets in the way, and which devices they use.
  2. Synthesis notes are shared with the team, and the top insights are reflected in the Phase 1 backlog.
- **Dependencies:** board sponsorship.
- **Notes / edge cases:** Iteration 1 task UX-1. The interviews were also meant to inform open questions 5 and 9, which are now settled under FND-02 without them.

#### FND-02 · Settle the open questions

- **Role:** FABA board · **Priority:** Must · **Phase:** 0
- **Story:** As the FABA board, I want every blocking question answered or given an owner, so that development isn't stalled by unknowns.
- **Acceptance criteria**
  1. Each [unresolved question](#unresolved-questions-to-answer-before-development) has an answer, or a decision date and an owner.
  2. Decisions are recorded as ADRs in `docs/adr/`, including rendering mode, data access, environments, and auth.
  3. The board confirms or rejects the Phase 1 scope change (ADR-010).
  4. The Phase 1 backlog is estimated and prioritized.
- **Dependencies:** none.
- **Notes / edge cases:** Iteration 1 tasks PRD-1 and PRD-2. Each question has a recommended default, so work can start before every answer is in.

#### FND-03 · Prove byui.edu accounts can sign in

- **Role:** Technical owner · **Priority:** Must · **Phase:** 0
- **Story:** As a technical owner, I want to prove early that `@byui.edu` Google accounts can sign in through FABA's own Google app, so that we don't build on a sign-in path the university blocks.
- **Acceptance criteria**
  1. FABA's Google OAuth consent screen is set to **External** and requests only the `openid email profile` scopes. BYU-Idaho IT isn't asked to approve or host it (ADR-016).
  2. A real `byui.edu` account completes a test sign-in through it.
  3. The outcome is recorded in ADR-005.
- **Dependencies:** none.
- **Notes / edge cases:**
  - Risk R-AUTH-2. Phase 0 is not done until a real `byui.edu` sign-in succeeds in production (FND-10).
  - If the university's Google Workspace blocks the app, contact BYU-Idaho IT and revisit ADR-005 and ADR-016.

#### FND-04 · Test wireframes with faculty

- **Role:** Product and UX · **Priority:** Should · **Phase:** 0
- **Story:** As the product and UX lead, I want low-fidelity wireframes tested on phones with faculty, so that the core flows meet the tap budget before we build them.
- **Acceptance criteria**
  1. Wireframes cover Landing, Welcome, Not eligible, Discover, Activity detail, Create/Edit, and Me.
  2. 5 faculty test them on phones against the tap budget (Section 7.2).
  3. Issues found are logged, and the wireframes are revised.
- **Dependencies:** none.
- **Notes / edge cases:** Iteration 1 tasks UX-2 and UX-3. Design tokens, component specs, and the copy deck (UX-4 to UX-6) build on the revised wireframes.

#### FND-05 · Approve the guidelines, privacy notice, and disclaimer

- **Role:** FABA board · **Priority:** Must · **Phase:** 0
- **Story:** As the FABA board, I want the community guidelines, privacy notice, and participation disclaimer approved before launch, so that members know the rules, and that FABA is unofficial, from day one.
- **Acceptance criteria**
  1. Drafts exist for community guidelines v1, the privacy notice, and the participation disclaimer.
  2. The board approves each one, and the approved text is merged into `src/content` or the pages.
  3. The privacy notice matches the data inventory and retention table in Section 9.14.
- **Dependencies:** FND-02 (open questions 3, 6, and 10).
- **Notes / edge cases:** Iteration 1 task PRD-3. FABA runs independently of BYU-Idaho (ADR-016): the disclaimer says FABA isn't an official university site, outdoor and sports activities get a participation disclaimer with no waivers (R-SAFE-1), and no institutional policy or risk-management review applies.

#### FND-06 · Run FABA locally in under 30 minutes

- **Role:** Developer · **Priority:** Must · **Phase:** 0
- **Story:** As a new developer, I want to run FABA locally from a clean clone in under 30 minutes, so that volunteers can start contributing quickly.
- **Acceptance criteria**
  1. Following `CONTRIBUTING.md`, `supabase start` and `astro dev` work from a clean clone.
  2. `seed.sql` loads personas (member, organizer, moderator, admin, and suspended) and about 50 activities over the next 6 weeks.
  3. `.dev.vars.example` and `supabase/.env.example` list every variable with placeholder values. Nothing secret is committed.
  4. Every variable is declared in Astro's `env.schema`, so a missing variable fails at startup.
- **Dependencies:** none.
- **Notes / edge cases:**
  - Iteration 1 tasks DB-1, DB-8, AS-1, and DP-6.
  - The repository currently uses Docker Compose Postgres (`compose.yml`) and the `@astrojs/node` adapter, while this design specifies the Supabase CLI and `@astrojs/cloudflare`. Reconcile the two in an ADR.

#### FND-07 · Check every pull request automatically

- **Role:** Developer · **Priority:** Must · **Phase:** 0
- **Story:** As a developer, I want every pull request checked automatically, so that `main` is always deployable.
- **Acceptance criteria**
  1. `ci.yml` runs lint and format, typecheck (`astro check`), unit tests (Vitest), the database job (migrations from zero, `seed.sql`, pgTAP, and the generated-types drift check), build, and end-to-end and accessibility tests (Playwright with axe).
  2. A full run takes under 10 minutes.
  3. `main` is protected with required checks, 1 approving review, and squash-merge only. `CODEOWNERS`, a PR template, Dependabot, and secret scanning are set up.
- **Dependencies:** FND-06.
- **Notes / edge cases:** Iteration 1 tasks DP-1, DP-2, TS-1, TS-2, and TS-4. Section 11.5 lists each job.

#### FND-08 · Deploy from preview to staging to production

- **Role:** Developer · **Priority:** Must · **Phase:** 0
- **Story:** As a developer, I want every change to flow from a pull request preview to staging to production through one pipeline, so that releases are routine and easy to roll back.
- **Acceptance criteria**
  1. Every PR push produces a preview URL, posted as a PR comment.
  2. Merging to `main` pushes migrations to the staging database, then builds and deploys the `faba-staging` Worker and runs smoke tests.
  3. A release tag with a technical owner's approval deploys to production the same way.
  4. Migrations always run before the Worker deploys.
- **Dependencies:** FND-07; FND-09.
- **Notes / edge cases:** Iteration 1 tasks DP-3 to DP-5. Smoke tests check that the landing page loads, the health endpoint returns OK, protected routes redirect to sign-in, and the Google redirect starts.

#### FND-09 · Set up separate, organization-owned environments

- **Role:** Technical owner · **Priority:** Must · **Phase:** 0
- **Story:** As a technical owner, I want staging and production on separate, organization-owned accounts, so that testing never touches real data and no single volunteer holds the keys.
- **Acceptance criteria**
  1. Staging and production each have their own Supabase project. Production is in a US West region. It starts on the free plan, kept awake by a daily ping (OPS-05), and moves to a paid plan with verified backups as ADR-019 sets out.
  2. The `faba-staging` and `faba` Workers serve the app on their own domains.
  3. Google OAuth clients exist for dev and staging. Production shares staging's, since BYU-Idaho's Google Workspace blocked a new one (ADR-020).
  4. Cloudflare, Supabase, Google Cloud, and GitHub accounts belong to a FABA organization with at least 2 owners, and MFA is required.
  5. Staging holds only synthetic data.
- **Dependencies:** a domain decision; a payment method (open question 7).
- **Notes / edge cases:** Iteration 1 tasks AU-1, AU-2, CF-1, and DP-8.

#### FND-10 · Walking skeleton

- **Role:** Member · **Priority:** Must · **Phase:** 0
- **Story:** As a faculty member, I want to sign in to the deployed app with my school account, see sample activities, and sign out, so that the team proves the whole path works before building features.
- **Acceptance criteria**
  1. A real `@byui.edu` account can sign in on staging and production, see seeded data on a placeholder home page, and sign out.
  2. A personal Gmail account is rejected, and no `auth.users` row is created.
  3. The skeleton ships through the full pipeline (FND-08).
- **Dependencies:** FND-03; FND-08; FND-09.
- **Notes / edge cases:** This is the skeleton version of AUTH-01 to AUTH-03. The full stories ship in Phase 1.

#### FND-11 · Recruit the pilot group

- **Role:** FABA board · **Priority:** Should · **Phase:** 0
- **Story:** As the FABA board, I want a pilot group of faculty lined up before launch, so that real users try FABA for 2 weeks before it is announced.
- **Acceptance criteria**
  1. About 25 faculty are recruited: board members plus volunteers, including full-time and part-time faculty in the Rexburg area.
  2. Names and consent to participate are recorded.
  3. The group includes at least one assistive-technology user, if possible.
- **Dependencies:** none.
- **Notes / edge cases:** Moved from FND-01 when the interviews were dropped. Iteration 1 task PRD-4. The pilot runs in production as a quiet soft launch (ADR-013), and Phase 1 acceptance requires 2 weeks of pilot use with no Severity 1 issues open. Remote faculty aren't recruited, because Phase 1 serves in-person Rexburg activities only (ADR-017).

### 6.4 Phase 1 stories

#### Phase 1 build order

Estimated and prioritized at the end of Phase 0 (FND-02). Build in this order: each group can be demonstrated on its own, and each story comes after the stories it depends on. Totals count S as 0.5, M as 1.5, and L as 4 developer-days.

**A. First slice: sign in, post, and browse (about 20.5 days).** This matches the Iteration 1 exit criteria in Section 14.

| #   | Story                                                                                              | Priority | Size |
| --- | -------------------------------------------------------------------------------------------------- | -------- | ---- |
| 1   | Shared data access (not a story): Supabase server client, middleware, RLS helpers, session context | —        | L    |
| 2   | Shared app shell (not a story): layouts, bottom navigation, base styles                            | —        | M    |
| 3   | AUTH-01 · Sign in with Google                                                                      | Must     | M    |
| 4   | AUTH-02 · Reject ineligible accounts                                                               | Must     | M    |
| 5   | PROF-01 · Welcome and community guidelines                                                         | Must     | M    |
| 6   | AUTH-03 · Stay signed in, and sign out                                                             | Must     | S    |
| 7   | AUTH-04 · Return to where I was going                                                              | Must     | S    |
| 8   | ACT-03 · Create an activity                                                                        | Must     | L    |
| 9   | ACT-02 · View activity details                                                                     | Must     | M    |
| 10  | ACT-01 · Browse upcoming activities                                                                | Must     | L    |

**B. Participation (about 12.5 days)**

| #   | Story                                  | Priority | Size |
| --- | -------------------------------------- | -------- | ---- |
| 11  | RSVP-01 · Say "I'm in"                 | Must     | L    |
| 12  | RSVP-02 · Change or withdraw my RSVP   | Must     | S    |
| 13  | RSVP-03 · See who's going              | Must     | M    |
| 14  | ACT-04 · Edit my activity              | Must     | M    |
| 15  | ACT-05 · Cancel or restore my activity | Must     | M    |
| 16  | ACT-06 · Filter by category            | Must     | S    |
| 17  | HIST-02 · My activities                | Must     | M    |
| 18  | PROF-02 · Edit my profile              | Must     | M    |

**C. Safety and privacy (about 12.5 days)**

| #   | Story                                  | Priority | Size |
| --- | -------------------------------------- | -------- | ---- |
| 19  | MOD-05 · Automatic audit log           | Must     | S    |
| 20  | PROF-03 · View a member's profile      | Must     | M    |
| 21  | MOD-01 · Report content                | Must     | M    |
| 22  | MOD-02 · Review the reports queue      | Must     | M    |
| 23  | MOD-03 · Hide or unhide an activity    | Must     | M    |
| 24  | MOD-04 · Suspend or reinstate a member | Must     | M    |
| 25  | MOD-06 · Grant or revoke moderator     | Must     | S    |
| 26  | PROF-05 · Delete my account            | Must     | L    |

**D. Launch readiness (about 3 days)**

| #   | Story                                  | Priority | Size |
| --- | -------------------------------------- | -------- | ---- |
| 27  | INFO-01 · Public pages and disclaimers | Must     | M    |
| 28  | OPS-01 · Launch runbooks               | Must     | M    |

**E. Should, if time allows (about 2 days)**

| #   | Story                                               | Priority | Size |
| --- | --------------------------------------------------- | -------- | ---- |
| 29  | PROF-04 · Control my email visibility               | Should   | S    |
| 30  | AUTH-05 · Handle email changes and lost eligibility | Should   | M    |

**Totals:** about 48.5 developer-days for the Must stories and the shared work, and about 50.5 with the Should stories. For 2 full-time developers, that is about 5 weeks, in line with the roadmap's 5 to 6 weeks for Phase 1.

**Notes:**

- PROF-03 and PROF-05 moved from Should to Must on 2026-10-29. PROF-03 is where members report a profile (MOD-01). PROF-05 is the self-service deletion promised by the answer to open question 10.
- PROF-01 can start with draft guidelines, and INFO-01 needs the approved text (FND-05). AUTH-01 needs the Google OAuth client from FND-03.

#### AUTH-01 · Sign in with Google

- **Role:** Unauthenticated visitor · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As a faculty member, I want to sign in with my BYU-Idaho Google account, so that I don't need another password.
- **Acceptance criteria**
  1. The landing page shows one primary button, **Continue with Google**. No other sign-in methods are offered in staging or production.
  2. The OAuth request uses PKCE, requests only the `openid email profile` scopes, and passes `hd=byui.edu` and `prompt=select_account`.
  3. On success, a first-time user lands on **Welcome**. A returning user lands on Home, or on the page they originally requested.
  4. Session cookies are `HttpOnly`, `Secure`, and `SameSite=Lax`.
  5. If the user cancels or Google returns an error, they land on the landing page with a plain-language message and a retry button.
- **Dependencies:** Google OAuth client per environment; Supabase Google provider enabled; Phase 0 auth spike.
- **Notes / edge cases:**
  - In-app browsers (for example, a link opened inside a messaging app) may block Google sign-in. Detect common in-app user agents and show "Open in your browser" guidance.

#### AUTH-02 · Reject ineligible accounts

- **Role:** Unauthenticated visitor · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As the FABA board, I want only `@byui.edu` Google accounts to get in, so that FABA stays within the BYU-Idaho community.
- **Acceptance criteria**
  1. The before-user-created hook rejects any email whose domain is not exactly `byui.edu` (case-insensitive). No `auth.users` or `profiles` row is created.
  2. The callback independently verifies the domain and `email_verified = true`. On failure it signs the user out and shows **Not eligible**.
  3. The **Not eligible** page explains the requirement, says FABA is unofficial and can't make exceptions, and offers **Try a different account**.
  4. RLS helper `is_active_member()` returns false when the JWT email domain is not `byui.edu`, so even a misissued session reads nothing.
- **Dependencies:** AUTH-01; auth hook configured in each Supabase project.
- **Notes / edge cases:**
  - Lookalike domains (`byui.edu.evil.com`) and subdomains (`x.byui.edu`) are rejected. Matching is on the exact string after `@`.
  - Students and staff also have `@byui.edu` accounts, and they can join. There's no faculty attestation or allow-list (ADR-015, risk R-AUTH-1).

#### AUTH-03 · Stay signed in, and sign out

- **Role:** Member · **Priority:** Must · **Phase:** 1 · **Size:** S
- **Story:** As a member, I want to stay signed in on my phone and be able to sign out, so that FABA is one tap away but still under my control.
- **Acceptance criteria**
  1. Sessions refresh silently in middleware. A member who uses FABA at least every 30 days is not asked to sign in again.
  2. **Sign out** (on the Me screen) is a POST form. It ends the session server-side, clears cookies, and lands on the landing page.
  3. After sign-out, the Back button does not reveal private pages, because responses are `Cache-Control: private, no-store`.
- **Dependencies:** AUTH-01.
- **Notes / edge cases:**
  - "Sign out of all devices" is a Could Have for Phase 2.
  - Configure the Supabase inactivity timeout to 30 days (Assumption).

#### AUTH-04 · Return to where I was going

- **Role:** Unauthenticated visitor · **Priority:** Must · **Phase:** 1 · **Size:** S
- **Story:** As someone tapping a shared FABA link while signed out, I want to land on that page after signing in, so that I don't have to find it again.
- **Acceptance criteria**
  1. The protected route redirects to `/auth/login?next=<path>`.
  2. `next` is accepted only as a same-origin relative path (it starts with `/` and not `//`). Anything else is replaced with `/`, which prevents open redirects.
  3. After first-time Welcome, the user still continues to `next`.
- **Dependencies:** AUTH-01.
- **Notes / edge cases:** `next` survives the OAuth round trip in a short-lived `HttpOnly` cookie, not in the OAuth `state`.

#### AUTH-05 · Handle email changes and lost eligibility

- **Role:** Member · **Priority:** Should · **Phase:** 1 · **Size:** M
- **Story:** As a member whose school email changes, I want to keep my FABA account, so that my activities and RSVPs stay with me.
- **Acceptance criteria**
  1. Accounts are keyed by the Supabase user ID (tied to the Google subject ID), never by email address.
  2. On each sign-in, the stored private email syncs from the verified identity.
  3. If the new email is still `@byui.edu`, nothing else changes.
  4. If the verified email is no longer `@byui.edu`, the user is signed out and sees **Not eligible**. Their profile is marked `ineligible` and hidden from people lists. Their upcoming organized activities stay visible with a "Organizer no longer active" note, and moderators can transfer them.
- **Dependencies:** AUTH-02; a Phase 0 spike confirming how Supabase updates `auth.users.email` when Google's email changes.
- **Notes / edge cases:**
  - A person who gets a brand-new Google account gets a new FABA account. Merging accounts is an admin runbook, not a feature.

#### PROF-01 · Welcome and community guidelines

- **Role:** Member (first sign-in) · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As a new member, I want a quick, friendly setup, so that I can start browsing in seconds.
- **Acceptance criteria**
  1. One screen shows: a prefilled, editable display name (2 to 50 characters); the Google photo, with a **Use initials instead** option; three short guidelines with a link to the full text; and a required checkbox ("I agree to the community guidelines").
  2. Optional fields are **not** on this screen. A small "Add more to your profile later" link goes to the Me screen.
  3. Accepting stores `guidelines_accepted_at` and the guidelines version. Until then, every protected route redirects to Welcome.
  4. If the guidelines version changes materially, members re-accept on their next visit.
- **Dependencies:** AUTH-01; the guidelines text approved by the board.
- **Notes / edge cases:**
  - There's no faculty attestation. Any `byui.edu` account can join, including students who take part as teaching assistants and adjuncts (ADR-015).

#### PROF-02 · Edit my profile

- **Role:** Member · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As a member, I want to add a little about myself, so that colleagues recognize me at activities.
- **Acceptance criteria**
  1. Editable fields:
     - Display name.
     - Avatar choice (Google photo or initials).
     - Department (optional; free text up to 60 characters, with suggestions).
     - Short bio (optional; up to 280 characters).
     - Interests (optional; category chips).
     - "Faculty type" (optional, private, self-reported): **Full-time**, **Part-time**, or **Prefer not to say**. The UI labels it "Only used for anonymous totals. Never shown to others."
  2. Saving with a valid form returns to the profile with a "Saved" toast. Validation errors appear inline per field.
  3. Members cannot change their own role, status, or email through any request (column-level grants plus RLS).
- **Dependencies:** PROF-01.
- **Notes / edge cases:**
  - There's no "based in" field while FABA serves in-person Rexburg activities only (ADR-017).
  - Since UI-11, the form starts with the member's photo: they can upload their own, in place of Google's, remove it, or show initials. Its fields are bold questions with chips, and it ends with **Cancel** and **Save changes**.

#### PROF-03 · View a member's profile

- **Role:** Member · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As a member, I want to tap an organizer's or attendee's name to see who they are, so that I feel comfortable joining.
- **Acceptance criteria**
  1. The profile shows: display name, avatar, department, bio, interests, and upcoming activities they organize.
  2. It also shows their email, only if they opted in.
  3. It never shows faculty type, RSVP history, or last-seen time.
  4. Suspended, deactivated, or ineligible profiles show "This member is no longer active."
- **Dependencies:** PROF-02.
- **Notes / edge cases:** A **Report** link appears in an overflow menu (MOD-01).

#### PROF-04 · Control my email visibility

- **Role:** Member · **Priority:** Should · **Phase:** 1 · **Size:** S
- **Story:** As a member, I want to choose whether other faculty can see my email, so that I control how people contact me.
- **Acceptance criteria**
  1. The setting defaults to **off**.
  2. When on, the email appears on the member's profile as a `mailto:` link, visible to members only.
  3. Moderators and admins can always see emails, for safety follow-up.
- **Dependencies:** PROF-02.
- **Notes / edge cases:** This covers "contact the organizer" without building messaging.

#### PROF-05 · Delete my account

- **Role:** Member · **Priority:** Must · **Phase:** 1 · **Size:** L
- **Story:** As a member, I want to delete my FABA account, so that my information is removed when I no longer want to use it.
- **Acceptance criteria**
  1. **Me → Delete account** explains the consequences and requires the member to type `DELETE`.
  2. On confirmation:
     - Upcoming activities they organize (with no co-organizer) are cancelled, and attendees are notified once notifications exist.
     - Their RSVPs are removed.
     - The profile is anonymized ("Former member").
     - Private data is deleted.
     - The `auth.users` record is deleted through the admin API.
  3. Past activities they organized remain, attributed to "Former member".
  4. Audit records keep the user ID but no personal data.
- **Dependencies:** a server-only admin client (secret key) isolated in one module.
- **Notes / edge cases:** Deletion is final. Signing in again later creates a new, empty account.

#### ACT-01 · Browse upcoming activities

- **Role:** Member · **Priority:** Must · **Phase:** 1 · **Size:** L
- **Story:** As a member, I want to see what's coming up, soonest first, so that I can quickly find something to do.
- **Acceptance criteria**
  1. Home lists published, non-hidden activities whose start time is no more than 3 hours ago (in-progress) or later. They are sorted by start time and grouped under day headers in the viewer's time zone.
  2. Each card shows: category icon and color, title (up to 2 lines), relative date and time, place, going count, up to 3 attendee avatars, and the viewer's RSVP state.
  3. Pages hold 20 activities. A **Show more** link loads the next page, using a cursor of start time and ID. There is no infinite scroll (see 7.4).
  4. A **Your next plan** card appears when the viewer is going to something in the next 7 days. (UI-24 removed it on 2026-11-17.)
  5. Cancelled activities do not appear in the default feed.
- **Dependencies:** ACT-03 (or seed data).
- **Notes / edge cases:**
  - An empty feed shows an encouraging empty state with **Post the first activity**.
  - Times show in the activity's time zone, with a note if that differs from the viewer's.

#### ACT-02 · View activity details

- **Role:** Member · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As a member, I want all the details on one screen, so that I can decide quickly and know where to go.
- **Acceptance criteria**
  1. The page shows: title, category, date and time range, place with an **Open in Maps** link (generated from the place text), description (plain text with links made clickable), cost note, organizer (linked to their profile), going count, and attendee avatars.
  2. A sticky bottom action bar holds the primary RSVP button within thumb reach.
  3. Organizers see **Edit**. Everyone sees **Share** and **Report** in the overflow menu.
  4. Cancelled activities show a prominent banner with the reason. Hidden activities return "not available" to non-organizers.
- **Dependencies:** ACT-03.
- **Notes / edge cases:**
  - The description is stored as plain text and rendered with safe auto-linking only. There is no HTML or Markdown, which avoids cross-site scripting.

#### ACT-03 · Create an activity

- **Role:** Member (becomes Activity organizer) · **Priority:** Must · **Phase:** 1 · **Size:** L
- **Story:** As a member, I want to post an activity in under a minute from my phone, so that colleagues can join me.
- **Acceptance criteria**
  1. Required fields:
     - Title (3 to 80 characters).
     - Start date and time.
     - Place (up to 120 characters). There are no online activities for now (ADR-017).
     - Category.
  2. Optional fields: description (up to 2,000 characters). Under **More options**: end time, cost note (up to 60 characters).
  3. Native date and time inputs, which open the phone's own calendar and time picker. UI-13 removed the quick date picks (Today, Tomorrow, This Saturday) on 2026-11-15.
  4. Validation runs on both client and server. The start must be in the future and no more than 12 months ahead, and the end must be after the start.
  5. On success, the organizer is redirected to the new activity, sees a "Posted!" toast, and is automatically going.
  6. A member can create at most 10 activities per 24 hours. Exceeding it shows a friendly message.
  7. The form works without JavaScript. With JavaScript, unsent input is saved in local browser storage and restored after a failure.
- **Dependencies:** categories seeded; PROF-01.
- **Notes / edge cases:**
  - Time zone is always `America/Denver` and isn't shown on the form. It's still stored with each activity (risk R-TECH-2).
  - Watch for duplicate submits from a double tap: an idempotency key goes in a hidden field.

#### ACT-04 · Edit my activity

- **Role:** Activity organizer · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As an organizer, I want to fix or update details, so that information stays accurate.
- **Acceptance criteria**
  1. Only the organizer (and, from Phase 3, co-organizers) see **Edit**. Server and RLS reject anyone else.
  2. The edit form uses the same validation as create.
  3. Past activities allow editing only the description.
  4. `updated_at` is shown as "Updated 2h ago" on the detail page when the time or place changed.
- **Dependencies:** ACT-03.
- **Notes / edge cases:**
  - Change notifications arrive in Phase 2 (NOTIF-02). Phase 1 shows the "Updated" label only.

#### ACT-05 · Cancel or restore my activity

- **Role:** Activity organizer · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As an organizer, I want to cancel an activity clearly, so that nobody shows up to nothing.
- **Acceptance criteria**
  1. **Cancel activity** requires confirmation and accepts an optional reason (up to 200 characters).
  2. A cancelled activity keeps its URL, shows a banner, disables RSVP, and leaves the default feed. It stays in attendees' **My activities** list, marked cancelled.
  3. **Restore** is allowed until the start time.
  4. There is no hard delete for organizers.
- **Dependencies:** ACT-03.
- **Notes / edge cases:** Notifications for cancellation arrive in Phase 2 (NOTIF-03).

#### ACT-06 · Filter by category

- **Role:** Member · **Priority:** Must · **Phase:** 1 · **Size:** S
- **Story:** As a member, I want one-tap category filters, so that I can see only the kinds of things I enjoy.
- **Acceptance criteria**
  1. Chips under the header filter the feed (for example `?cat=outdoors`). They work as plain links, without JavaScript.
  2. The active chip is visually selected and announced to screen readers (`aria-current`).
  3. Chips scroll horizontally. The first chip is always **All**.
- **Dependencies:** ACT-01.
- **Notes / edge cases:** A chip with zero upcoming activities is still shown, with an empty state that invites the member to post one.

#### RSVP-01 · Say "I'm in"

- **Role:** Member · **Priority:** Must · **Phase:** 1 · **Size:** L
- **Story:** As a member, I want to RSVP with one tap, so that the organizer knows I'm coming.
- **Acceptance criteria**
  1. **I'm in** on cards and the detail page creates or updates the member's RSVP to `going`. The count updates immediately (optimistic), and a 5-second **Undo** toast appears.
  2. Without JavaScript, the button is a form POST that redirects back (POST, then redirect, then GET).
  3. RSVP is rejected for cancelled, hidden, or past activities, with a clear message.
  4. A member has at most one RSVP per activity (primary key on activity and user).
- **Dependencies:** ACT-02.
- **Notes / edge cases:** The `rsvp()` database function is the only write path, so later capacity and waitlist rules plug into one place.

#### RSVP-02 · Change or withdraw my RSVP

- **Role:** Member · **Priority:** Must · **Phase:** 1 · **Size:** S
- **Story:** As a member, I want to change my mind easily, so that counts stay accurate.
- **Acceptance criteria**
  1. Tapping **✓ Going** opens a small sheet. **Can't make it** sets the status to `not_going`.
  2. `not_going` RSVPs are never shown to other members, and are not counted.
  3. The organizer cannot withdraw from their own activity. They are offered **Cancel activity** instead.
- **Dependencies:** RSVP-01.
- **Notes / edge cases:**
  - Withdrawing within 2 hours of the start is allowed. A future Phase 3 could tell organizers about late withdrawals.

#### RSVP-03 · See who's going

- **Role:** Member · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As a member, I want to see who else is going, so that I can join people I know or meet new colleagues.
- **Acceptance criteria**
  1. The going count plus up to 3 avatars appear on cards. On the detail page, tapping them opens the full attendee list (avatar, name, department), with the organizer first. (UI-17 left only the count on cards, and UI-21 lists everyone going on the detail page, with no tap.)
  2. The list contains only active members with `going` status. Suspended or deleted members are excluded.
  3. The list is visible only to members (RLS).
- **Dependencies:** RSVP-01.
- **Notes / edge cases:** For very large activities (more than 50 going), show the first 50 and then a "Show all" link.

#### MOD-01 · Report content

- **Role:** Member · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As a member, I want to report an activity or profile that seems inappropriate, so that moderators can look at it.
- **Acceptance criteria**
  1. **Report** in the overflow menu opens a short form:
     - Reason chips: Inappropriate, Spam / commercial, Unsafe, Other.
     - An optional note (up to 500 characters).
  2. Submitting shows "Thanks, a moderator will review this." The reporter's identity is visible only to moderators.
  3. A member can report the same item only once. They are limited to 10 reports per day.
- **Dependencies:** ACT-02, PROF-03.
- **Notes / edge cases:** Reports never automatically hide content in Phase 1. Auto-hide after N reports can be revisited in Phase 3.

#### MOD-02 · Review the reports queue

- **Role:** Moderator · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As a moderator, I want a simple queue of open reports, so that I can handle them quickly from my phone.
- **Acceptance criteria**
  1. `/mod` lists open reports, oldest first, with target preview, reason, note, reporter, and age.
  2. The available actions are **Dismiss**, **Hide content**, and **Suspend member**. Each requires a reason, which goes to the audit log.
  3. Moderators see an "Open reports: N" indicator on the Me screen.
- **Dependencies:** MOD-01; moderator role assigned.
- **Notes / edge cases:**
  - Moderators agree to check the queue on business days.
  - Phase 2 adds an in-app notification to moderators when a report arrives.

#### MOD-03 · Hide or unhide an activity

- **Role:** Moderator · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As a moderator, I want to hide inappropriate activities, so that members don't see them.
- **Acceptance criteria**
  1. A hidden activity disappears from all lists and search for everyone except its organizer and moderators.
  2. The organizer sees a banner on their activity: "Hidden by a moderator: _reason_. Contact the FABA board if you think this was a mistake."
  3. **Unhide** restores the activity. Both actions are audit-logged.
- **Dependencies:** MOD-02.
- **Notes / edge cases:** Moderators never edit content. They hide it, and the organizer can edit, after which a moderator can unhide.

#### MOD-04 · Suspend or reinstate a member

- **Role:** Moderator · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As a moderator, I want to suspend a member who seriously or repeatedly breaks the guidelines, so that the community stays safe.
- **Acceptance criteria**
  1. Suspension sets the profile status to `suspended`. Within one request, the member is redirected to **Access paused** and RLS denies all reads and writes.
  2. The suspended member's upcoming organized activities are hidden automatically (and logged).
  3. **Reinstate** reverses the status. It does not automatically unhide activities.
- **Dependencies:** MOD-02.
- **Notes / edge cases:** Suspension is enforced in the database through `is_active_member()`, not just in the UI.

#### MOD-05 · Automatic audit log

- **Role:** Admin · **Priority:** Must · **Phase:** 1 · **Size:** S
- **Story:** As an admin, I want every moderation and role change recorded, so that the board can review decisions fairly.
- **Acceptance criteria**
  1. Hide, unhide, suspend, reinstate, dismiss report, role change, account deletion, and admin data fixes each write an `audit_log` row with actor, action, target, reason, and timestamp.
  2. Audit rows cannot be updated or deleted by any application role.
  3. In Phase 1, admins read the log through the Supabase dashboard. A viewer UI arrives in Phase 3.
- **Dependencies:** none.
- **Notes / edge cases:** Audit logging happens inside the same database functions that perform the action, so it cannot be skipped.

#### MOD-06 · Grant or revoke moderator

- **Role:** Admin · **Priority:** Must · **Phase:** 1 · **Size:** S
- **Story:** As an admin, I want to appoint moderators, so that the workload is shared.
- **Acceptance criteria**
  1. Phase 1 uses a documented SQL runbook that calls `set_member_role(user_id, role, reason)`, which is audit-logged.
  2. The role takes effect on the moderator's next request. Roles are read from the database, not cached in the JWT.
- **Dependencies:** MOD-05.
- **Notes / edge cases:** A UI arrives in Phase 3 (MOD-08). At least 2 admins should exist at all times.

#### HIST-02 · My activities

- **Role:** Member · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As a member, I want a simple list of what I'm going to and what I organize, so that I can find my plans without scrolling the feed.
- **Acceptance criteria**
  1. **My activities** lists upcoming activities I'm going to and upcoming activities I organize, soonest first.
  2. Cancelled activities stay in the list, marked cancelled (ACT-05).
  3. Each item opens the activity's detail page.
- **Dependencies:** ACT-03; RSVP-01.
- **Notes / edge cases:** Requirement FR-HIST-1. The **Plans** tab replaces this list in Phase 2 (RSVP-08).

#### INFO-01 · Public pages and disclaimers

- **Role:** Unauthenticated visitor · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As a visitor, I want to read what FABA is, its guidelines, and its privacy notice before I sign in, so that I know what I'm joining and that it isn't an official university channel.
- **Acceptance criteria**
  1. Signed-out visitors can open only the landing page, **About**, the **Privacy notice**, the **Community guidelines**, and **Help** (INFO-02). No profile or activity data is visible to them, and every app page sends `noindex`.
  2. About, Privacy, Guidelines, and Help are prerendered. The landing page is rendered on demand and sends signed-in members to Discover.
  3. Every page footer says FABA is informal and not an official BYU-Idaho channel.
  4. The participation disclaimer appears on the guidelines page and on Outdoors and Sports & Fitness activity pages.
  5. The guidelines page gives an out-of-app contact for urgent safety concerns (the board's contact details), and says emergencies go to 911 or campus security.
- **Dependencies:** FND-05.
- **Notes / edge cases:** Requirements FR-PROF-7 and FR-REP-5. Use no university logo or marks (R-POL-1).

#### OPS-01 · Launch runbooks

- **Role:** Admin · **Priority:** Must · **Phase:** 1 · **Size:** M
- **Story:** As an admin, I want written procedures for rare but serious tasks, so that any admin can handle them without the original developers.
- **Acceptance criteria**
  1. `docs/runbooks/` has runbooks to grant a moderator, merge or transfer an account, handle a takedown request, and restore from backup.
  2. Runbook steps that change data go through audited functions (MOD-05), such as `set_member_role()`.
- **Dependencies:** MOD-05; MOD-06.
- **Notes / edge cases:** Part of the Phase 1 definition of done. Iteration 1 task DP-7 covers the rollback, backup restore, key rotation, grant moderator, and Supabase settings runbooks.

### 6.5 Phase 2 stories

#### SRCH-01 · Search activities

- **Role:** Member · **Priority:** Must · **Phase:** 2
- **Story:** As a member, I want to search by keyword, so that I can find "pickleball" or "hike" quickly.
- **Acceptance criteria**
  1. The search field searches title, description, place, and organizer display name, using Postgres full-text search with English stemming and prefix matching on the last word.
  2. Results default to upcoming activities, with an **Include past** toggle.
  3. The query lives in the URL (`?q=`), and search works without JavaScript.
  4. Server time is under 300 ms at 10,000 activities.
- **Dependencies:** Phase 1 activities; the search index (see Section 10).
- **Notes / edge cases:** Typo tolerance (trigram matching) is a Could Have. An empty query shows recent searches (stored in browser storage only).

#### SRCH-02 · Date filters

- **Role:** Member · **Priority:** Must · **Phase:** 2
- **Story:** As a member, I want to filter by Today, This week, or This weekend, so that I can plan around my schedule.
- **Acceptance criteria**
  1. Chips: **Today**, **This week** (through Sunday), **This weekend** (Friday 5 PM to Sunday night).
  2. **More filters** offers a custom date range.
  3. Ranges are computed in the viewer's time zone, and filters combine with category and search.
- **Dependencies:** ACT-06.
- **Notes / edge cases:** "This weekend", viewed on a Sunday, means today.

#### SRCH-03 · More filters

- **Role:** Member · **Priority:** Should · **Phase:** 2
- **Story:** As a member, I want to filter by has spots, free, and family-friendly, so that I see only what fits me.
- **Acceptance criteria**
  1. A **More filters** bottom sheet offers: Has spots left; Free; and curated tags (Family-friendly, Beginner-friendly, Accessible).
  2. The active filter count shows on the button. **Clear all** is always visible.
  3. All filters are reflected in the URL.
- **Dependencies:** RSVP-04 (for "has spots"); curated tags.
- **Notes / edge cases:** Tags are a curated list managed by admins. Free-form tags are Won't Have Yet. An In person / Online filter returns if online activities do (ADR-017).
- **Status:** Has spots left and tags were removed on 2026-11-14 by UI-09, which keeps only Category and Date. Tags are gone from the form and the activity page too, and their tables stay, unused.

#### RSVP-04 · Capacity and "Full"

- **Role:** Activity organizer · **Priority:** Should · **Phase:** 2
- **Story:** As an organizer, I want to cap attendance, so that the activity stays manageable.
- **Acceptance criteria**
  1. An optional capacity (1 to 500) sits under **More options**. Guests count toward capacity.
  2. When going plus guests reaches capacity, the button shows **Full** and the card shows "Full".
  3. Concurrent RSVPs never exceed capacity: the `rsvp()` function locks the activity row.
  4. Lowering capacity below the current count is allowed, but existing RSVPs are kept and new RSVPs are blocked.
- **Dependencies:** RSVP-01.
- **Notes / edge cases:** The waitlist is Phase 3 (RSVP-07).

#### RSVP-05 · "Maybe"

- **Role:** Member · **Priority:** Could · **Phase:** 2
- **Story:** As a member, I want to mark "Maybe", so that I get updates without committing.
- **Acceptance criteria**
  1. The RSVP sheet offers **Maybe**. Maybe responses don't count toward capacity.
  2. The detail page shows "3 maybe" separately from the going count.
  3. Maybe attendees receive change and cancellation notifications.
- **Dependencies:** RSVP-02.
- **Notes / edge cases:** Validate demand with the pilot group. Drop this story if it adds clutter.

#### RSVP-06 · Bring guests

- **Role:** Member · **Priority:** Should · **Phase:** 2
- **Story:** As a member, I want to say I'm bringing my spouse or kids, so that the organizer can plan.
- **Acceptance criteria**
  1. When the organizer has enabled **Guests welcome**, the RSVP sheet shows a 0 to 5 stepper (the maximum is configurable per activity).
  2. Counts display as "12 going (+5 guests)".
  3. Guests count toward capacity.
- **Dependencies:** RSVP-01, RSVP-04.
- **Notes / edge cases:** Guests are a count only. Guest names and data are never collected.

#### RSVP-08 · My plans

- **Role:** Member · **Priority:** Must · **Phase:** 2
- **Story:** As a member, I want one place for everything I'm going to or organizing, so that I can manage my week.
- **Acceptance criteria**
  1. The **Plans** tab has segments: **Going** (upcoming going and maybe), **Organizing**, and **Past**.
  2. Each item shows the same card as Home, with status badges (Cancelled, Changed, Full).
  3. Plans is reachable in one tap from the bottom navigation.
- **Dependencies:** RSVP-01.
- **Notes / edge cases:** This replaces Phase 1's simple "My activities" list.

#### NOTIF-01 · Notification center and unread badge

- **Role:** Member · **Priority:** Must · **Phase:** 2
- **Story:** As a member, I want a single place for updates, with a count of unread ones, so that I never miss a change.
- **Acceptance criteria**
  1. The bell in the navigation shows an unread count. The count is capped at a "9+" display.
  2. The count is rendered on every page load. While the page is visible, it refreshes every 60 seconds (paused when the tab is hidden, and refreshed on `visibilitychange`).
  3. `/notifications` lists the last 90 days, newest first, paginated in groups of 30. Unread items are visually distinct, with text weight plus a dot, not color alone.
  4. Tapping an item marks it read and navigates to its target. **Mark all read** is available.
  5. Notifications older than 90 days are deleted by a scheduled job.
- **Dependencies:** the `notifications` table; the RLS policy so members see only their own rows.
- **Notes / edge cases:** Polling hits one cheap endpoint that uses a partial index on unread rows.

#### NOTIF-02 · Activity changed

- **Role:** Member (attendee) · **Priority:** Must · **Phase:** 2
- **Story:** As an attendee, I want to know when the time, date, or place changes, so that I show up at the right place and time.
- **Acceptance criteria**
  1. When the start, end, place, or private details change, all `going` and `maybe` attendees (except the editor) get an `activity_changed` notification with before and after values.
  2. Edits within 10 minutes collapse into one unread notification per recipient (`dedupe_key`).
  3. Description-only edits do not notify.
  4. Notifications are created in the same database transaction as the edit.
- **Dependencies:** NOTIF-01; ACT-04.
- **Notes / edge cases:** Members who muted the activity (NOTIF-08) get nothing.

#### NOTIF-03 · Activity cancelled or restored

- **Role:** Member (attendee) · **Priority:** Must · **Phase:** 2
- **Story:** As an attendee, I want to know immediately when an activity is cancelled or back on, so that I can adjust my plans.
- **Acceptance criteria**
  1. Cancelling notifies all going and maybe attendees with the reason. Restoring sends an `activity_restored` notification.
  2. Mute does **not** suppress cancellation notices.
- **Dependencies:** NOTIF-01; ACT-05.
- **Notes / edge cases:** None.

#### NOTIF-04 · Organizer update to attendees

- **Role:** Activity organizer · **Priority:** Must · **Phase:** 2
- **Story:** As an organizer, I want to post a short update ("Bring a headlamp!"), so that everyone going gets it without a long group thread.
- **Acceptance criteria**
  1. **Post update** on the activity accepts plain text up to 500 characters. The update appears on the activity page, newest first, and notifies going and maybe attendees.
  2. Organizers are limited to 5 updates per activity per day.
  3. Updates are reportable, and moderators can hide them.
- **Dependencies:** NOTIF-01.
- **Notes / edge cases:** This is one-way only. There are no replies, which keeps it from becoming chat.

#### NOTIF-05 · RSVP confirmation

- **Role:** Member · **Priority:** Should · **Phase:** 2
- **Story:** As a member, I want a record that my RSVP went through, so that I can trust it later.
- **Acceptance criteria**
  1. RSVPing creates an `rsvp_confirmed` notification **already marked read**. It appears in the list but doesn't increase the badge.
  2. Waitlist promotion (Phase 3) creates an _unread_ `rsvp_promoted` notification.
- **Dependencies:** NOTIF-01.
- **Notes / edge cases:** None.

#### NOTIF-06 · New attendees (for organizers)

- **Role:** Activity organizer · **Priority:** Should · **Phase:** 2
- **Story:** As an organizer, I want to know when people join, without getting a ping for every single one.
- **Acceptance criteria**
  1. The first RSVP in each hour creates or updates a single unread `new_attendees` notification ("3 new people are going to Pickleball").
  2. The notification is batched per activity per hour, and the organizer can turn it off per activity.
- **Dependencies:** NOTIF-01.
- **Notes / edge cases:** The batching uses a `dedupe_key` per organizer, activity, and hour, with an upsert that increments a count stored in the payload.

#### NOTIF-07 · In-app reminders

- **Role:** Member (attendee) · **Priority:** Should · **Phase:** 2
- **Story:** As an attendee, I want a reminder before an activity, so that I don't forget.
- **Acceptance criteria**
  1. A `pg_cron` job every 15 minutes creates `reminder` notifications for going attendees. Activities starting before 1 PM get the reminder at 7 AM the same day. Later activities get it 2 hours before. Times are in the activity's time zone. An activity starting at 7 AM or earlier gets it 2 hours before, so it comes before the start. A run sends every reminder that's due for an activity that hasn't started, so a late run still sends them. Someone who said I'm in after their reminder time doesn't get one.
  2. Each attendee gets at most one reminder per activity (`dedupe_key`).
  3. Reminders are not created for cancelled or muted activities.
- **Dependencies:** NOTIF-01; `pg_cron` enabled.
- **Notes / edge cases:** The **Your next plan** card on Home is a second, always-on reminder that needs no job. (UI-24 removed the card on 2026-11-17. Plans still starts with what's next.)

#### NOTIF-08 · Mute an activity

- **Role:** Member · **Priority:** Should · **Phase:** 2
- **Story:** As a member, I want to stop updates from one activity, so that I control the noise.
- **Acceptance criteria**
  1. The overflow menu has **Mute updates**. It suppresses changed, update, new-attendee, and reminder notifications for that activity.
  2. Cancellation notices still arrive.
  3. Unmuting is available from the same menu.
- **Dependencies:** NOTIF-01.
- **Notes / edge cases:** Implemented as a `muted_at` timestamp on the RSVP row (or a small mutes table for organizers).

#### ACT-07 · Post again

- **Role:** Activity organizer · **Priority:** Should · **Phase:** 2
- **Story:** As an organizer of repeat events, I want to copy a past activity, so that I don't retype everything.
- **Acceptance criteria**
  1. **Post again** on my past or cancelled activities opens Create, prefilled with everything except the date and time.
  2. No link to the original is stored, other than an optional `copied_from_id` kept for analytics.
- **Dependencies:** ACT-03.
- **Notes / edge cases:** This covers much of the recurring-activity need before Phase 3.

#### ACT-08 · Add to my calendar

- **Role:** Member · **Priority:** Should · **Phase:** 2
- **Story:** As a member, I want to add an activity to my own calendar, so that it shows up next to my classes.
- **Acceptance criteria**
  1. **Add to calendar** offers an `.ics` download (which works with Apple Calendar, Outlook, and Google) and a "Google Calendar" link.
  2. The `.ics` contains the title, time with time zone, place, the FABA URL, and a stable `UID`.
  3. The `.ics` contains private details only if the requester is going.
  4. The `.ics` endpoint requires sign-in.
- **Dependencies:** ACT-02.
- **Notes / edge cases:** The calendar copy doesn't auto-update. The subscription feed (CAL-01) solves that in Phase 3.

#### ACT-09 · Private details for attendees

- **Role:** Activity organizer · **Priority:** Should · **Phase:** 2
- **Story:** As an organizer hosting at home, I want my address visible only to people who are going, so that my privacy is protected.
- **Acceptance criteria**
  1. **More options → Details for attendees only** is free text up to 500 characters.
  2. It is shown only to the organizer, co-organizers, and members with `going` status. Everyone else sees "Exact location shared with attendees after you RSVP."
  3. The details are stored in a separate table with its own RLS. They are never included in feed queries, search indexes, or notifications to non-attendees.
- **Dependencies:** RSVP-01.
- **Notes / edge cases:** Waitlisted and maybe members do not see private details.

#### MOD-07 · Board activity and announcement

- **Role:** Admin · **Priority:** Should · **Phase:** 2
- **Story:** As a board admin, I want to mark official FABA board events and announce them, so that faculty notice our major gatherings.
- **Acceptance criteria**
  1. Admins can toggle **FABA board activity** on any activity they organize. A badge appears on the card and detail page.
  2. **Announce** sends one `board_announcement` notification to every active member. The notification is limited to once per activity, and the UI warns when more than 2 announcements were sent in the last 30 days.
  3. Both actions are audit-logged.
- **Dependencies:** NOTIF-01.
- **Notes / edge cases:** Fan-out to about 2,600 rows is a single `INSERT … SELECT`, which takes milliseconds.

#### ACT-11 · New since your last visit

- **Role:** Member · **Priority:** Should · **Phase:** 2
- **Story:** As a member, I want Home to mark activities posted since my last visit, so that I notice new things without getting a notification for each one.
- **Acceptance criteria**
  1. Activity cards on Home show a **NEW** marker when the activity was created after the member's previous visit.
  2. The previous visit comes from `profile_private.last_seen_at`.
  3. No notification goes to every member when a new activity is posted.
- **Dependencies:** ACT-01.
- **Notes / edge cases:** This is the main defense against notification overload (R-NOTIF-1). Decide how often `last_seen_at` updates, so that markers don't disappear while a member is still browsing.

### 6.6 Phase 3 stories (lighter, to be refined at phase kickoff)

#### GRP-01 · Create an interest group

- **Role:** Member (becomes Group organizer) · **Priority:** Must · **Phase:** 3
- **Story:** As a member, I want to start a group (for example, "Trail Runners"), so that recurring participants have a home.
- **Acceptance criteria:**
  - Fields: name, description, category, and join policy (open by default, or approval).
  - The creator becomes the owner.
  - A member can create at most 3 groups per month.
- **Status:** The limit was removed on 2026-11-15 by GRP-06. A member can start as many groups as they like.
- **Dependencies:** Phase 2.
- **Notes / edge cases:** A group with no activity for 6 months is auto-archived after a 2-week warning to its owner.

#### GRP-02 · Join or leave a group

- **Role:** Member · **Priority:** Must · **Phase:** 3
- **Story:** As a member, I want to join groups that interest me, so that I hear about their activities.
- **Acceptance criteria:**
  - **Join** is one tap for open groups. Approval groups show **Request to join** and notify the group's organizers.
  - **Leave** is always available.
  - The member count is shown.
- **Dependencies:** GRP-01.
- **Notes / edge cases:** Joining a group implies following it, so members get notifications for its new activities. This covers joining an open group, being approved, starting a group and signing up for a league season. Members can still unfollow with the group's **Following** button. Leaving, being removed or the group being deleted drops the follow, so rejoining follows again.

#### GRP-03 · Group activities and visibility

- **Role:** Group organizer · **Priority:** Must · **Phase:** 3
- **Story:** As a group organizer, I want to post activities under my group, visible to everyone or to members only.
- **Acceptance criteria:**
  - The create form gets a **Group** selector, shown only to organizers of a group.
  - Visibility is **Everyone** (the default) or **Group members only**.
  - RLS enforces visibility everywhere.
- **Dependencies:** GRP-01.
- **Notes / edge cases:** Group-only activities never appear in board announcements or analytics drill-downs.

#### GRP-04 · Group updates

- **Role:** Group organizer · **Priority:** Should · **Phase:** 3
- **Story:** As a group organizer, I want to post a one-way update to my group, so that members stay informed.
- **Acceptance criteria:**
  - Same rules as NOTIF-04: up to 500 characters, at most 3 per day, reportable.
- **Dependencies:** GRP-02.
- **Notes / edge cases:** No replies.

#### GRP-05 · Manage group members and organizers

- **Role:** Group organizer · **Priority:** Should · **Phase:** 3
- **Story:** As a group owner, I want to approve requests, remove members, and add co-organizers.
- **Acceptance criteria:**
  - The owner can promote or demote organizers.
  - Organizers can approve or remove members.
  - The owner can transfer ownership.
- **Dependencies:** GRP-02.
- **Notes / edge cases:** The last owner cannot leave without transferring ownership. A moderator can reassign it. (UI-23 moved this onto the group's page on 2026-11-17: its members are listed there, and approving, roles, removing and handing it on are in a **Manage members** sheet.)

#### REC-01 · Create a recurring activity

- **Role:** Activity organizer · **Priority:** Must · **Phase:** 3
- **Story:** As an organizer, I want to set up a weekly activity once, so that I don't post it every week.
- **Acceptance criteria:**
  - **Repeats** offers Weekly, Every 2 weeks, or Monthly (by date or by nth weekday), ending on a date or rolling.
  - Occurrences are materialized as individual activities, up to 8 weeks ahead, and topped up daily by `pg_cron`.
- **Dependencies:** Phase 2.
- **Notes / edge cases:** Generation is correct across daylight saving changes. The maximum series length is 12 months.

#### REC-02 · Edit one date or the series

- **Role:** Activity organizer · **Priority:** Must · **Phase:** 3
- **Story:** As an organizer, I want to change one week, or every week from now on.
- **Acceptance criteria:**
  - Editing asks **Just this date** or **This and future dates**.
  - Single-date edits detach that occurrence from series updates.
  - Attendees are notified per NOTIF-02.
- **Dependencies:** REC-01.
- **Notes / edge cases:** "This and future" keeps existing RSVPs, and warns if the weekday changed. Moving a weekly or every-2-weeks date moves each later date by as many days. A monthly series stays on its day: its time can change, and a new day is a single-date edit or a new series. A date edited on its own (`series_detached`) is skipped. Attendees get one notification, on the first changed date they're going to.

#### REC-03 · Cancel one date

- **Role:** Activity organizer · **Priority:** Must · **Phase:** 3
- **Story:** As an organizer, I want to skip a holiday week in two taps.
- **Acceptance criteria:**
  - Same behavior as ACT-05, for one occurrence.
  - The series continues.
- **Dependencies:** REC-01.
- **Notes / edge cases:** None.

#### REC-04 · I'm in for all upcoming

- **Role:** Member · **Priority:** Should · **Phase:** 3
- **Story:** As a regular, I want to RSVP to the whole series at once.
- **Acceptance criteria:**
  - Creates going RSVPs for all future occurrences, including newly generated ones (a series subscription).
  - **Leave series** reverses it.
- **Dependencies:** REC-01.
- **Notes / edge cases:** Capacity applies per occurrence. If one occurrence is full, the member is waitlisted for it. Joining makes one confirmation and one new-attendee notification, on the first date joined.

#### RSVP-07 · Waitlist

- **Role:** Member · **Priority:** Should · **Phase:** 3
- **Story:** As a member, I want to join a waitlist for a full activity, and be added automatically if a spot opens.
- **Acceptance criteria:**
  - **Join waitlist** appears when an activity is full.
  - Promotion is first-in, first-out and atomic, and sends an unread `rsvp_promoted` notification.
  - Promotion stops 1 hour before the start.
- **Dependencies:** RSVP-04.
- **Notes / edge cases:** The member's position is shown ("You're #2").

#### ACT-10 · Co-organizers

- **Role:** Activity organizer · **Priority:** Should · **Phase:** 3
- **Story:** As an organizer, I want to add a co-organizer, so that someone else can edit or cancel if I'm unavailable.
- **Acceptance criteria:**
  - The organizer can add up to 3 co-organizers from the attendee list or by name search.
  - Co-organizers have the same permissions as the organizer, except removing the organizer.
- **Dependencies:** Phase 2.
- **Notes / edge cases:** Implemented in the `is_activity_organizer()` helper, so existing policies don't change.

#### NOTIF-09 · Follow categories and groups

- **Role:** Member · **Priority:** Should · **Phase:** 3
- **Story:** As a member, I want to hear about new activities in categories I love.
- **Acceptance criteria:**
  - **Follow** is available on category pages and groups.
  - New matching activities create at most one batched notification per follow per day ("2 new Outdoors activities").
- **Dependencies:** NOTIF-01.
- **Notes / edge cases:** The PROF-02 interests field can suggest follows. Joining a group follows it (GRP-02), so only members see a group's **Follow** button, and it starts as **Following**.

#### NOTIF-10 · Notification preferences

- **Role:** Member · **Priority:** Should · **Phase:** 3
- **Story:** As a member, I want to turn notification types on or off.
- **Acceptance criteria:**
  - **Me → Notifications** lists each type with a toggle.
  - Cancellations cannot be turned off.
  - Stored per type and channel, with only `in_app` values in this phase.
- **Dependencies:** NOTIF-01.
- **Notes / edge cases:** The table shape is final, so a later channel adds rows only.

#### MOD-08 · Moderation and admin tools

- **Role:** Moderator / Admin · **Priority:** Should · **Phase:** 3
- **Story:** As a moderator, I want better tools as FABA grows.
- **Acceptance criteria:**
  - Groups and updates can be reported.
  - Moderators can add notes and use reason templates.
  - Admin UI manages categories, tags, and moderators.
  - An audit log viewer is filterable by actor and target.
  - Moderators get an in-app notification when a report arrives.
- **Dependencies:** MOD-01 to MOD-06.
- **Notes / edge cases:** Consider auto-hiding after 3 distinct reports, pending review.

#### HIST-01 · Activity history

- **Role:** Member · **Priority:** Should · **Phase:** 3
- **Story:** As a member, I want to look back at what I've done and organized.
- **Acceptance criteria:**
  - **Plans → Past** shows activities from the last 24 months with "went" or "organized" labels.
  - Group pages show past activities.
- **Dependencies:** RSVP-08.
- **Notes / edge cases:** History is private to the member. Profiles never show attendance history.

#### CAL-01 · Personal calendar feed

- **Role:** Member · **Priority:** Could · **Phase:** 3
- **Story:** As a member, I want my FABA plans to appear in my calendar automatically.
- **Acceptance criteria:**
  - **Me → Calendar feed** creates a secret, revocable URL (a random 32-byte token, stored hashed) serving an iCal feed of going activities, including changes and cancellations.
- **Dependencies:** ACT-08.
- **Notes / edge cases:** The URL is a credential: show it once, offer **Reset link**, and rate-limit the endpoint.

#### RSVP-09 · Manage my attendee list

- **Role:** Activity organizer · **Priority:** Should · **Phase:** 3
- **Story:** As an organizer, I want to remove an attendee, see guest totals, and export the list, so that I can plan for the people who are actually coming.
- **Acceptance criteria:**
  - Organizers and co-organizers can remove an attendee. Group organizers can do the same for group activities, and moderators for any activity.
  - The attendee list shows the guest total.
  - **Export CSV** downloads attendee names only.
- **Dependencies:** RSVP-03; RSVP-06; ACT-10.
- **Notes / edge cases:** Requirement FR-ACT-12. Decide at kickoff whether a removed attendee is notified, and whether they can RSVP again.

#### PWA-01 · Install FABA on my home screen

- **Role:** Member · **Priority:** Should · **Phase:** 3
- **Story:** As a member, I want to add FABA to my phone's home screen, so that it opens like an app.
- **Acceptance criteria:**
  - A web app manifest and icons make FABA installable on iOS and Android.
  - The service worker is limited to an offline fallback page.
  - The offline state follows Section 7.13.
- **Dependencies:** none.
- **Notes / edge cases:** Native apps stay out of scope (WH-04). An installed PWA is also what makes Web Push possible later (NOTIF-20).

#### UI-01 · Style FABA to match the My events design

- **Role:** Member · **Priority:** Should · **Phase:** 3
- **Story:** As a member, I want FABA to look and feel like the My events design, with the FABA logo as its main mark, so that it feels clear, polished, and easy to scan on my phone and my computer.
- **Acceptance criteria:**
  - The header shows the FABA logo (`mockups/faba_logo.png`, or a web-optimized version of it) at the top left, with the main tabs beside it and the primary action and the member's avatar at the right. The logo's alt text is "FABA".
  - The main pages (Discover, Plans, activity pages, and My events) use the mockup's look: a large heading with a lighter subtitle, underlined active tabs with count badges, primary blue buttons, and soft-bordered cards.
  - Activity cards show a date badge over the image area, the title, a date and time row, a place row, and a status pill. The pill reads "✓ Going" for an RSVP, using FABA's wording.
  - Each category has its color and icon. Color is never the only signal, and each category's name is in its label.
  - Text meets 4.5:1 contrast and UI components meet 3:1, in both light and dark themes. Status is never conveyed by color alone.
  - On a 375 px phone, the layout works with a 16 px side gutter, no horizontal scroll, and the bottom tab bar stays.
  - Copy stays in FABA's voice: "I'm in", "✓ Going", and "Can't make it", not the mockup's "Cancel sign-up" or "Browse events" where they differ. The mockup's "Faculty Together" name isn't used.
  - Every interactive element keeps an accessible name, and the axe checks pass on the restyled pages.
  - Existing behavior, RSVP flows, and E2E tests don't change.
- **Dependencies:** the design tokens and component specs from Phase 0 (UX-4 to UX-6), if they exist. Otherwise, this story defines the tokens it needs.
- **Notes / edge cases:** The mockup's photos and sports illustration are out of scope; cards use category color and icon until MEDIA-01 adds images. The logo is FABA's own and doesn't use a university logo, so the "unofficial" footer disclaimer stays (risk R-POL-1). PWA-01's icons should be regenerated from the same logo so the home-screen icon matches the header.

### 6.7 Phase 4 stories

#### LEAG-01 · Create a league and season

- **Role:** Member (becomes League organizer) · **Priority:** Must · **Phase:** 4
- **Status:** On hold since 2026-11-14 (ADR-018). Built, and switched off in `src/lib/features.ts`.
- **Story:** As a league organizer, I want to set up a season with dates and a format.
- **Acceptance criteria:**
  - A league is a group with `kind = league`.
  - Season fields: name, start and end dates, format (teams or individual ladder), team size range, points for win, tie, and loss (default 3, 1, 0), and registration open or closed.
- **Dependencies:** GRP-01.
- **Notes / edge cases:** A league can have many seasons, but only one active at a time.

#### LEAG-02 · Register for a season

- **Role:** Member · **Priority:** Must · **Phase:** 4
- **Status:** On hold since 2026-11-14 (ADR-018). Built, and switched off in `src/lib/features.ts`.
- **Story:** As a member, I want to sign up as a player or free agent.
- **Acceptance criteria:**
  - **Join season** offers Player or Free agent, with an optional note.
  - Withdrawal is allowed until teams are set. After that, the member must ask the organizer.
- **Dependencies:** LEAG-01.
- **Notes / edge cases:** Registering also joins the league group.

#### LEAG-03 · Teams and rosters

- **Role:** League organizer · **Priority:** Must · **Phase:** 4
- **Status:** On hold since 2026-11-14 (ADR-018). Built, and switched off in `src/lib/features.ts`.
- **Story:** As an organizer, I want to create teams and assign players.
- **Acceptance criteria:**
  - Teams have a name, color, and captain.
  - The organizer assigns or moves players, and the roster is visible to league members.
- **Dependencies:** LEAG-02.
- **Notes / edge cases:** **Auto-balance** (random, or by experience note) is a Could Have.

#### LEAG-04 · Schedule games

- **Role:** League organizer · **Priority:** Should · **Phase:** 4
- **Status:** On hold since 2026-11-14 (ADR-018). Built, and switched off in `src/lib/features.ts`.
- **Story:** As an organizer, I want to generate a round-robin schedule.
- **Acceptance criteria:**
  - **Generate round robin** takes the start date, weekday, time, and place, and creates game activities (with byes for odd team counts).
  - Games can be edited individually.
- **Dependencies:** LEAG-03; REC patterns.
- **Notes / edge cases:** Each game is an activity, so RSVP, reminders, and notifications work for free.

#### LEAG-05 · Scores and standings

- **Role:** Captain / League organizer · **Priority:** Should · **Phase:** 4
- **Status:** On hold since 2026-11-14 (ADR-018). Built, and switched off in `src/lib/features.ts`.
- **Story:** As a captain, I want to report a score, and everyone wants to see standings.
- **Acceptance criteria:**
  - A captain reports the score. The opposing captain or the organizer confirms it.
  - Standings (P, W, T, L, points, and differential) come from confirmed results only.
  - Forfeit is a status.
- **Dependencies:** LEAG-04.
- **Notes / edge cases:** The organizer can override a score, and the override is audit-logged.

#### LEAG-06 · Request a substitute

- **Role:** Captain · **Priority:** Could · **Phase:** 4
- **Status:** On hold since 2026-11-14 (ADR-018). Built, and switched off in `src/lib/features.ts`.
- **Story:** As a captain, I want to ask free agents to sub for a game.
- **Acceptance criteria:**
  - **Need a sub** on a game notifies the season's free agents.
  - The first to accept is added to that game only.
- **Dependencies:** LEAG-04.
- **Notes / edge cases:** Rate-limited per game.

#### LEAG-07 · Game availability

- **Role:** Member (player) · **Priority:** Should · **Phase:** 4
- **Status:** On hold since 2026-11-14 (ADR-018). Built, and switched off in `src/lib/features.ts`.
- **Story:** As a player, I want to say whether I can play each game, so that my captain knows if we have enough players.
- **Acceptance criteria:**
  - On game activities, the RSVP choices become **Can play** and **Can't play**.
  - Games appear in the player's **Plans**.
  - Captains see their roster's availability for each game.
- **Dependencies:** LEAG-03; LEAG-04.
- **Notes / edge cases:** Games are activities, so this reuses the RSVP model instead of adding a new one.

#### LEAG-08 · Individual ladder

- **Role:** League organizer · **Priority:** Should · **Phase:** 4
- **Status:** On hold since 2026-11-14 (ADR-018). Built, and switched off in `src/lib/features.ts`.
- **Story:** As an organizer of a one-on-one sport or game, I want to run a season for individual players instead of teams.
- **Acceptance criteria:**
  - A season with the individual-ladder format registers players, not teams.
  - Each game is between two players.
  - Standings come from confirmed results only, as in LEAG-05.
- **Dependencies:** LEAG-01; LEAG-05.
- **Notes / edge cases:** Ladder rules (for example, who may challenge whom) are decided at phase kickoff, with the pilot league.

### 6.8 Phase 5 stories

#### NOTIF-13 · Reminder lead time

- **Role:** Member · **Priority:** Must · **Phase:** 5
- **Story:** As a member, I want to choose how far ahead I'm reminded, so that reminders arrive when I need them.
- **Acceptance criteria:**
  - Lead-time choice: none, 2 hours, the morning of, or 1 day before.
  - The choice applies to reminders for activities I'm going to.
- **Dependencies:** NOTIF-10.
- **Notes / edge cases:** None.

#### ANLY-01 · Board analytics

- **Role:** Admin / Moderator · **Priority:** Should · **Phase:** 5
- **Story:** As the board, I want aggregate participation trends, so that we can plan and report value.
- **Acceptance criteria:**
  - Weekly active members, new members, activities by category, RSVPs, the self-reported full-time and part-time split, and organizer count.
  - Totals for groups smaller than 10 are suppressed.
  - Computed nightly into a `daily_metrics` table, and never shows individuals.
- **Dependencies:** Phase 2 data.
- **Notes / edge cases:** Cloudflare Web Analytics (cookieless) covers page views. No third-party trackers.

### 6.9 Phase 6 stories (candidates, prioritized with data)

#### NOTIF-19 · Real-time unread badge

- **Role:** Member · **Priority:** Could · **Phase:** 6
- **Story:** As a member, I want the notification badge to update the moment something happens, so that I don't wait for the next refresh.
- **Acceptance criteria:**
  - The unread badge updates through Supabase Realtime instead of 60-second polling.
  - Members still receive only their own notifications.
  - If the real-time connection drops, the badge falls back to polling.
- **Dependencies:** NOTIF-01.
- **Notes / edge cases:** This would be FABA's first browser connection to Supabase, so revisit ADR-003 before starting.

#### NOTIF-20 · Web Push notifications

- **Role:** Member · **Priority:** Could · **Phase:** 6
- **Story:** As a member who installed FABA, I want push notifications on my phone, so that urgent changes reach me without opening the app.
- **Acceptance criteria:**
  - Web Push is a new channel for notifications: each push is a delivery of an existing `notifications` row.
  - It works on installed PWAs on iOS 16.4 and later, and on Android.
  - It is opt-in, and each notification type can be turned on or off for push (NOTIF-10).
- **Dependencies:** PWA-01; NOTIF-10.
- **Notes / edge cases:** None.

#### NOTIF-21 · Remove alerts

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want to remove alerts I'm done with, so that Alerts stays short and the ones that matter are easy to find.
- **Acceptance criteria:**
  - **Each alert has a Remove button:** an × at the card's top right, at least 44 by 44 px, in the muted text color. Its name says which alert, with what happened and then the name, as the card is read, such as "Remove alert: Cancelled, Sunrise hike". Removing one takes it off the list and says "Alert removed."
  - **Earlier has a Clear button** at the right of its heading. It removes every alert that's been read, on every page of the list, and says "Earlier alerts cleared." Its name is "Clear earlier alerts". New alerts stay until they're read or removed one at a time, so a cancellation can't be cleared before it's seen.
  - **Removing an unread alert marks it read too,** so the badge counts only what's on the list.
  - **After removing one, the list comes back where it was:** at the alert that took its place, with All or Unread and the page as they were. Removing several in a row doesn't jump to the top.
  - **A removed alert stays removed,** but one that comes back as new shows again, as new. An example is a second change to the same activity, which updates the alert that was sent (the dedupe window in 8.8).
  - The rest of the card is still one button that opens the alert (UI-20). The × is the one thing added beside its three lines.
  - It works without JavaScript, like the rest of Alerts. High-contrast mode shows the × in the system's text color.
  - **Tests:**
    - pgTAP: a member removes only their own alerts, one or all the read ones; removing marks an alert read; a repeat brings a removed one back; a removed reminder isn't sent again.
    - Playwright: removing one, Clear, the badge, the place in the list, and the axe checks.
- **Dependencies:** NOTIF-01, UI-20.
- **Notes / edge cases:**
  - **Why removed alerts are hidden, not deleted:** the reminder job, and the 10-minute window for changes, look for the alert that was already sent. Deleting it would send the same reminder again. A removed alert gets a `removed_at` time, and the nightly job deletes it with the rest after 90 days (FR-NOT-5).
  - Removing can't be undone. Nothing else goes with it: the activity is still on Plans and Discover, and a push that was already sent still opens it.
  - Size: S.

#### ACT-12 · Comments on activities

- **Role:** Member · **Priority:** Could · **Phase:** 6
- **Story:** As a member, I want to ask a quick question on an activity page, so that I don't have to message the organizer elsewhere.
- **Acceptance criteria:**
  - Comments are flat (no threads) and plain text.
  - Comments are reportable, and moderators can hide them.
- **Dependencies:** MOD-08.
- **Notes / edge cases:** Build only if Phase 3 feedback supports it. Threaded discussion and chat stay out of scope (WH-01).

#### MEDIA-01 · Images for activities and groups

- **Role:** Activity organizer · **Priority:** Could · **Phase:** 6
- **Story:** As an organizer, I want to add a cover image to my activity or a banner to my group, so that it stands out.
- **Acceptance criteria:**
  - Images are stored with Cloudflare Images or R2.
  - Images are reportable, and moderators can hide them.
  - Pages with images stay within the performance budget (PERF-01).
- **Dependencies:** MOD-08.
- **Notes / edge cases:** Revisits WH-07. Update the privacy notice and the Content Security Policy's `img-src` before launch. (Since UI-27, on 2026-11-17, a cover or banner also has a medium copy cut to the page's shape, which phones show, and browsers keep pictures for 5 minutes, then hear "not changed" when theirs is current. Since MEDIA-03, on 2026-11-23, an activity's page shows its whole cover, never cut, with the page's paper beside a tall one, and its medium copy is the whole picture. Since MEDIA-04, on 2026-11-24, each picture keeps its width and height, so a cover's space is its shape before it loads. Since MEDIA-05, on 2026-12-11, a group's page shows its whole banner too, and its medium copy is the whole picture. Group cards keep the 3:1 strip.)

#### MEDIA-02 · A picture when posting

- **Role:** Activity organizer · **Priority:** Should · **Phase:** 6
- **Story:** As an organizer, I want to add a picture while I post my activity, so that it has its cover from the start, without opening it again to add one.
- **Acceptance criteria:**
  - **New activity has an optional picture,** after the description: a file field for a JPEG, PNG or WebP, and **Describe it for people who can't see it**, which is needed only when a picture is chosen. It's shrunk on the device as on the activity's page (MEDIA-01, UI-27).
  - **Posting saves the picture as the activity's cover,** so the activity shows it from the first moment, on its page and its card.
  - **A repeating series shows the picture on every date** (REC-01): the dates it makes when it's posted, and the ones it adds later as it rolls on. All the dates share the one picture. A date that's given its own picture from its page keeps that one.
  - **A picture that won't do,** such as one over 2 MB or a file that isn't a picture, is caught before anything is posted. The form comes back with what was typed and says why, next to the picture. A browser can't keep a chosen file, so it asks for the picture again.
  - **If the picture can't be saved after the activity is posted,** the activity is still posted. Its page says the picture didn't save and offers the picture form to try again.
  - Adding or changing the cover from the activity's page works as before.
  - It works without JavaScript. Then the picture uploads as it is, and one over 2 MB is refused.
  - **Tests:**
    - pgTAP: a series' dates share its cover, a date with its own cover keeps it, dates added later get it, and only the organizer can share it.
    - Playwright: posting with a picture shows it, a series' later date shows it, a missing description and a file that isn't a picture come back with the reason, and the axe checks pass.
- **Dependencies:** MEDIA-01, REC-01, ACT-03.
- **Notes / edge cases:**
  - Found when the board tried FABA: a picture could only be added after posting.
  - The picture belongs to the series' first date, and the other dates point to it. If a moderator hides that date, the other dates show no picture rather than a broken one.
  - Post again (ACT-07) doesn't copy the picture.
  - Size: M.

#### MEDIA-03 · The whole picture on an activity

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want to see an activity's whole picture on its page, so that a photo of a person or a poster isn't cut off.
- **Acceptance criteria:**
  - **An activity's page shows its whole cover, never cut.**
    - A wide picture spans the page's width, as now.
    - A tall picture is as tall as the limit and centered. The space beside it is the page's paper color (`--paper`), in light and dark, so it reads as part of the page.
    - **The limit:** a picture is at most 24rem (384 px) tall, or half the screen's height on a short screen, so a tall photo doesn't fill the screen.
  - **The phone copy is the whole picture** (UI-27): at most 1080 px on its longest side, not the 16:9 middle. A 1200 by 1600 px photo's copy is 810 by 1080 px.
  - **Older covers show whole too.** A cover added before this has a phone copy cut to 16:9. The new copy is kept under a new name, so an older cover's page shows its full picture, whole, and the cut copy is never shown.
  - **Before the picture loads,** its space is 16:9, as now. A taller picture then takes the space it needs, up to the limit. (Since MEDIA-04, a picture with its width and height kept has its own shape's space from the start.)
  - **Nothing else changes:**
    - Cards' small square pictures (UI-03) are still cut to a square.
    - A group's banner is still a 3:1 strip across its page. (Since MEDIA-05, a group's page shows its whole banner too, and only its card keeps the strip.)
    - Adding, reporting and hiding a picture work as before.
  - It works without JavaScript. Then the picture has no phone copy, and the page shows the full picture, whole.
  - **Tests:**
    - Playwright: a tall phone photo shows whole on its page, no taller than the limit, with `--paper` beside it, and a phone gets its 810 by 1080 px copy. A wide picture spans the page with nothing beside it, and a cover with an older cut copy shows its full picture.
    - Unit: the whole copy's size, for a tall, a wide and a small picture.
- **Dependencies:** MEDIA-01, MEDIA-02, UI-27.
- **Notes / edge cases:**
  - Found when the board tried FABA: a portrait cover showed only a band across its middle.
  - **A tall picture can move the page down a little as it loads,** since the page doesn't know its shape until then. Keeping each picture's width and height when it's added would prevent that (MEDIA-04).
  - **Mark these when it's built:**
    - UI-27's acceptance criteria, which say a cover's copy is cut to 16:9
    - MEDIA-01's notes
    - section 7.12
  - Size: S.

#### MEDIA-04 · A picture's space before it loads

- **Role:** Member · **Priority:** Could · **Phase:** 6
- **Story:** As a member, I want an activity's page to keep its picture's space while the picture loads, so that what I'm reading doesn't move down under me.
- **Acceptance criteria:**
  - **A picture's width and height are kept when it's added,** for a cover, a banner and a profile photo: from the page, from New activity (MEDIA-02) and without JavaScript.
    - **The Worker reads them from the file,** as it reads the type (MEDIA-01), not from what the device says, so they can't be faked and need no JavaScript.
    - **A phone photo turned on its side,** with a JPEG's orientation tag, is kept the way it shows, as browsers turn it.
    - A file whose size can't be read is kept as before, with no size.
  - **Before an activity's cover loads,** its space is already its shape, up to the limit (MEDIA-03). A tall picture's space is as tall as the limit, and a wide one's as tall as it will be. Then the page doesn't move as it loads.
  - **A cover added before this has no size,** so its space is 16:9 until it loads, as now.
  - **Nothing else changes:** a banner is a 3:1 strip, and cards' pictures and faces have a fixed shape, so none of them moves as it loads.
  - **Tests:**
    - Unit: the width and height of a JPEG, a PNG and the three kinds of WebP, a JPEG turned on its side (both byte orders), and a file whose size can't be read.
    - pgTAP: setting a cover, a banner and a profile photo keeps the size, and a width without a height is refused.
    - Playwright: a phone photo's cover has its width and height, without JavaScript too, and before it loads, a tall cover's space is its own shape.
- **Dependencies:** MEDIA-01, MEDIA-03.
- **Notes / edge cases:**
  - Found while building MEDIA-03.
  - The page gives the image its width and height, and the browser keeps that shape's space until it loads.
  - **The older covers could be given their sizes** by reading each picture from the bucket once. Leave it unless it's noticed: older pictures are on staging only.
  - Size: S.

#### MEDIA-05 · The whole banner on a group's page

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want to see a group's whole banner on its page, so that a photo of the group or a poster isn't cut to a thin band.
- **Acceptance criteria:**
  - **A group's page shows its whole banner, never cut,** as an activity's page shows its cover (MEDIA-03).
    - A wide picture spans the page's width.
    - A tall picture is as tall as the limit and centered, with the page's paper color (`--paper`) beside it, in light and dark.
    - **The limit:** at most 24rem (384 px) tall, or half the screen's height on a short screen.
    - **Before it loads,** its space is its own shape, when its width and height were kept (MEDIA-04), or 16:9.
  - **Group cards keep the 3:1 strip** across their top, on Groups (`/groups`) and wherever else a group's card shows (UI-10). They show the banner's small copy, cut to the strip, as now.
  - **The phone copy is the whole picture** (UI-27): at most 1080 px on its longest side, not the 3:1 middle. A 1200 by 1600 px photo's copy is 810 by 1080 px.
  - **Older banners show whole too.** A banner added before this has a phone copy cut to 3:1. The new copy is kept under the name a cover's whole copy has, so an older banner's page shows its full picture, whole, and the cut copy is never shown. Removing a banner still deletes the old cut copy.
  - **Nothing else changes:** adding, reporting and hiding a banner work as before.
  - It works without JavaScript. Then the banner has no phone copy, and the page shows the full picture, whole.
  - **Tests:**
    - Playwright: a tall phone photo shows whole on its group's page, no taller than the limit, with `--paper` beside it, and a phone gets its 810 by 1080 px copy. Its card on Groups is still a 3:1 strip. An older banner with a cut copy shows its full picture.
    - Unit: the cut copy's code is gone, and the whole copy's tests cover banners too.
- **Dependencies:** MEDIA-01, MEDIA-03, MEDIA-04, UI-10, UI-27.
- **Notes / edge cases:**
  - Asked for by the hosting lead after MEDIA-03: a tall banner showed only a band across its middle.
  - A banner and a cover then show the same way on their pages, so one component shows both.
  - **Mark these when it's built:**
    - MEDIA-01's notes
    - MEDIA-03's acceptance criteria, which say a banner is still a 3:1 strip on its page
    - UI-27's acceptance criteria, which say a banner's copy is cut to 3:1
    - section 7.12
  - Size: S.

#### LEAG-09 · Playoff brackets

- **Role:** League organizer · **Priority:** Could · **Phase:** 6
- **Status:** On hold since 2026-11-14 (ADR-018). Built, and switched off in `src/lib/features.ts`.
- **Story:** As a league organizer, I want to run a playoff bracket at the end of a season.
- **Acceptance criteria:**
  - Seeds come from the final standings.
  - Each bracket game is an activity, like regular-season games.
- **Dependencies:** LEAG-05.
- **Notes / edge cases:** Brackets were left out of Phase 4 to keep leagues simple (R-LEAG-1).

#### PRIV-01 · Download my data

- **Role:** Member · **Priority:** Could · **Phase:** 6
- **Story:** As a member, I want to download the data FABA holds about me, so that I can see exactly what is stored.
- **Acceptance criteria:**
  - **Me → Download my data** returns my profile, private settings, RSVPs, organized activities, and notifications in a machine-readable file.
  - The export contains only my own data.
- **Dependencies:** PROF-05.
- **Notes / edge cases:** Rate-limit the endpoint.

#### PRIV-02 · Automatic data retention

- **Role:** Admin · **Priority:** Could · **Phase:** 6
- **Story:** As the FABA board, I want data deleted automatically when its retention period ends, so that FABA keeps only what it promised to keep.
- **Acceptance criteria:**
  - Scheduled jobs enforce the retention table in Section 9.14. For example, reports are deleted 2 years after resolution, and audit log rows after 3 years.
  - Each run records how many rows it removed.
- **Dependencies:** FND-05.
- **Notes / edge cases:** Some cleanup already exists from earlier phases, such as the 90-day notification job (NOTIF-01).

#### PERF-01 · Keep FABA fast as it grows

- **Role:** Member · **Priority:** Could · **Phase:** 6
- **Story:** As a member, I want FABA to stay fast on my phone as more people use it.
- **Acceptance criteria:**
  - The 75th-percentile Largest Contentful Paint stays under 2.0 seconds, and the error rate stays below 0.5%.
  - Slow queries are reviewed with `pg_stat_statements`, non-personalized fragments are cached at the edge, and Smart Placement is tuned.
  - Hosting cost per active member stays flat or falls.
- **Dependencies:** none.
- **Notes / edge cases:** These are the Phase 6 success metrics.

#### A11Y-01 · Independent accessibility audit

- **Role:** Member · **Priority:** Could · **Phase:** 6
- **Story:** As a member who uses assistive technology, I want FABA checked by an independent auditor, so that I can rely on it.
- **Acceptance criteria:**
  - A third party audits FABA against WCAG 2.2 AA.
  - Findings are logged as issues and fixed in priority order.
- **Dependencies:** none.
- **Notes / edge cases:** Automated axe checks and manual screen-reader passes run from Phase 1 (Section 7.14).

#### OPS-02 · Handover kit

- **Role:** Technical owner · **Priority:** Should · **Phase:** 6
- **Story:** As a technical owner, I want new volunteer maintainers to be able to take over, so that FABA survives when people move on.
- **Acceptance criteria:**
  - A recorded architecture walkthrough, up-to-date runbooks, and an on-call rota for volunteer maintainers exist.
  - Mean time to restore stays under 1 hour.
- **Dependencies:** OPS-01.
- **Notes / edge cases:** Marked Should, not Could, because losing a sole maintainer is a high-likelihood, high-impact risk (R-OPS-1).

#### UI-02 · FABA blue, icons and a familiar bottom bar

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want FABA to look consistent, in FABA blue with clear icons, so that I can find my way around at a glance.
- **Acceptance criteria:**
  - Every selected state is FABA blue (`--blue`) with white text: the **Activities | Groups** control, chosen chips, and the center **＋ Post** button. Nothing in the app's frame is black. (UI-14 made **＋ Post** a navy square on 2026-11-16, and it became orange on 2026-11-17, to match New activity's warmth.)
  - The bottom bar keeps its five items in the same order: **Discover**, **Plans**, **＋ Post**, **Alerts** and **Me**. Each has a line icon above its label. (Since UI-28, on 2026-11-18, Discover's is the FABA logo in greyscale.) **＋ Post** is a blue circle with "Post" under it. The current tab is blue, with a bolder label and an underline, so it isn't shown by color alone. The Alerts badge stays. (UI-14 put each icon in a square tile, the current one light blue and underlined, and made **＋ Post** a navy square.)
  - One small set of line icons lives in one component (`src/components/Icon.astro`) as inline SVG: search, back, calendar, clock, pin, people, bell, check, arrows, chevron, plus, and one for each category. They're 20 to 24 px, in navy or blue. An icon beside text is hidden from screen readers. An icon-only button, such as Search or Back, has an accessible name. These icons replace the emoji now used for categories and alerts.
  - Pages sit on a soft blue-gray background, and content sits on white cards with a 1 px border, a soft shadow and the shared radius. (UI-14 replaced these with torn paper on FABA blue on 2026-11-16. UI-16 then made the paper square, with shadows, on a photo of torn paper.)
  - The header shows the logo with the FABA wordmark beside it. **Search** is an outlined square icon button beside the page's heading. Detail pages show a back chevron. Each is at least 44 px. (Since UI-19, **Search** is a magnifying glass at the right of the header's strip.)
  - Body text is at least 16 px, and secondary text at least 14 px. Text meets 4.5:1 contrast, and controls and borders meet 3:1.
  - Small fixes seen while comparing the mockups:
    - The footer's "Privacy ·Guidelines" gets its missing space.
    - The avatars beside **Hosted by** and **going** get a gap before their text.
- **Dependencies:** UI-01.
- **Notes / edge cases:**
  - Do this first. UI-03 to UI-07 use its colors, cards and icons.
  - Each category keeps its color, and its name stays in its label (UI-01).
  - Icons are inline SVG, with no icon font or UI framework (ADR-011).
  - Mockups: `mockups/discover.webp` and `mockups/new_activity_and_alerts.webp`.

#### UI-03 · Activity cards that show the time and place

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member scanning Discover on my phone, I want each card to show the whole time and place, so that I can decide without opening it.
- **Acceptance criteria:**
  - A card shows, in order:
    - the date badge
    - a picture: the activity's cover, or its category's icon on the category's color when it has none
    - the title, in up to 2 lines
    - three rows, each with an icon: the day and time, the place, and how many are going
  - **I'm in** or **✓ Going** moves from beside the text to the card's bottom row, at the right, with the avatars and going count at the left. The text gets the card's full width beside the picture.
  - (UI-17 replaced this layout on 2026-11-17: the date and I'm in or ✓ Going are in a blue column at the right, the picture is under the title with the time and place beside it, and the rows have no icons and no faces.)
  - On a 320 px screen (iPhone SE):
    - The title wraps by words, never one word per line.
    - The day and time show in full on one line, worded as section 7.5 says, such as "Tomorrow 6:30 PM". (Since UI-17, a narrow phone may break the line between the day and the time.)
    - A place too long for its line ends with an ellipsis. The full place is on the activity's page.
  - A card still has at most one status badge (Cancelled, Full, Board activity or New), and **Your next plan** keeps its blue edge. (UI-14 put it on light blue paper instead, and UI-24 removed it on 2026-11-17.)
  - The whole card except the button still opens the activity. A chevron at the right shows this, hidden from screen readers. (UI-17 removed the chevron.)
  - Discover, Plans, Search and group pages all use the same card.
  - The E2E tests check, at 320 px and 412 px, that the time row isn't cut off and that nothing scrolls sideways.
- **Dependencies:** UI-02, MEDIA-01.
- **Notes / edge cases:**
  - Today, at 320 px, a card's text shrinks to a narrow column beside the button: "Disc / golf / Mon / 12:30 / PM / BY…", one word per line.
  - The mockup's cards have no RSVP button. FABA keeps one-tap **I'm in** on cards (section 7.5, RSVP-01).
  - A 64 px picture shouldn't download a 1600 px cover. Thumbnails need a small copy, made at upload or by Cloudflare Images, so Discover stays within the performance budget (PERF-01).
  - Update section 7.5.

#### UI-04 · Filters that fit on the screen

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want to see every filter without swiping sideways, so that I know what I can choose.
- **Acceptance criteria:**
  - At 320 px and wider, no chip is cut off at the screen's edge, and the page never scrolls sideways.
  - **All** and the date chips (**Today**, **This week** and **This weekend**) wrap onto a second line when they don't fit, instead of scrolling.
  - Categories move into a **Category** button beside **More filters**:
    - It opens a sheet of category chips.
    - When a category is chosen, the button names it, such as "Category: Outdoors".
    - Choosing one is still a link (`?cat=outdoors`), and it works without JavaScript, as **More filters** does.
  - **More filters** becomes an outlined button that shows how many of its filters are on, such as "More filters (2)". **Clear filters** shows whenever any filter is on.
  - Each chip is at least 44 px tall. A chosen chip is FABA blue with a check, so it isn't shown by color alone.
  - An **Upcoming activities** heading starts the feed, under **Your next plan**. (UI-24 removed **Your next plan** on 2026-11-17 and made this heading for screen readers only.)
  - Search uses the same chips and **Category** button.
- **Dependencies:** UI-02.
- **Notes / edge cases:**
  - Today, All, the dates and nine categories share one row that runs off the screen. On a phone, only the first three or four chips show.
  - A category's feed keeps **Follow** (NOTIF-09).
  - Update section 7.10, which says the row scrolls sideways.

#### UI-05 · Activity details at a glance

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want an activity's page to answer what, when, where and who at a glance, so that I don't have to read all of it.
- **Acceptance criteria:**
  - The category shows as a chip with its icon, above the title. Statuses such as Cancelled, FABA board activity and Group members only keep their places.
  - Under the cover and the title, one details card has a row with an icon for each of these:
    - **When:** the date and time, with **Add to calendar**.
    - **Where:** the place, with **Open in Maps**.
    - **Who's going:** the avatars, and "12 going · 2 maybe ›".
    - **Hosted by:** the host's avatar and name.
  - A row's link sits on its own line under the row's text, so it never wraps onto a line by itself after a long place.
  - (UI-21 changed the card on 2026-11-17: no icons, the time and place bigger, **Add to calendar** and **Open in Maps** as quiet words at the right of their rows, and who's going listed on the page after the details, not a row in the card.)
  - The details, **For attendees**, the safety note, **Updates**, and **Questions and comments** follow as sections with headings.
  - The comment box is full width.
  - The sticky bar keeps **I'm in**, or **Edit** and **Post update** for an organizer, styled as UI-02's buttons.
- **Dependencies:** UI-02.
- **Notes / edge cases:**
  - The order still follows section 7.6: what, when, where, who, then details. Update its sketch.
  - The mockups don't show this page. It uses the same icon rows as UI-03's cards.

#### UI-06 · A clearer New activity form

- **Role:** Activity organizer · **Priority:** Should · **Phase:** 6
- **Story:** As an organizer, I want the New activity form laid out in clear sections, so that I can post an activity quickly and get it right.
- **Acceptance criteria:**
  - The form reads as sections, each under a bold question: **What are you doing?**, **When?**, **Where?**, **Category** and **Details (optional)**, then **More options**. No grey boxes surround the sections. The fieldsets stay for screen readers, without their borders.
  - Every text field is full width, at least 48 px tall, with a border that meets 3:1 contrast.
  - Each field shows an example as placeholder text, such as "e.g., Mountain biking, Disc golf, Hiking" or "e.g., Hidden Valley Park". The labels stay visible.
  - **When?**:
    - The date and the start time sit side by side in one bordered control, with calendar and clock icons. Under 360 px they stack.
    - **Today**, **Tomorrow** and **This Saturday** become outlined chips above it, not solid blue buttons that look like the form's main button. UI-13 removed them on 2026-11-15.
  - **Where?** has a pin icon inside its field.
  - **Category** choices are pill-shaped chips that wrap onto more lines. Each is a radio button underneath, and the chosen one is FABA blue with a check. (The chips became square on 2026-11-17.)
  - **Details** is full width and 3 lines tall to start. Its hint suggests what to add: what to bring, the route, or a weather plan.
  - The form ends with **Cancel** (outlined, back to where the member came from) and **Post activity** (FABA blue), side by side.
  - The bottom bar shows on this page, with **＋ Post** as the current tab. Today it's hidden here.
  - Errors still show beside their fields, and the local draft (section 7.7) still works.
  - **Edit activity** uses the same layout, with **Save changes**.
- **Dependencies:** UI-02.
- **Notes / edge cases:**
  - **What are you doing?** stays the form's main field (from PR 291).
  - The date and time stay native inputs (section 7.7). Only their frame changes.
  - Update section 7.7's sketch.

#### UI-07 · Alerts as readable cards

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want each alert to say plainly what happened, so that I understand it without opening it.
- **Acceptance criteria:**
  - **All | Unread** sits at the top, styled like **Activities | Groups**:
    - **All** keeps the **New** and **Earlier** headings.
    - **Unread** shows only the new alerts. With none, it says "You're all caught up."
    - Both are links, such as `?show=unread`.
  - Each alert is a card with:
    - an icon on a soft blue tile for its type: a calendar for "You're going", a bell for a reminder, arrows for a changed time or place, a speech bubble for an update, and so on
    - the activity's or group's name, in bold
    - a sentence with the specifics, such as "Moved to Fri, Nov 13, 10:30 AM (was 10:30 PM)" or "Reminder: today at 10:30 AM, Hidden Valley Park"
    - the time ago
    - a chevron
    - (UI-20 removed the icon and the chevron on 2026-11-17. A card is now the name, the sentence and the time ago.)
  - The sentence wraps to as many lines as it needs. Nothing is cut off.
  - An unread card has a blue left edge, a dot and a bold name. Screen readers still hear "Unread" first. Unread isn't shown by color alone. (UI-15 put the cards on torn paper on 2026-11-16: an unread one is on light-blue paper with its dot, and the name is in the display face.)
  - The whole card is still one button that marks the alert read and opens it, at least 44 px tall. **Mark all read** stays at the top right.
- **Dependencies:** UI-02.
- **Notes / edge cases:**
  - Today an alert is a plain row: an emoji, the sentence in bold, then the activity's name, with a line between rows.
  - The sentences are the ones `describe()` already writes from what each alert stores, falling back to the type's label, such as "Time or place changed". The mockup's wording is only an example.
  - Update section 7.9.

#### UI-08 · The motto beside the logo

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want to see FABA's motto, "Bringing faculty together!", beside the logo, so that what FABA is for is clear at a glance.
- **Acceptance criteria:**
  - The header shows "Bringing faculty together!" to the right of the FABA mark and wordmark, on every page that has the header, signed in or not.
  - The motto is text, not part of the logo's image, so it's sharp at any size, it's read by screen readers, and the words can change without new artwork.
  - It's smaller and lighter than the wordmark, in the page's font, and meets 4.5:1 contrast on the page's background.
  - The logo's link to Discover keeps "FABA" as its name. The motto sits beside the link, not inside it.
  - On a 320 px phone, the mark, the wordmark and the motto fit in the header without scrolling sideways. The motto may wrap onto a second line beside the wordmark, and the header doesn't grow taller than the mark.
  - The E2E tests check, at 320 px, 412 px and desktop, that the motto is visible beside the logo, that nothing scrolls sideways, and that the axe checks pass.
- **Dependencies:** UI-02.
- **Notes / edge cases:**
  - The mockups show the logo without a motto. This follows UI-02's header: the mark, then FABA, then the motto.
  - Like the logo, the motto doesn't use the university's name, so the "unofficial" footer disclaimer stays (risk R-POL-1).
  - The home-screen icons (PWA-01) stay as they are. The motto is too small to read on an icon.
  - Size: S, one developer, including the tests.

#### UI-09 · Simpler filters

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want just a couple of clear filters, so that finding an activity doesn't start with a wall of buttons.
- **Acceptance criteria:**
  - Discover and Search show two filter buttons side by side, **Category** and **Date**, and no row of pills. **All**, **Today**, **This week** and **This weekend** are no longer on the page.
  - Each button names what's chosen, such as "Category: Outdoors" or "Date: This weekend". With nothing chosen, Discover shows everything coming up, as **All** did.
  - **Date** replaces **More filters**. It opens a short list:
    - **Any time**, the default
    - **Today**, **This week** and **This weekend**, the quick dates that were pills
    - **Pick dates**, with **From** and **To**
  - **Category** works as it does now (UI-04).
  - Both open the same way: a panel that drops down under the buttons, works without JavaScript, and closes with Escape or a tap elsewhere.
  - **Clear filters** shows beside them whenever a filter is on.
  - **Has spots left** and the tag filters are gone. A full activity still says Full on its card.
  - **Tags are removed everywhere:**
    - the **Tags** choice in the New and Edit activity forms' More options
    - the line of tags on an activity's page
    - the tags in More filters

    The `tags` and `activity_tags` tables stay, unused, so tags could come back.

  - **Links from before keep working:** `?when=`, `?from=` and `?to=` still filter. `?spots=` and `?tag=` are ignored, so those links show everything.
  - The E2E tests check, at 320 px, 412 px and desktop, that only the two buttons show, that each names its choice, and that nothing scrolls sideways.
- **Dependencies:** UI-04.
- **Notes / edge cases:**
  - This replaces UI-04's date pills and SRCH-03's Has spots left and tags. Mark SRCH-03, and sections 7.4 and 7.10, to match.
  - Following a category (NOTIF-09) stays, and so does **Post** starting in the chosen category.
  - The quick dates aren't lost. They move from pills on the page into the Date list.
  - Size: M, one developer, including the tests.

#### UI-10 · Group cards

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want each group in Discover → Groups to be a card with its picture and the basics, so that I can tell at a glance which groups to look at.
- **Acceptance criteria:**
  - Each group is a white card, like an activity card (UI-03), and the whole card opens the group.
  - A card shows, in order:
    - a picture across the top of the card at 3:1, the shape of a group's banner: its banner, or a strip in its category's tint with the category's icon when it has none. The picture's label is the category's name.
    - the group's name, in bold, in up to 2 lines
    - rows, each with an icon: its category, how many members it has ("24 members"), and who can join ("Anyone can join" or "Ask to join")
    - the start of its description, in up to 2 lines
  - A group the member is in says **You're in**, and one they've asked to join says **Requested**, as a badge with words, not color alone. A league says **League**.
  - The banner on a card loads its small copy on a phone and the full picture on a wider screen (`srcset`), and only when it's near the screen. A banner a moderator hid isn't shown, and its card shows the category's strip.
  - The cards stay in the order they're in now, by name, and **Start a group** and **Start a league** stay at the top.
  - On a 320 px phone, the name and rows aren't squeezed into a narrow column, and nothing scrolls sideways.
  - The E2E tests check, at 320 px, 412 px and desktop, that a card has its picture, name, member count and who can join, that a banner comes from its small copy on a phone, that nothing scrolls sideways, and that the axe checks pass.
- **Dependencies:** UI-03, MEDIA-01.
- **Notes / edge cases:**
  - A group's banner is a wide strip on its own page (MEDIA-01), so the card shows it the same shape, across the top, rather than cut to a square like an activity's picture. (Since MEDIA-05, the group's page shows the whole banner, and the card still cuts it to the 3:1 strip.)
  - Most groups have no banner yet, so the category strip is what most cards show at first. It should look finished, not empty.
  - A group's next activity could go on its card later, but it needs a query for each group, so it's left out for now.
  - Update section 7.3's description of Groups.
  - Size: M, one developer, including the tests.

#### UI-11 · A profile photo, a cleaner profile form, and a livelier Me

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want to add my own photo and keep my profile up to date easily on my phone, and I want Me to look like a polished profile page, so that colleagues recognize me and FABA feels professional.
- **Acceptance criteria:**
  - **A profile photo:**
    - Edit profile lets a member choose how they appear: **My photo**, **My Google photo** (when Google gave one) or **Initials**.
    - **My photo** uploads a JPEG, PNG or WebP. It's shrunk on the device, with a small copy, and its location data is left out, as cover pictures are (MEDIA-01, UI-03).
    - No description is asked for. A photo's text alternative is the member's name, as avatars have now.
    - **Remove photo** goes back to the Google photo or initials.
    - The photo shows wherever the member's face does: activity cards, who's going, Hosted by, their profile page, and Me. Only signed-in members can see it, through the same rules as other pictures.
    - It can be reported with the member's profile, and a moderator can hide it. A hidden photo shows the member's initials instead (MOD-08).
  - **A cleaner profile form**, laid out like the New activity form (UI-06):
    - The photo comes first: a large round preview, with **Change photo** and **Remove photo** under it. (On 2026-11-17, UI-26 took away its white card, so the photo is the form's first question.)
    - Then sections under bold questions: **Display name**, **Department** (with the departments others use as suggestions), **Short bio**, **Interests**, **Faculty type** and **Email**.
    - Every text field is full width and at least 48 px tall, with an example in it. There are no grey boxes.
    - **Interests** and **Faculty type** are chips, each a checkbox or radio button underneath. The chosen ones are FABA blue with a check.
    - **Faculty type** says it's private: only the member and moderators see it.
    - **Show my email to members** is a switch with its own line of explanation.
    - The form ends with **Cancel** and **Save changes** side by side, and the bottom bar shows with **Me** as the current item.
    - It still works without JavaScript, and errors show beside their fields.
  - **A livelier Me:**
    - A profile card at the top has the member's photo (or initials) in a large circle, their name, their department, their bio, and their interests as chips.
    - **Edit profile** is an outlined button on the card, and **See my profile** opens the page other members see.
    - Under it, the settings are rows in a card, each with an icon and a chevron: **Notifications**, **Calendar feed**, and **Open reports** for moderators.
    - **Calendar feed** opens its own section or page, so its link and buttons don't crowd Me.
    - (Since UI-31, on 2026-11-19, a card under it explains adding FABA to the home screen, with a sheet of steps for iPhone and one for Android.)
    - **Sign out** sits last among the settings, and **Delete account** stays at the bottom, apart from everything else (PROF-05).
  - On a 320 px phone, Me and Edit profile don't scroll sideways, and every control is at least 44 px.
  - The E2E tests check at 320 px, 412 px and desktop:
    - uploading, choosing and removing a photo
    - that the photo shows on Me, on the member's profile and on a card's faces
    - the form's chips and Save changes
    - the axe checks on both pages
- **Dependencies:** UI-02, UI-06, MEDIA-01, MOD-08.
- **Notes / edge cases:**
  - Today an avatar is the Google photo (`avatar_url`) or initials (`use_initials`). An uploaded photo needs a `profiles` column pointing at its row in `images`, set and cleared through Postgres functions like `set_activity_cover()`. Upload, small copies and serving (`/api/media`) already exist.
  - A photo replaced or removed should leave the bucket, unlike today's covers, so a member's old photos aren't kept.
  - Update the privacy notice: FABA now stores a photo the member uploads, until they remove it or delete their account (PROF-05).
  - Update PROF-02 and PROF-03, and section 7.3's note on Me, to match.
  - Size: L, one developer, including the tests. It could be split into the photo and the two pages.

#### UI-12 · Forms and buttons made for phones

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member on my phone, I want every form to have fields I can tap and read easily, buttons that don't swamp the screen, and actions that look like buttons, so that posting, starting a group or reporting something is as easy as New activity.
- **Acceptance criteria:**
  - **One form style for the whole app**, set in one place, so every form has the look New activity has (UI-06) and a new form gets it without extra work:
    - Text fields, text areas, selects, and date, time and number fields are full width, at least 48 px tall, with 16 px text, so iOS doesn't zoom in. They have a border at 4.5:1 and a clear focus ring.
    - Labels and legends are bold questions above their fields. Hints are in muted text under the label, and errors under the field.
    - Fieldsets have no grey boxes.
    - Short choices, such as categories or a report's reason, are chips that wrap. Long ones are full-width rows. Either way, each is at least 44 px.
    - A text area starts at least 3 lines tall.
  - **Buttons in proportion:**
    - Every button is the same height as a field (48 px), with modest padding and 16 px text, so it no longer outweighs the fields. (UI-22 made every button square, in the display face in capitals at 20 px, on 2026-11-17.)
    - A form's main action is FABA blue. Others, such as **Cancel**, are outlined. Destructive ones, such as **Delete account** or **Remove photo**, are outlined in red.
    - On a phone, **Cancel** and the main action sit side by side, as on New activity, and a lone main action is full width.
  - **Links that look like buttons:**
    - An action link that stands on its own, rather than inside a sentence, looks like an outlined button at least 44 px tall. Examples are **Post an activity**, **Post update**, **Edit**, **Show more**, **Clear filters**, **Post one**, **Browse activities**, **See my profile**, **Show all**, a group's member count, and Report links.
    - It stays a link to screen readers, because it still goes somewhere. Only its look changes.
    - Links inside sentences, such as in a description or "Hosted by Dana Smith", stay underlined text, as do the footer's links. Back links keep their chevron (UI-02).
  - **Every form gets the style:**
    - Start a group
    - Post an update, to an activity or a group
    - the Report forms (activity, member, update, comment, group and picture)
    - Delete account
    - Hand on this group, and approving, declining and removing members
    - Search
    - Welcome
    - Me → Notifications
    - the comment box
    - the RSVP sheet's guests
    - the Cancel activity sheet
    - the moderation and admin forms
  - On a 320 px phone, no form scrolls sideways, and every control is at least 44 px.
  - **An E2E test visits every form page** at 320 px, 412 px and desktop. It checks that:
    - text fields are at least 44 px tall, at least 16 px, and as wide as their form
    - standalone action links are at least 44 px tall and drawn as buttons
    - nothing scrolls sideways
    - the axe checks pass
- **Dependencies:** UI-02, UI-06.
- **Notes / edge cases:**
  - Today each page styles its own form, so some fields are the browser's default size: about 24 px tall and narrower than the screen, as on Start a group and Report. Meanwhile the global button style makes every button large and blue.
  - Shared classes in the layout (a `.button` for links, with outlined and red variants) and a shared field style replace each page's own. UI-06's New activity and UI-11's profile form move onto them.
  - Start a league is on hold (ADR-018), and gets the style if leagues come back.
  - Size: L, one developer, including the tests.

#### UI-13 · No date shortcuts on the activity form

- **Role:** Activity organizer · **Priority:** Should · **Phase:** 6
- **Story:** As an organizer, I want **When?** to be just a date and a time, so that I set them in one place and don't wonder what a shortcut did.
- **Acceptance criteria:**
  - New activity and Edit activity no longer have **Today**, **Tomorrow** and **This Saturday**. **When?** is the date and the start time in one box, with their calendar and clock icons, as UI-06 laid them out.
  - The date and time are the browser's own fields (`<input type="date">` and `<input type="time">`). On a phone, tapping the date opens its calendar, and tapping the time opens its time picker.
  - **The rest of When? stays:**
    - New activity still starts with a suggested date and time (section 7.7), and Post again (ACT-07) still asks for a new date and time.
    - The date can be from today to 12 months ahead. A start that has passed, or an end before the start, is still caught before posting and again on the server.
    - Repeats still names the date's day and weekday (REC-01), and the local draft still keeps the date.
  - Nothing else in the form moves, and no gap is left where the shortcuts were.
  - Discover's Date filter (UI-09) is a different control and keeps its choices.
  - The E2E tests pick a date by filling the date field. A check confirms that New activity and Edit activity have no Today, Tomorrow or This Saturday buttons, and the axe checks pass.
- **Dependencies:** ACT-03, UI-06.
- **Notes / edge cases:**
  - Today **When?** has two ways to pick a date: the shortcut chips, and the date field under them. A shortcut sets only the date, not the time, and nothing shows that it was tapped. The chips also look like the category chips further down, which do stay chosen. The phone's calendar is one tap away anyway.
  - The shortcuts' code goes:
    - their markup and style in `ActivityFields.astro`
    - their click handler in `activity-form.ts`
    - `quickDates()` in `lib/time.ts`, with its unit test
  - Mark ACT-03's criterion 3 and UI-06's line about the chips as replaced. Take the chips out of section 7.7's sketch and its **Clear sections** bullet.
  - Size: S, one developer, including the tests.

#### UI-14 · A bold cut-paper look

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want FABA to look bold and playful, like a poster on the faculty lounge board, so that it feels like a social space worth opening and not another campus system.
- **Acceptance criteria:**
  - **Display type:**
    - Page headings, section headings, card titles, the **Activities | Groups** tabs, filter labels, badges and the bottom bar's labels use one heavy, condensed display face, in capitals.
    - The capitals come from CSS (`text-transform: uppercase`), so the HTML, screen readers and the tests keep the words as written. (On 2026-11-19, UI-30 changed headings and card titles to `capitalize`, each word starting with a capital. Tabs, filter labels, badges and the bottom bar stay in capitals.)
    - Everything else stays in the system font and in sentence case, at least 16 px. That includes descriptions, comments, details, form fields, hints and messages, so long text is never in capitals.
    - Page headings are big. **Discover** spans most of a 412 px screen and still fits on one line at 320 px. (UI-18 removed the banners from Discover, Plans, Alerts and Me on 2026-11-17. Their headings are for screen readers only.)
    - The face is one self-hosted, Latin-only `woff2` file under the SIL Open Font License (such as Anton or Bebas Neue), 30 KB at most. It's preloaded, with `font-display: swap` and fallback metrics, so the page doesn't jump when it arrives.
  - **Paper and torn edges:** (UI-16 replaced the torn edges and the texture on 2026-11-16. The paper now has square corners and shadows, on a photo of torn paper.)
    - The page's background is FABA blue with a faint paper texture. Content sits on paper panels, off-white or light blue, with torn edges. These replace UI-02's white cards with soft shadows.
    - Torn edges are made in CSS (`clip-path`, or an SVG mask), and the texture is one small tiled image or an inline SVG filter. Together they're 15 KB at most, and they have no text in them.
    - Text always sits on solid paper or solid blue, never on the texture or across a torn edge. Navy on paper and white on blue meet 4.5:1, and controls and borders meet 3:1.
    - A few things tilt, by 2 degrees at most: the page heading's strip, the **Activities | Groups** tabs and badges. Fields, the cards in a list and the bottom bar stay straight, so lists read cleanly and taps land where they look.
  - **Discover, as in the mockup.** The order and content stay as they are today (UI-03, UI-04, UI-09).
    - The header is the logo, the FABA wordmark and the motto (UI-08), on a torn white strip.
    - **Discover** is in big capitals, with **Search** a square button beside it. (Since UI-18, only **Search** shows, at the right. UI-19 moved it into the header, so the tabs are first.)
    - **Activities | Groups** are two torn-paper tabs. The current one is FABA blue with white text, and the other is light blue with navy text.
    - **Your next plan** and **Upcoming activities** are big section headings. (On 2026-11-17, UI-24 removed the first and made the second for screen readers only.)
    - **Cards:**
      - the date block (month over day) in FABA blue at the left edge
      - the cover's small copy
      - the title in display capitals
      - then the time, the place and who's going, with a chevron
    - **You're hosting** is a blue sticker with a few burst lines, tilted slightly. (UI-17 replaced the sticker with white words in the card's blue column on 2026-11-17.)
    - The **Category** and **Date** filters are bordered boxes with a chevron, with their labels in display capitals.
  - **The bottom bar:**
    - Each item is an icon in a rounded square tile, with its label in display capitals under it. (The tile became square on 2026-11-17, and Discover's icon became the FABA logo in greyscale on 2026-11-18, UI-28.)
    - The current item's tile is filled light blue. It's still marked by more than color, with `aria-current` and a bolder label.
    - **＋ Post** is a navy square with a white plus, raised a little above the bar. This replaces UI-02's blue circle. (It became orange on 2026-11-17, to match New activity's warmth, UI-25.)
  - **Every page follows**, through the layout, the shared tokens and the shared components, not page by page. That covers Plans, Groups and a group's page, an activity's page, Alerts, Me, every form (UI-12), Search, Welcome, and the moderation and admin pages. Their structure and wording don't change.
  - **Accessibility:**
    - In high-contrast mode (`forced-colors: active`), the texture and torn edges drop away and plain borders show.
    - Focus rings stay visible on paper and on blue.
    - Every control is still at least 44 px, and nothing scrolls sideways at 320 px.
    - The axe checks pass at 320 px, 412 px and desktop.
  - **Performance:** Discover, an activity's page and New activity stay within section 12.10's budgets on throttled 4G:
    - CSS at most 25 KB gzipped
    - Largest Contentful Paint under 2 seconds
    - Cumulative Layout Shift under 0.1
  - **Tests:**
    - The existing E2E tests pass unchanged, since they find things by role and name, which don't change.
    - A new E2E test checks that **Discover**'s heading is in the display face, in capitals by CSS only, and that its text in the page is still "Discover".
    - The PR shows Discover at 412 px beside the mockup.
- **Dependencies:** UI-02, UI-03, UI-08, UI-09, UI-10, UI-12.
- **Notes / edge cases:**
  - Mockup: `mockups/discover_collage.webp`. It's a small screenshot (313 × 607 px), so build from its look, not its pixels.
  - **This changes earlier decisions.** Mark them when it's built:
    - **Section 7.17** says "a system font stack, with no web-font download". The display face is the one exception, for short display text only.
    - **UI-02** says white cards with a soft shadow on a blue-gray page, a blue circle for **＋ Post**, and "nothing in the app's frame is black". The paper panels and the navy Post square replace those.
  - **Limits on the capitals and condensed face:**
    - Capitals are harder to read in long runs, which is why only short labels use them.
    - A condensed face is hard to read when it's small. Labels in it are no smaller than the text they replace.
  - **Dark mode:** section 7.17 says themes follow the phone's setting. This look shipped light only, and UI-33 gave it a dark version on 2026-11-19.
  - **The security policy** (`default-src 'self'`) allows a self-hosted font and texture. Nothing comes from a font service.
  - **It can ship in two PRs:**
    - first, the tokens, the font, the paper, the bottom bar and Discover
    - then the other pages
  - Size: L, one developer, including the tests.

#### UI-15 · Alert cards on torn paper

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want my alerts to look like the rest of FABA, so that Alerts feels like part of the same app and new alerts still stand out.
- **Acceptance criteria:**
  - **Each alert is a piece of torn white paper,** like an activity's card (UI-14). That replaces UI-07's white card with a border, rounded corners and a shadow. (UI-16 made the paper square, with a shadow, on 2026-11-16.)
  - **The name is in the display face, in capitals,** like an activity's title, with the capitals coming from CSS. The sentence that says what happened and the time ago stay in the system font. The name is still drawn above the sentence, and screen readers still hear the sentence first.
  - **The type's icon sits in a square tile outlined in navy,** like the bottom bar's (UI-14). (UI-20 removed the tile.)
  - **Unread alerts:**
    - An unread alert is on light-blue paper (`--sky`), and a read one on white.
    - It keeps its dot before the name, so unread isn't shown by color alone.
    - Screen readers still hear "Unread" first.
    - The light-blue paper and the dot replace UI-07's blue left edge. A torn edge replaces the borders, so there's no left border left to color.
  - **What stays:**
    - Each card is still one button that marks the alert read and opens it, at least 44 px tall, with a visible focus ring.
    - The sentence wraps as far as it needs, and nothing is cut off.
    - **All | Unread**, the **New** and **Earlier** headings, **Mark all read**, **Show more** and the empty state stay as they are.
    - The cards stay straight, not tilted, as in every list (UI-14).
  - **On hover,** the chevron turns FABA blue and the name is underlined, since there's no border left to color. (Since UI-20 there's no chevron, so only the name is underlined.)
  - **In high contrast,** the paper gives way to a plain border, as everywhere else, and the unread dot still shows.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass.
  - **Tests:**
    - The alerts E2E test checks that an unread card is on light-blue paper with its dot, and a read one on white paper with none, where it checked the blue left edge.
    - The high-contrast test (UI-14) covers an alert card too.
- **Dependencies:** UI-07, UI-14.
- **Notes / edge cases:**
  - **Use UI-14's tokens:** `background: var(--fill-white)` with `border-image: var(--torn-white) 16 / 14px round`, and `--fill-sky` and `--torn-sky` for unread.
  - **Watch two things from UI-14:**
    - The cards must stay tall enough for the torn edges' tiles, which an alert card is.
    - The dot is a background color, which high contrast replaces. It needs `forced-color-adjust: none`, or a shape such as a border, to keep showing.
  - **Mark these when it's built:**
    - UI-07's "a blue left edge, a dot and a bold name"
    - section 7.9's **Cards** and **Unread treatment** bullets
  - Size: S, one developer, including the tests.

#### UI-16 · Square paper on a torn-paper photo

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want FABA's pieces of paper to have clean edges on a torn-paper background, so that pages look tidy and keep the cut-paper feel.
- **Acceptance criteria:**
  - **The page's background is a photo of torn blue paper,** fixed behind the page and covering the screen at any size. It replaces UI-14's FABA blue with faint noise, and FABA blue shows until it loads. (After it was built, on 2026-11-16, the photo was faded and the sheet removed. See the notes.)
  - **Each piece of torn paper becomes a rectangle with 90-degree corners and a shadow,** in the same color as before:
    - the paper sheet each page's content is on, the strip with the logo, and the footer
    - each main page's heading strip, which stays tilted
    - the tabs, such as **Activities | Groups** and **All | Unread**
    - activity, group and alert cards, the cards on **Me** and **Edit profile**, the **You're hosting** sticker, which stays tilted, and the light-blue **Your next plan** panel (which UI-24 removed on 2026-11-17)
    - the bottom bar, whose torn top edge becomes a shadow
  - **Pieces on the photo have a deeper shadow** than pieces on the sheet, so the sheet reads as lifted off the photo and the cards as resting on the sheet.
  - **Text stays off the photo.** It's on the sheet or a piece of paper, so every contrast ratio is the same as today. (Replaced on 2026-11-16: text now sits on the faded photo, at 4.5:1 or more everywhere.)
  - **Buttons, fields and icon tiles keep their rounded corners.** (UI-22 made buttons square on 2026-11-17. Fields, choices, the bottom bar's tiles, its Alerts count and the offline notice became square later that day, and then everything else but faces, such as badges, pictures, the bottom sheet, the toast and the switch.)
  - **In high contrast,** the photo and the shadows are gone, and each piece has a plain border, as today.
  - **Performance:**
    - The photo is a WebP under 150 KB.
    - It loads after the page's CSS and fonts, and isn't the Largest Contentful Paint.
    - CLS stays under 0.1, LCP under 2 seconds, and the CSS gets smaller.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass.
  - **Tests:**
    - The look, card and alert tests read each piece's color from its background, where they read its torn edge. They also check its square corners and its shadow.
    - The high-contrast test checks that the photo and the shadows are gone.
- **Dependencies:** UI-14, UI-15.
- **Notes / edge cases:**
  - **Why:** the torn edges were SVG border images, which caused three problems:
    - Chrome drew hairline seams where it joined their slices.
    - A short piece lost its edges unless it was padded.
    - With the noise texture, they added about 5.5 KB of CSS, 1 KB compressed.
  - **The photo:**
    - It's `mockups/Monochrome blue torn-paper background.png`, 887 × 1774. It was served faded, as `public/backgrounds/torn-paper-faded.webp` (12 KB), until it came off.
    - On a wide screen it's scaled up about 2 times, which softens it. A larger original would be sharper there.
  - **It's fixed by a fixed-position layer behind the page,** not `background-attachment: fixed`. iOS Safari ignores `background-attachment: fixed` and stretches the photo down the whole page.
  - **On a phone, the photo shows mostly at the edges,** around the logo strip and below the footer, since the sheet is nearly as wide as the screen. (No longer, since the sheet came off.)
  - **The sheet came off after it was built** (2026-11-16), so more of the photo shows and cards and fields get the whole width:
    - **Text on the bright photo was unreadable.** The photo is pale paper over bright blue, so no single text color reads on both. Without the sheet, axe failed on nearly every page.
    - **So the photo is faded to 16%,** blended with white in the file itself. The other choices were a piece of paper behind each block of text, a see-through sheet, or putting the sheet back.
    - **The color under the photo, `#d3d6e0`, is a shade darker than its darkest patch.** It shows until the photo loads, and axe, which can't see the photo, checks text against it. On it, ink is 12.3:1, links 5.1:1, muted text 5.2:1 and errors 4.5:1. The look test checks that the photo has no darker patch.
    - **Links are the darker FABA blue,** `--blue-dark`, since FABA blue on the photo is 4.2:1.
    - In high contrast, there's no sheet to outline.
  - **Then the photo came off** (2026-11-17), leaving a plain light gray-blue page, `#d3d6e0`, the color that was under it:
    - Every contrast ratio above still holds, since they were measured against that color.
    - `public/backgrounds/torn-paper-faded.webp` is gone. The original is still in `mockups/`.
    - The look test checks the page's color and that nothing is behind it.
  - **Then the flat color became a gradient** (2026-11-17): light blue (`--sky`) at the top, pale blue (`--blue-soft`), then cream (`--paper`) at the bottom.
    - Every stop is lighter than `#d3d6e0`. At the darkest, the light blue, ink is 13.5:1, links 5.6:1, muted text 5.7:1 and errors 5:1.
    - The page is at least as tall as the screen, and the gradient doesn't repeat, so a short page ends cleanly instead of starting it again.
    - axe can't measure text on a gradient, so it skips the page background's contrast. The ratios above are worked out instead.
    - The look test checks the gradient, that it doesn't repeat, and that each main tab is at least as tall as the screen, even Alerts with nothing in it.
  - **Mark these when it's built:**
    - UI-14's torn-paper criteria and notes
    - UI-15's torn paper
    - sections 7.5, 7.9 and 7.17
  - Size: M, one developer, including the tests.

#### UI-17 · Activity cards with a blue date column

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member scanning Discover, I want activity cards with bigger text and less on them, so that I can read them at a glance.
- **Mockup:** `mockups/activity_card.png`.
- **Acceptance criteria:**
  - **A card has two parts:** white paper on the left, and a FABA blue column on the right as tall as the card.
  - **The blue column:**
    - At the top, the month over the day, in white in the display face, bigger than today's date badge.
    - At the bottom, the member's answer: **✓ Going** in white, or **I'm in** as a white button with FABA blue text.
    - **Maybe**, **Full**, **On waitlist**, **Cancelled** and **You're hosting** show there too, in white. That replaces the tilted **You're hosting** sticker (UI-14).
  - **The title** is at the top left, in the display face in capitals, bigger than today, in up to 2 lines. **Your next plan**'s is bigger still. (UI-24 removed **Your next plan** on 2026-11-17.)
  - **The picture** is under the title, on the left, and bigger than today. It's still the cover's small copy, or the category's icon on a tint of its color, with rounded corners. (It became square on 2026-11-17.)
  - **The day and time and the place** are beside the picture, in bigger text, with no icons.
    - A series' "Weekly" still follows the time.
    - A long place still ends with an ellipsis.
  - **Who's going is just the count,** such as "4 going", at the bottom right of the white part. The faces and the people icon are gone.
  - **No chevron.** The whole card except the button still opens the activity.
  - **Status badges stay:** Board activity, New, Changed, Full, Hidden, Went and Organized, under the place.
  - **Your next plan** stays on its light blue paper. (UI-24 removed it on 2026-11-17.)
  - **Contrast and focus:**
    - White on FABA blue is 6.4:1, and so is FABA blue on white.
    - A focused button in the blue column has a white outline, since a blue one wouldn't show.
  - **In high contrast,** the column is plain, with a border between it and the rest of the card.
  - **At 320 px, 412 px and desktop:**
    - Nothing scrolls sideways, and the title wraps by words.
    - The day and time may take 2 lines on a narrow phone, but only between the day and the time, such as "Tomorrow" over "6:30 PM". Never inside the time.
    - The axe checks pass.
  - **Performance:** the pages stop fetching the 3 faces for each card.
  - **Tests:**
    - The card tests check that the blue column is on the right, as tall as the card, with the date at the top and I'm in or ✓ Going at the bottom.
    - They also check that the time and place have no icons, there are no faces, and the title, picture and text are bigger.
- **Dependencies:** UI-03, UI-14, UI-16.
- **Notes / edge cases:**
  - **Why:** the cards were busy: a date badge, a picture, icons on each row, faces, a chevron and a button in one card. Bigger text with fewer pieces is easier to read on a phone.
  - **The picture is on the left, under the title,** as in the mockup, with the date column on the right.
  - **The mockup has ✓ Going but no I'm in.** FABA keeps one-tap I'm in on cards (section 7.5, RSVP-01), in the same place.
  - **Mark these when it's built:**
    - UI-03's layout criteria
    - section 7.5's Date badge, When, Where, Social proof and Action rows, and its Layout note
  - Size: M, one developer, including the tests.

#### UI-18 · No banners on the main tabs

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want the main tabs to start with their content, not a big banner, so that I see more of what matters on a phone and the page is less busy.
- **Acceptance criteria:**
  - **Discover, Plans, Alerts and Me lose their banners,** the big page heading on a tilted white strip (UI-14). The bottom bar's highlighted item already says which page it is.
  - **Discover's Groups half loses its banner too,** since it's the same **Discover** banner, so switching between Activities and Groups doesn't make it come and go.
  - **Each page keeps its heading for screen readers,** hidden on screen. The page still has a title to jump to, and its headings keep their order.
  - **What sat beside a banner stays, at the right of its row:** Discover's **Search** button, and Alerts' **Mark all read**. (UI-19 moved **Search** into the header, and Groups' **Start a group** row below the tabs.)
  - **New activity keeps its banner,** and so does every other page that has one, such as About and Edit profile.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass.
  - **Tests:**
    - The look test checks that Discover's heading is there for screen readers but takes no room on screen, and that New activity's banner is still on its strip.
    - The high-contrast test checks New activity's banner, since Discover no longer has one.
- **Dependencies:** UI-14, UI-16.
- **Notes / edge cases:**
  - **Why:** on a phone, the banner took the top of every main page, above the content, while the bottom bar already shows where the member is.
  - **Mark these when it's built:**
    - UI-14's criteria about big page headings and Discover's header
    - section 7.17
  - UI-24 added a short sentence at the top of Discover, Groups, Plans and Alerts on 2026-11-17, saying what each page is for. The headings stay for screen readers only.
  - Size: S, one developer, including the tests.

#### UI-19 · Search in the header

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want Search in the header and Discover's tabs at the top, so that the page starts with what I came for and Search is always one tap away.
- **Mockup:** `mockups/discover_header.png`.
- **Acceptance criteria:**
  - **Search is a magnifying glass at the right of the header's white strip,** after the motto. It's a link named **Search**, 44 px square, in navy.
    - It's on every page with the bottom bar.
    - On the Search page, it's marked as the current page.
  - **Discover's top row goes.** Its Search button was all that was left in it (UI-18), so **Activities | Groups** are the first thing under the header, on Discover and on Groups.
  - **Each page keeps its heading for screen readers** (UI-18).
  - **On a 320 px phone,** the logo, the motto and Search fit on the strip, with the motto on two lines.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass.
  - **Tests:** the look test checks that Search is at the right of the header on Discover and Plans, and that the tabs come right after the header on Discover and Groups.
- **Dependencies:** UI-08, UI-18.
- **Notes / edge cases:**
  - **Alerts keeps its top row,** for **Mark all read**.
  - **Mark these when it's built:**
    - UI-14's Discover header
    - UI-18's note on Discover's Search
    - section 7.17
  - Size: S, one developer, including the tests.

#### UI-20 · Simpler alert cards

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member checking Alerts, I want each alert to say only what I need, so that I can scan them quickly.
- **Acceptance criteria:**
  - **Each alert card has three lines:**
    - the title, the activity's or group's name, in the display face
    - the message, what happened
    - how long ago, such as "2h ago"
  - **The type's icon tile and the chevron are gone.**
  - **Tighter:** less padding in each card, and less space between cards.
  - **Unread stays as it is** (UI-15): light blue paper and a dot before the title, and screen readers hear "Unread" first.
  - **The whole card still opens the alert,** and its title is underlined on hover.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass.
  - **Tests:** the alert tests check that a card has no icon tile or chevron, and shows the title, then the message, then how long ago.
- **Dependencies:** UI-07, UI-15, UI-16.
- **Notes / edge cases:**
  - **Why:** an icon, a chevron and three lines of text made each alert busy, and fewer showed on a phone's screen.
  - **Mark these when it's built:**
    - UI-07's and UI-15's card criteria
    - section 7.9's **Cards**
  - Size: S, one developer, including the tests.

#### UI-21 · An activity's page that's easier to read

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member looking at an activity, I want its time and place big and everyone going listed, so that I can decide without tapping around.
- **Acceptance criteria:**
  - **The day and time and the place are bigger,** in 1.25rem text, with no icons beside them. The cost, when there is one, follows the place.
  - **Add to calendar and Open in Maps are quiet,** at the right of their rows: words in the darker FABA blue, not outlined buttons under the text. Each is still 44 px tall and still says what it does. (On 2026-11-17, UI-26 took away the white card and put each fact under a heading of its own, with these at the right of their headings.)
  - **The order is:**
    1. the title and cover
    2. the time, the place and the host
    3. the details, then the details for attendees
    4. everyone going
    5. the updates and the comments, as today
  - **Everyone going is listed on the page,** under **Who's going**, with no tap needed:
    - each member's face, name and department, with the organizer first
    - the count above it, such as "3 going (+2 guests) · 1 maybe", with no icon
    - **Show all**, which opens the full list's page, when more than 50 are going
    - after **I'm in** or **Can't make it**, the member's own name joins or leaves the list right away, as today
  - **The organizer sees who's maybe** under the list, as today.
  - **Managing attendees and co-organizers moves to its own sheet,** opened by a small **Manage attendees** button beside **Who's going**, for those who can manage them (RSVP-09, ACT-10). Members who can't don't see the button.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass.
  - **Tests:**
    - The details test checks the bigger time and place with no icons, both buttons at the right of their rows, and the order.
    - The going tests check the list on the page, the organizer first, the member joining it after **I'm in**, and **Show all**.
    - The sheet tests use **Add to calendar**'s sheet.
- **Dependencies:** UI-05, RSVP-03, RSVP-09, ACT-10.
- **Notes / edge cases:**
  - **Why:** the icons, two outlined buttons and a row that hid who's going behind a tap made the page busy.
  - **Mark these when it's built:**
    - UI-05's details card
    - RSVP-03's going row
    - section 7.6
  - Size: M, one developer, including the tests.

#### UI-22 · Square buttons in the display face

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want FABA's buttons to look like its paper tabs, so that the app feels like one piece.
- **Acceptance criteria:**
  - **Every button is square,** with 90-degree corners, **in the display face in capitals,** like the **Activities | Groups** tabs. That covers:
    - the main actions, filled FABA blue, such as **Post activity**, **Save picture**, **Post comment** and **Edit**
    - the outlined ones, such as **Cancel**, **Post update**, **Edit profile**, **See my profile**, **Start a group** and **Show more**
    - the red ones, such as **Delete my comment**
    - links drawn as buttons, and the **Category** and **Date** filter boxes
    - **I'm in** and **✓ Going**, on cards and on an activity's page, and **Going**, **Maybe** and **Can't make it** in the sheet
  - **The capitals come from CSS,** so screen readers and the tests keep the words as written.
  - **Colors, sizes and borders stay as they are,** and each button is still at least 44 px tall. A long label wraps rather than running off the screen.
  - **What isn't a button stays as it is:**
    - the quiet words, such as **Add to calendar**, **Open in Maps**, **Manage attendees** and a toast's **Undo**
    - alert cards, menu items, Me's settings rows, fields, chips and badges
    - the bottom bar
  - **In high contrast,** buttons keep the system's own colors and borders.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass.
  - **Tests:** the look test checks that buttons on Me, Groups and New activity are square and in the display face in capitals, and that a quiet link isn't.
- **Dependencies:** UI-12, UI-14, UI-16.
- **Notes / edge cases:**
  - **Why:** the tabs, cards and headings are square paper in the display face, while the buttons were rounded and in the system font.
  - **This replaces UI-16's rule** that buttons keep their rounded corners. Fields and icon tiles keep theirs. (They became square too, later on 2026-11-17.)
  - **Mark these when it's built:**
    - UI-12's and UI-16's button criteria
    - section 7.17
  - Size: S, one developer, including the tests.

#### UI-23 · Members listed on the group page

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member of a group, I want to see who's in it on its page, so that I don't have to open another page to find out.
- **Acceptance criteria:**
  - **A Members section lists everyone in the group** on its page, after **Coming up**. It shows:
    - the owner first, then the organizers, then everyone else by name
    - each person's face, name and department, with an **Owner** or **Organizer** badge
    - names that open members' profiles (PROF-03)
  - **Who sees the list:** the group's members and moderators, as before. Anyone else sees only how many members it has.
  - **The member count is plain words,** not a link. (On 2026-11-17, UI-26 moved it into the group's About part, with who started it.)
  - **Managing members moves into a sheet.** Those who can manage the group get a quiet **Manage members** at the right of the Members heading, like **Manage attendees** (UI-21). Its sheet holds:
    - **Asking to join**, with **Approve** and **Decline**
    - the organizers, with **Make member** and **Remove**
    - the members, with **Make organizer** and **Remove**
    - **Hand on this group**
  - **Each control in the sheet shows to the same people as before.**
  - **"2 asking to join"** in the group's summary opens the same sheet.
  - **A join request's alert opens the group's page** at its Members.
  - **There's no separate members page.** Its old address goes to the group's page, and so does **Hand on this group** when it's done.
  - Everything works without JavaScript, as before.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass.
  - **Tests:**
    - The E2E tests list the members on the group's page.
    - They approve, make an organizer and hand the group on from the sheet.
    - They check that someone outside the group sees only the count.
- **Dependencies:** GRP-05, UI-21.
- **Notes / edge cases:**
  - **Why:** who's in a group was a tap away, on a page of its own, as who's going to an activity was before UI-21.
  - **Mark these when it's built:**
    - GRP-05's note
    - the Groups line in section 7.3
  - Size: S, one developer, including the tests.

#### UI-24 · A sentence on each main page, and no next plan

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want each main page to say in a sentence what it's for, so that I know what I can do there. I also want Discover to start with what's coming up, without my next plan above it.
- **Acceptance criteria:**
  - **Each main page has a short sentence at the top** that says what it's for:
    - **Discover, Activities:** "See what your fellow faculty are up to, get involved, and have some fun!"
    - **Discover, Groups:** "Start a faculty group and get together regularly"
    - **Plans:** "Here is what is on your schedule" (it said "my schedule" until 2026-11-17, and now speaks to the member, as the other pages do)
    - **Alerts:** "Messages that help you keep track of new and changing activities"
    - **Me** has none.
  - **Where it goes:**
    - On Discover, it's right under the **Activities | Groups** tabs, above **Category** and **Date**.
    - On Groups, **Start a group** is at its right, on the same line.
    - On Plans and Alerts, it's first, above the page's switch. On Alerts, **Mark all read** is at its right.
  - **How it looks:** 1.2em, white, straight on the gradient, with a shadow 1px right and 2px down in the dark FABA blue (`--blue-dark`). It's about the page, not part of it, so it doesn't stand out.
  - **It's an exception to the contrast rule.** White on the gradient's light blue is about 2.7:1, under the 4.5:1 that other text meets. The team chose it, with the shadow, for this sentence only. The look test that measures text on the gradient skips it, and still checks everything else. (On 2026-11-18, UI-29 made it dark with no shadow, since the shadow looked blurry, so it's no longer an exception.)
  - **Your next plan is gone.** Discover no longer shows the next thing the member is going to above the feed. It's in the feed, and first on Plans.
  - **The Upcoming activities heading is for screen readers only,** as in the mockup, since it no longer starts the second of two parts.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass.
  - **Tests:**
    - The E2E tests check each page's sentence, and that Me has none.
    - They check that Discover has no **Your next plan**.
    - The look test checks the sentence's size, color and shadow.
- **Dependencies:** UI-14, UI-16, UI-18.
- **Notes / edge cases:**
  - **Why:** UI-18 made the main pages' headings for screen readers only, so nothing on the page says what it's for. **Your next plan** repeated a card that's also in the feed and on Plans.
  - **Mockups:** `mockups/page_sentence_activities.png` and `mockups/page_sentence_groups.png`.
  - **Mark these when it's built:**
    - the lines that describe **Your next plan**: journey J2, the Phase 1 summary, ACT-01, NOTIF-07, UI-03, UI-04, UI-14, UI-16, UI-17, section 7.4 and the Astro tasks
    - UI-18's note, and the Look line in section 7.17
  - Size: S, one developer, including the tests.

#### UI-25 · A warm New activity page

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member about to post, I want New activity to feel warm and lively, so that I'm excited to get something going.
- **Mockup:** `mockups/new_activity_warm.png`.
- **Acceptance criteria:**
  - **New activity's gradient is warm,** the complement of the blue one: orange at the top, then peach, then cream at the bottom, where the blue one ends too. (On 2026-11-18, UI-29 replaced both gradients with the solid grey every page has. The form keeps its warm paper.)
  - **Its content is on a piece of warm paper,** a warmer cream than the footer's. (On 2026-11-19, UI-32 gave it a 2 px orange border, and New activity's heading strip white words on a deeper orange.) The paper is as wide as the logo strip, with room around the form, and has square corners. The **New activity** heading keeps its white strip.
  - **Every other page stays blue,** for trust and safety. That includes Edit activity. (On 2026-11-17, Edit activity became warm too, since it's the same form, and **＋ Post** became orange to match, a darker orange on hover.)
  - **Nothing on New activity sits straight on the warm gradient,** so all its text is on the paper. There, navy is 15.7:1, muted text 7.2:1, link blue 7.1:1 and field borders 4.3:1.
  - **In high-contrast mode,** the gradient and the paper give way to the system's colors, as elsewhere.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass.
  - **Tests:** the look test checks New activity's gradient and paper. It also checks that Discover's gradient is still blue and its content still sits straight on the page.
- **Dependencies:** UI-14, UI-16.
- **Notes / edge cases:**
  - **Why:** warm colors feel exciting and inviting, which suits the moment a member posts. Blue feels trustworthy and safe, which suits everything else.
  - **The colors are tokens, from the mockup:** `--orange` (#ee6d34), `--peach` (#f7caa7) and `--paper-warm` (#fff9f4). `--orange-dark` (#c94f1c) is **＋ Post**'s hover, where white is 4.6:1.
  - **Mark these when it's built:**
    - the Look line in section 7.17
    - section 7.7
  - Size: S, one developer, including the tests.

#### UI-26 · Pages on paper that read top to bottom

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want an activity's, a group's and a member's page, and the short forms, to read like a clean sheet of paper, so that I take in the facts easily and nothing feels cramped.
- **Mockup:** `mockups/activity_paper.png` (a sketch, not exact).
- **Acceptance criteria:**
  - **These pages sit on a piece of cream paper** (`--paper`), as wide as the logo strip, on the blue gradient, with room around the content:
    - an activity's page, a group's page and a member's profile
    - Post an update, for an activity and for a group
    - every Report form
    - Edit profile
    - Start a group, which joined them on 2026-11-17, after the rest were built. Its questions ask what it's called, which category fits it best, what you do together, and who can join.
  - New and Edit activity keep their warm paper (UI-25).
  - **Each fact is under a plain heading, one after another.** The headings are in the display face, in capitals, all the same size. (Each word starting with a capital since UI-30, on 2026-11-19.) A fact's action sits at the right of its heading, such as **Add to calendar**.
    - **An activity:** its title, with its group and badges in a line under it, then its cover. Then Date and time, Location, Cost, Host, Details, For attendees, Who's going, Category, Updates, Cover picture, and Questions and comments.
    - **A group:** its name, with **Join** or **Leave group** under it, then its banner. Then About (its description, who started it, how many members it has and who can join), Category, Coming up, Members, Past and Updates. Its organizers get a Banner part last, for changing it. **Report group** moves into a ⋯ menu, as on an activity and a profile.
    - **A member:** their face, name and department, then About, Interests, Email and Organizing.
  - **Room to read:**
    - Text is 17 px, with lines 1.6 apart, and each part has clear space above it.
    - The time and the place are bigger.
    - Small print, such as "Updated 2d ago", is still at least 15 px.
  - **The forms ask a few clear questions, one after another:**
    - Each question is bold and bigger than the text, with its hint under it, and room before the next.
    - **Post an update** asks "What's the update?", and says who gets it before the field.
    - **Report** says first that only moderators see who sent it. Then it asks why, with the reasons, and "Anything else?" as an optional note.
    - **Edit profile** has no white card. The photo is the first question, then how you appear, your name, department, bio, interests, faculty type and email.
  - **Contrast:** text on the paper meets the contrast rule. Muted text is 6.9:1 on it and link blue 6.8:1.
  - Everything works as before, without JavaScript too.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass.
  - **Tests:**
    - The look test checks the paper and the headings on each of these pages.
    - The activity, group and profile tests find each fact under its heading.
- **Dependencies:** UI-16, UI-21, UI-23, UI-25.
- **Notes / edge cases:**
  - **Why:** on the gradient, an activity's facts ran together in a white card, the headings came in several sizes, and the forms' questions were small and close together.
  - **Mark these when it's built:**
    - UI-21's criteria about the white card of details
    - UI-23's criteria about the group's summary line
    - UI-11's criteria about Edit profile's photo card
    - section 7.6, and the Look line in section 7.17
  - Size: M, one developer, including the tests.

#### UI-27 · Pictures that load faster

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member on my phone, I want an activity's or a group's page to load its picture quickly, without downloading more than my screen shows, so that pages open fast on campus Wi-Fi or on cell data.
- **Acceptance criteria:**
  - **A medium copy for covers and banners.** When an activity's cover or a group's banner is added with JavaScript, the device also makes a medium copy, as a JPEG of at most 400 KB. It's kept beside the small copy for cards (UI-03). Profile photos don't get one, since faces are small.
  - **It's what the page shows, no more:** the middle of the picture at the page's shape (16:9 for a cover, 3:1 for a banner), at most 1080 px wide. A tall phone photo keeps only the band the page shows. (Since MEDIA-03, a cover shows whole, so its medium copy is the whole picture, at most 1080 px on its longest side, kept under a name of its own. Since MEDIA-05, a banner's is too.)
  - **The page picks the size that fits.** An activity's cover and a group's banner offer the medium copy and the full picture, and the browser picks the smaller one that's still sharp on its screen. A phone gets the medium copy, and a wide, sharp screen gets the full picture.
  - Pictures added before this, or without JavaScript, have no medium copy, so they show the full picture, as now.
  - **Pictures that haven't changed aren't downloaded again.**
    - A browser keeps a picture for 5 minutes, so one a moderator hides goes quickly. (The picture said so before, but every page's no-store overrode it, so browsers kept no pictures at all.)
    - A response that refreshes the member's session still isn't kept.
    - After that, it asks whether its copy is still current, and the server answers "not changed", with no picture, when it is.
  - **Faces load as they scroll into view,** like the cards' pictures, in long lists such as a group's members and who's going.
  - **Nothing else changes:** the same pictures, at the same shapes, for the same people, with the same checks.
  - **Tests:**
    - The picture tests check that a phone photo's medium copy is 1080 by 608 px and is what a phone shows, and that the full picture is still at most 1600 px.
    - They check that a picture is kept for 5 minutes, that asking again with its ETag gets "not changed", and that a hidden one is gone even then.
    - The unit tests check the medium copy's cut and size.
- **Dependencies:** MEDIA-01, UI-03, UI-26.
- **Notes / edge cases:**
  - **Why:** a cover is up to 1600 px and 2 MB, while a phone shows it about 1,000 px wide, so most of what it downloads is never seen.
  - **Cut to the shape:** a cover fills the page's width and is cut to its shape, so a copy merely 1080 px wide would save little on a tall photo, whose full picture is only 1200 px wide. Cut to the shape, a test photo's medium copy was 60% smaller than the full picture when tall, and 50% when wide.
  - **Cleanup:** when saving a picture fails, its medium copy is deleted with it, as the small copy is.
  - **Mark these when it's built:**
    - MEDIA-01's notes
    - section 7.12
  - Size: S, one developer, including the tests.

#### UI-28 · The FABA logo for Discover

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want Discover in the bottom bar to show the FABA logo, so that the app's home looks like FABA's own.
- **Acceptance criteria:**
  - **Discover's tile shows the FABA logo** (`public/brand/faba-mark.png`) instead of the house icon, about the size of the other icons, and in greyscale, so it matches their plain look.
  - **It's dark enough to see:** greyscale at 70% brightness, so the logo's lighter figure is 5.5:1 on the white tile and 4.1:1 on the current tab's light blue tile, above the 3:1 an icon needs.
  - **It stays greyscale** when Discover is the current tab. The tile turns light blue and the tab is underlined, as for the others.
  - **Its label still says Discover,** and the logo is decorative, so screen readers hear "Discover" as before.
  - **Plans, Post, Alerts and Me keep their icons.**
  - At 320 px, 412 px and desktop, the bar keeps its five items in one row.
  - **Tests:** the look test checks that Discover's tile has the greyscale logo and no icon, and that the other tiles keep theirs.
- **Dependencies:** UI-02, UI-14.
- **Notes / edge cases:**
  - **Why:** the logo makes the bar FABA's own, while greyscale keeps it as quiet as the line icons beside it.
  - **Mark these when it's built:**
    - UI-02's and UI-14's lines about the bar's icons
    - section 7.3
  - Size: XS, one developer, including the tests.

#### UI-29 · Calmer colors

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, especially an older one, I want FABA's colors to be calm and its text crisp, so that I can read it for a while without my eyes tiring.
- **Mockup:** `mockups/calm_colors.png`.
- **Acceptance criteria:**
  - **The page's background is a solid, nearly white grey,** `#F4F6F8`, with no gradient, on every page. That includes New and Edit activity: their form keeps its warm paper (UI-25), and **＋ Post** stays orange.
  - **FABA blue is `#006CC2`,** in place of `#0B5BD3`, wherever it was: the current tab, an activity card's date column, buttons, chosen chips and unread marks. White text on it is 5.35:1.
  - **A tab that isn't current is white paper with FABA blue text,** in place of light blue paper with navy text, as in the mockup. That covers Discover's **Activities | Groups** and the switches on Plans and Alerts. The blue text is 5.35:1 on the white.
  - **Each main page's sentence (UI-24) is dark, with no shadow,** since the shadow made it look blurry. It's 16.5:1 on the background, so it's no longer an exception to the contrast rule.
  - **Everything else stays as it is,** including the paper pieces and their shadows, the square corners, the cream paper behind an activity's, a group's and a member's page (UI-26), and the bottom bar.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass. With no gradient, axe can measure text on the page itself.
  - **Tests:** the look tests check the solid background on the blue and warm pages, the new blue, the white tabs, and the dark sentence with no shadow. The test that measured text on the gradient measures it on the solid background instead.
- **Dependencies:** UI-14, UI-16, UI-24, UI-25.
- **Notes / edge cases:**
  - **Why:** a professional designer advised that the saturated blue and orange gradients could tire older adults' eyes, and members said the white sentence with its shadow looked blurry.
  - **Mark these when it's built:**
    - UI-24's criteria about the white sentence and its exception
    - UI-25's criteria about the warm gradient
    - the Look line in section 7.17
  - Size: S, one developer, including the tests.

#### UI-30 · Headers in title case

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want headings and card titles in ordinary capitals rather than all capitals, so that they're quicker to read.
- **Acceptance criteria:**
  - **Headers start each word with a capital,** by CSS (`text-transform: capitalize`), in place of all capitals. They stay in the display face. That covers:
    - every page's heading and its parts' headings, such as **Date And Time** and **Who's Going**, and sheets' titles
    - an activity card's title, a group card's name, and the activity's or group's name on an alert
    - Discover's day labels, such as **Today**, and the section headings on Search and Alerts
    - the 404 page's heading
  - **What isn't a header stays in capitals:** buttons (UI-22), tabs, the bottom bar's labels, the filter buttons, the cards' date column and badges such as **You're hosting**, and the motto.
  - **The words are unchanged,** so screen readers, search and copied text read them as written.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass.
  - **Tests:** the look tests check that headings and card titles are capitalized, and that buttons and tabs are still in capitals.
- **Dependencies:** UI-14, UI-22.
- **Notes / edge cases:**
  - **Why:** words in all capitals are harder to read, especially in long titles.
  - **Every word gets a capital,** small ones too, since CSS can't tell them apart: "Revenge Of The Babysat", "Date And Time". A title's other letters stay as its organizer typed them.
  - **Mark these when it's built:**
    - UI-14's criteria about headings in capitals
    - the Look line in section 7.17
  - Size: XS, one developer, including the tests.

#### UI-31 · Add FABA to the home screen

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member on my phone, I want to know how to add FABA to my home screen and open it as an app, so that it's one tap away, in its own window, and, on iPhone, can send me alerts.
- **Acceptance criteria:**
  - **A card under Calendar feed on Me,** headed **Add FABA to your home screen**. It says, in a sentence or two, that FABA then opens from an icon like an app, and that on an iPhone that's also how it can send push notifications (NOTIF-20).
  - **Two buttons, On iPhone and On Android,** each opening a sheet of numbered steps, in FABA's own words:
    - **iPhone, in Safari:** open FABA, tap the menu button in the address bar (≡ on iOS 27, ⋯ on iOS 26) then **Share** (or the **Share** button, when the tabs are at the bottom or top), tap **Add to Home Screen** (tapping **View More** or scrolling down first if it isn't showing, or adding it with **Edit Actions** if it's missing), make sure **Open as Web App** is on, then tap **Add**.
    - **Android, in Chrome:** open FABA, tap ⋮ (**More**), tap **Install and create shortcut**, then **Install**, and follow the steps on the screen.
    - Each sheet ends with a link to the phone maker's own page: Apple's or Google's.
  - **It hides itself once FABA is opened from the home screen,** since there's nothing left to do.
  - **The iPhone note on the Notifications settings page links here,** for the full steps.
  - The sheets work without JavaScript, like every sheet.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass.
  - **Tests:** an E2E test opens each sheet and checks its steps and link, and checks that the card is gone when FABA runs as an installed app.
- **Dependencies:** PWA-01, NOTIF-20, UI-11.
- **Notes / edge cases:**
  - **Sources:** Apple's "Turn a website into an app in Safari on iPhone" (support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios) and Google's "Use web apps" for Chrome on Android (support.google.com/chrome/answer/9658361). Check them when a new iOS or Chrome changes the names.
  - **Other browsers** aren't covered. Apple's page is for Safari, and Google's for Chrome.
  - **Mark these when it's built:**
    - UI-11's description of Me
    - section 7.3's Me line
  - Size: S, one developer, including the tests.

#### UI-32 · A New activity form that pops

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member about to post, I want New activity to stand out a little more, so that posting feels inviting, without the page becoming loud.
- **Mockup:** `mockups/new_activity_border.png`.
- **Acceptance criteria:**
  - **The warm paper behind the form has a 2 px orange border** (`--orange`, `#EE6D34`, the **＋ Post** button's), on New and Edit activity.
  - **New activity's heading strip is a deeper orange with white words** (`--orange-deep`, `#B8481A`), in place of white paper with navy words. It keeps its tilt, its shadow and its square corners.
  - **It meets the contrast rule:** white on the deeper orange is 5.3:1. The mockup's white on `#EE6D34` was only 3.1:1, under the 5:1 that text on the page meets.
  - **Everything else stays calm:** the page's solid grey background (UI-29), the warm paper, and the rest of the form are unchanged.
  - In high-contrast mode, the border and the strip give way to the system's colors, as elsewhere.
  - At 320 px, 412 px and desktop, nothing scrolls sideways and the axe checks pass.
  - **Tests:** the look tests check the border on New and Edit activity, and the heading's colors.
- **Dependencies:** UI-25, UI-29.
- **Notes / edge cases:**
  - **Why:** a thin orange edge and an orange heading make the form inviting, while the small amount of orange keeps the page from tiring older eyes.
  - **Mark these when it's built:**
    - UI-25's criteria about the warm paper
    - section 7.7, and the Look line in section 7.17
  - Size: XS, one developer, including the tests.

#### UI-33 · Dark mode

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member who keeps my phone in dark mode, I want FABA to be dark too, so that it's comfortable to read at night and doesn't glare.
- **Acceptance criteria:**
  - **FABA follows the phone's or computer's setting** (`prefers-color-scheme`). There's no switch in the app, and light stays the default.
  - **The same look, in the dark:**
    - the page a dark grey-blue (`#0F141B`) in place of the light grey
    - paper pieces and cards a little lighter (`#1E2631`), and the cream paper behind an activity's, a group's and a member's page between the two (`#171D26`)
    - New and Edit activity's warm paper a dark warm brown (`#221B16`), still edged in orange
    - text a soft white, headings near white
    - the orange of **＋ Post**, the border and New activity's heading strip unchanged
  - **Blue has two jobs in the dark:**
    - Behind white words, and as a border or a focus ring, it's `#0A74CF`. White on it is 4.76:1, and as a border it's 3.2:1 on a card.
    - As text, such as a tab that isn't current or a link, it's a lighter blue: 6.9:1 or more on a card.
  - **The rest gets its own dark color:** light-blue paper, chips, borders, hints, the red of a warning or a delete, the toast, and the category tints behind pictures.
  - **Every pair meets the same rules as the light theme:** text at least 4.5:1 and controls 3:1.
  - **The page tells the browser it has both themes** (`color-scheme`), so fields, date pickers and scrollbars are dark too. The browser bar matches each theme.
  - **The Discover logo in the bottom bar** is a light grey, not the dark grey of the light theme, so it shows on the dark tile: 6.6:1.
  - High-contrast mode still uses the system's colors.
  - At 320 px, 412 px and desktop, in both themes, nothing scrolls sideways and the axe checks pass.
  - **Tests:** an E2E test opens the main pages in dark mode and runs the axe checks there, which measure contrast. It also checks the dark background, a card and a heading. The light theme's tests don't change.
- **Dependencies:** UI-16, UI-28, UI-29, UI-32.
- **Notes / edge cases:**
  - **Why:** many older adults keep dark mode on for comfort, and a bright page at night is the opposite of the calm look UI-29 aimed for.
  - **Colors written straight into pages** move into tokens, so the dark theme can change them in one place. For example, the alerts' red banners, the warning box, grey borders and placeholder text.
  - **Mark these when it's built:**
    - UI-14's note about dark mode
    - the Themes and Contrast lines in section 7.17
  - Size: M, one developer, including the tests.

#### UI-34 · Choose light or dark on Me

- **Role:** Member · **Priority:** Could · **Phase:** 6
- **Story:** As a member, I want to choose light or dark for FABA myself, so that it looks the way I like even when my phone or computer is set the other way.
- **Acceptance criteria:**
  - **Me has a Theme card** under the settings, with three choices: **Match device**, **Light** and **Dark**. Match device is chosen until the member picks another, and it follows the device as UI-33 does.
  - **A choice takes effect at once:** choosing one reloads Me in that theme, and a toast says "Theme saved." Without JavaScript, a **Save** button sends it.
  - **It's kept on this device,** in a cookie, for a year. The server draws each page in the chosen theme, so a page never shows the other theme first. It applies to every page on that device, including the landing and sign-in pages after signing out.
  - **Light or Dark wins over the device's setting:** for FABA's colors, for the browser's own fields and scrollbars (`color-scheme`), and for the browser bar's color.
  - **The colors are exactly UI-33's.** A test compares every color token between the two ways of getting each theme, so they can't drift apart.
  - **The choices are radio buttons under a legend,** so a screen reader says "Theme" and which one is chosen. The chosen one is FABA blue with a check, so it isn't shown by color alone.
  - High-contrast mode still uses the system's colors.
  - **Tests:**
    - E2E: choosing Dark on a light device and Light on a dark device, which lasts across pages and a reload; going back to Match device; Save without JavaScript; and axe on Me in both themes.
    - Unit: a cookie that isn't light or dark counts as Match device.
- **Dependencies:** UI-33.
- **Notes / edge cases:**
  - **Why on the device, not the account:** a member may want their phone dark and their office computer light. It also works before signing in, and needs no database change.
  - **A home-screen app** keeps its own cookies apart from the browser on some phones, such as iPhones, so it has its own choice.
  - **About, Privacy and Guidelines** are drawn once, when FABA is built (ADR-001), so they have no request to read the choice from. They follow the device's setting.
  - Size: S, one developer, including the tests.

#### UI-35 · A check for Plans in the bottom bar

- **Role:** Member · **Priority:** Could · **Phase:** 6
- **Story:** As a member, I want the Plans button in the bottom bar to show a check like **✓ Going**'s, so that I can tell at a glance it's where the things I'm going to are.
- **Acceptance criteria:**
  - **Plans' tile shows a check mark** in place of the calendar icon.
  - **It's the same ✓ as ✓ Going,** the same character in the same display face, so the two look alike on each device.
  - **It's black** (`--ink`): 17.9:1 on the white tile and 13.5:1 on the light blue one when Plans is the current page. In the dark theme it's the soft white of the text (UI-33), 12.6:1 and 10.1:1.
  - It's about as big as the other icons, in the middle of the tile.
  - The label still says Plans. The check is hidden from screen readers, so the link's name stays "Plans".
  - High-contrast mode shows it in the system's text color.
  - **Tests:** the look test checks that Plans has the check, in the display face, and no icon, and the axe checks pass.
- **Dependencies:** UI-14, UI-28, UI-33.
- **Notes / edge cases:**
  - **Why a character, not a drawn icon:** Anton has no ✓, so each device draws ✓ Going's from its own symbol font. The same character in the same face matches it on every device, where a drawn icon would match it on none.
  - The calendar icon stays everywhere else, such as Me's Calendar feed row and the date field.
  - Size: XS.

#### UI-36 · Filters out of the way on Discover

- **Role:** Member · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want Discover's filters tucked away until I want them, so that the feed comes first and the buttons don't distract me.
- **Acceptance criteria:**
  - **Discover's filters are hidden at first.** In their place, **Filters** is a quiet button at the right, on the line of the first day's heading, such as **Tomorrow**. It's in the display face in capitals, in navy, with a caret before it, and at least 44 by 44 px.
  - **Tapping Filters shows the row:** **Category**, **Date**, and **Clear filters** and **Follow** when a filter is on. **Filters** stays at the row's right, and tapping it again hides the row. Its caret points left when the row is hidden and down when it's shown, as the Category and Date carets turn.
  - **The row starts shown when a filter is on,** such as a chosen category or dates, or when the dates in the link don't work, so the member sees what the feed is filtered by and can clear it.
  - Hiding the row closes an open Category or Date panel.
  - Screen readers hear **Filters** as a button that's expanded or collapsed.
  - **Without JavaScript,** the row is always shown and there's no **Filters** button, as before. The page knows JavaScript is on before it draws, so the row doesn't flash and then hide.
  - Search keeps its filters shown, since there they're part of searching.
  - **Tests:** the filters test checks that the row starts hidden, that Filters shows and hides it and says so, that it starts shown with a category chosen, and that it's always shown without JavaScript. The axe checks pass both ways.
- **Dependencies:** UI-09, NOTIF-09.
- **Notes / edge cases:**
  - The filter links still work as before, so a shared link with a filter opens with the row shown.
  - Size: S.

#### UI-37 · A landing page that says hello

- **Role:** Visitor · **Priority:** Should · **Phase:** 6
- **Story:** As a faculty member opening FABA for the first time, I want a welcoming first page that shows what FABA is, so that I know what I'm signing up for.
- **Acceptance criteria:**
  - **The big FABA logo is at the top, in the middle:** the two people and the FABA wordmark, about 200 px wide on a phone, with the motto **Bringing faculty together!** under it. On this page it takes the place of the header strip, so the logo isn't shown twice.
  - **The two people give each other a high five, once:** they swing in from the sides, their raised hands meet at the top, and a few short lines flash where they touch. It takes about a second and a half, and it doesn't loop.
  - **With Reduce motion on,** the logo is simply there, with no animation.
  - **A clear explanation:** a sentence on what FABA is, then three short points: find something to do, say **I'm in** and see who's going, and post your own.
  - **Continue with Google** comes next, with the note that FABA is for BYU-Idaho faculty with a byui.edu account and the **What is FABA?** link. The button is there from the start: the animation moves only the logo and holds nothing back.
  - Screen readers hear the logo as the page's heading, "FABA". The lines are hidden from them.
  - **Dark theme** (UI-33): the wordmark is the soft white of the text, and the people keep their blues.
  - The pictures are cut from the logo with a clear background, sharp on a 3× screen, and small.
  - The page works as before: signed-in members go straight to Discover, and a sign-in error shows above the button.
  - **Tests:** the landing test checks the logo, the motto, the explanation and the button, that the animation runs once, and that there's none with Reduce motion. The axe checks pass in both themes.
- **Dependencies:** UI-01, UI-08, UI-33; AUTH-01.
- **Notes / edge cases:**
  - **Not a loading splash:** "Content first, no splash" (section 7.1) is about screens that hold the content back. This page's words and button are in the first response, and only the logo moves.
  - Size: S.

#### GRP-06 · No limit on starting groups

- **Role:** Member (becomes Group organizer) · **Priority:** Should · **Phase:** 6
- **Story:** As a member, I want to start a group whenever I have a reason to, so that a new club or team isn't held up by a monthly limit.
- **Acceptance criteria:**
  - A member can start as many groups as they like. `create_group()` no longer counts the groups they started in the last 30 days, and `GROUP_QUOTA_EXCEEDED` and its message are gone.
  - Start a group no longer says "You can start up to 3 groups a month."
  - **The other safeguards stay:**
    - Only active members who have accepted the guidelines can start a group.
    - A double tap still makes one group (its idempotency key).
    - Every group still has an address of its own.
    - Groups can still be reported, and moderators can still hide them (MOD-08).
  - The pgTAP tests check that a fourth group in 30 days is allowed, where they checked it was refused.
- **Dependencies:** GRP-01.
- **Notes / edge cases:**
  - This replaces GRP-01's "at most 3 groups per month". Mark GRP-01, and drop the limit from section 7.3 and the per-user quotas in section 9.10.
  - The limit was there against spam. FABA's sign-in is limited to `byui.edu` accounts, and reports and moderation handle a bad group. If spam groups appear, a limit can come back, set higher.
  - Leagues are on hold (ADR-018). If they come back, Start a league follows the same rule.
  - Size: S, one developer, including the tests.

#### OPS-03 · Fix the minimatch security alert

- **Role:** Technical owner · **Priority:** Should · **Phase:** 6
- **Story:** As a technical owner, I want the open Dependabot alert for `minimatch` fixed, so that the alert list is empty and the next real alert stands out.
- **Acceptance criteria:**
  - Dependabot alert 1 is closed as fixed, not dismissed. It's GHSA-g3hv-75wg-m249 (CVE-2026-118764), of medium severity: a crafted glob pattern can make `minimatch` take a very long time.
  - Every copy of `minimatch` in `package-lock.json` is 11.0.1 or later, and `npm ls minimatch --all` shows no 10.x.
  - **How:**
    - ESLint goes to 10.15.0 or later. ESLint and `@eslint/config-array` already ask for `minimatch` ^11.0.5 there.
    - typescript-eslint is different. Even its latest, 8.72.2, has `@typescript-eslint/typescript-estree` asking for `minimatch` ^10.2.2. An `overrides` entry in `package.json` gives it ^11.0.5 instead. A note beside it says why, and to remove it once typescript-eslint asks for 11 itself.
  - **ESLint still checks what it did before.** `npm run lint` and the commit hook pass. A deliberate type-aware error in a `.ts` file and in an `.astro` file is still reported, so the override hasn't broken how typescript-eslint reads files.
  - Every CI check passes.
  - Nothing members use changes. `minimatch` is a development dependency only, so the Worker that's deployed is the same.
- **Dependencies:** none.
- **Notes / edge cases:**
  - **The real risk is low.** Only ESLint and typescript-eslint use `minimatch`. They run on maintainers' computers and in CI, with FABA's own config's patterns, and they aren't in the Worker that serves members. Fixing it still matters, so that old alerts don't hide a new one.
  - `minimatch` 11's only breaking change for FABA is dropping Node 18. FABA needs Node 22 or later, and CI runs 24.
  - **Why Dependabot didn't fix it:**
    - Its security updates are off for the repository.
    - Its weekly updates can't move `minimatch` past typescript-eslint's ^10 range anyway.
  - **If `minimatch` 11 breaks typescript-eslint,** don't force it. With the technical owner's OK, dismiss the alert as a tolerable risk, linking this story. Then come back when typescript-eslint updates.
  - Sections 9.14 and 12.8 say CI runs `npm audit` and fails on high severity, but `ci.yml` has no such step. That's separate from this story.
  - Size: S, one developer, including the checks.

#### OPS-04 · Fix the ESLint import rule for Supabase clients

- **Role:** Technical owner · **Priority:** Should · **Phase:** 6
- **Story:** As a technical owner, I want both of the lint rules that guard the Supabase clients to work, so that a page can't quietly make a client that skips Row Level Security.
- **Acceptance criteria:**
  - **The `createClient` rule checks every file it's meant to.** Importing `createClient` from `@supabase/supabase-js` is an error in every `.ts` and `.astro` file under `src`, except `src/lib/server/admin.ts` and the push sender, `src/lib/server/push/send.ts`. The message says to use the request client from `src/lib/server/supabase.ts`.
  - **The secret-key rule still works.** Importing `server/admin` is an error everywhere under `src` except `src/actions/profile.ts`, the account-deletion Action.
  - **Neither rule replaces the other.** A file that both rules apply to gets both.
  - **Nothing outside `src` changes.** The tests and scripts can still make their own clients.
  - **Type imports stay allowed.** `import type { SupabaseClient } from '@supabase/supabase-js'` is still fine everywhere.
  - **A unit test checks the rules** with ESLint's Node API, on code at representative paths:
    - a page, an Action, a component and `src/actions/profile.ts` are flagged for `createClient`
    - `admin.ts`, the push sender and a test file are not
    - a page is flagged for `server/admin`, and `profile.ts` is not
    - a type import is not flagged
  - `npm run lint` passes with no change to any file in `src`, since nothing breaks the rules today.
  - Section 9.6's **Admin client** bullet names both rules and their exceptions.
- **Dependencies:** PROF-05, NOTIF-20.
- **Notes / edge cases:**
  - **The bug:**
    - `eslint.config.js` has two blocks for `src/**/*.{ts,astro}` that both set `no-restricted-imports`. In ESLint's flat config, when two blocks set the same rule for a file, the later one's settings replace the earlier one's. They don't add up.
    - NOTIF-20 added the `createClient` block on 2026-11-12, above PROF-05's secret-key block. So the secret-key block replaces it in every file but `profile.ts`, the one file the secret-key block skips.
    - So far nothing has slipped through. Only `admin.ts` and the push sender import `createClient`, and both are allowed to.
  - **Two ways to fix it:**
    - Put both restrictions in one `no-restricted-imports` entry, then add blocks after it for the exceptions, each repeating the rule with only the part that applies to it.
    - Or move one restriction to `@typescript-eslint/no-restricted-imports`, which is a separate rule, so the two can't replace each other. If so, check that it runs on `.astro` files too.
  - OPS-03 found this while checking that the `minimatch` update didn't change what ESLint reports.
  - Size: S, one developer, including the test.

#### OPS-05 · Keep the free production database awake

- **Role:** Technical owner · **Priority:** Must · **Phase:** 6
- **Story:** As a technical owner, I want the Worker to make a small query to the database every day, so that production can run on Supabase's free plan without being paused after a week with no activity (ADR-019).
- **Acceptance criteria:**
  - **Once a day, at 12:00 UTC,** the Worker's every-minute Cron Trigger also calls `public.keep_awake()` through the Data API. It uses the publishable key, so it needs no secret. No Cron Trigger is added, since the free Workers plan allows only 5 for each account.
  - **`keep_awake()` reads nothing.** It returns `true`, the `anon` role can run it, and it isn't `SECURITY DEFINER`.
  - **It runs whether or not push is set up.** The push sender already queries the database every minute, but only where the VAPID keys and the secret key are set.
  - **It runs in staging and production,** which are both on the free plan.
  - **It says how it went** in the Worker's logs: `{"keep_awake":"ok"}`, or `"failed"` with the HTTP status or the error. A failing ping shows up days before the project would pause. It never throws, so it can't stop the pushes.
  - **Tests:**
    - Unit: it's time to ping only at 12:00 UTC. The ping posts to `/rest/v1/rpc/keep_awake` with the publishable key, and reports a failed answer or a network error without throwing.
    - pgTAP: `anon` can run `keep_awake()` and gets `true`, and it isn't `SECURITY DEFINER`.
- **Dependencies:** NOTIF-20 (the Cron Trigger).
- **Notes / edge cases:**
  - Supabase pauses a free project after 7 days without activity, and doesn't say exactly what counts. A real query through the Data API is the surest sign of use.
  - **Daily, not weekly.** A weekly ping lands right at the edge of the 7 days, so one missed run would pause the project. Daily gives it 7 tries.
  - The Data API is public by design, so anyone with the publishable key can call `keep_awake()`. It reads and writes nothing, so that costs nothing.
  - If a project pauses anyway, an owner restores it from the Supabase dashboard. Until then, every page that reads data fails.
  - The ping can stay after production moves to Pro. It costs nothing.
  - Size: S.

#### INFO-02 · A Help page

- **Role:** Member or visitor · **Priority:** Should · **Phase:** 6
- **Story:** As a faculty member who's stuck, I want a Help link at the bottom of every page, so that I can read the FABA member guide or email someone who can help.
- **Acceptance criteria:**
  - **A Help link on every page:** the footer's links read **About · Privacy · Guidelines · Help**, with Help after Guidelines. Every page that uses the layout has it, signed in or not, the landing page included.
  - **The Help page, at `/help`,** has:
    - a sentence on what's there;
    - **the member guide:** a link that says it's a PDF and how big it is, such as **FABA member guide (PDF, 5 MB)**;
    - **email for more help:** a line saying to write if the guide doesn't answer the question, with a link to **alveyz@byui.edu** (`mailto:`, with the subject "FABA help"). The address is shown as text, so it can be copied on a computer with no mail app.
  - **The guide opens over FABA, not in place of it:** its link opens in a new tab (`target="_blank"`). On a phone where FABA is on the home screen (UI-31), the PDF then has a way to close, and FABA is still there underneath.
  - **Anyone can open Help,** signed in or not, since someone who can't sign in needs it most. Like About, it's prerendered (ADR-001), and `/help` joins the middleware's list of public pages.
  - **FABA serves the guide:** the PDF is at `/help/faba-member-guide.pdf`, from `public/help/`. Anyone can download it, like the rest of `public/`. `docs/guides/scripts/build-pdf.mjs` writes it there instead of to `docs/guides/`, so there's only one copy, and `docs/guides/README.md` says so.
  - **One place for the address:** `HELP_EMAIL` in `src/lib/contact.ts`, beside `BOARD_EMAIL`. The Help page reads it from there.
  - **The guide points to Help:** its Quick answers "Still stuck?" box says to tap **Help** at the bottom of any page, or to email the same address, and the PDF is rebuilt.
  - **Tests:**
    - The footer has Help on a signed-out page (the landing page) and a signed-in one (Discover), and it goes to `/help`.
    - Signed out, `/help` opens without a sign-in redirect.
    - The guide link answers 200 with `application/pdf`.
    - The email link is `mailto:alveyz@byui.edu?subject=FABA%20help`.
    - The axe checks pass on `/help`.
- **Dependencies:** INFO-01; the member guide in `docs/guides/`.
- **Notes / edge cases:**
  - **INFO-01 changes:** its first criterion lists the pages signed-out visitors can open. Help joins them.
  - **Not the board's contact.** `BOARD_EMAIL` is for urgent safety concerns, hidden activities and paused accounts, and stays as the board chooses (FND-05). Help is for using the app.
  - **The address is public.** Anyone can read it on `/help`, so it may get spam. If it does, a shared mailbox can take its place in `HELP_EMAIL`.
  - **The guide is about 5 MB,** a lot on a phone's data plan. The link gives the size so nobody is surprised. If it needs to be smaller, the screenshots can be saved at a lower JPEG quality.
  - **Anyone may read the guide.** Its pictures show made-up test members only (`docs/guides/README.md`).
  - Size: S.

### 6.10 Won't Have Yet

| ID    | Item                                               | Why not now                                                                             |
| ----- | -------------------------------------------------- | --------------------------------------------------------------------------------------- |
| WH-01 | Direct messages, group chat, threaded comments     | Heavy moderation burden; duplicates existing tools; one-way updates cover the core need |
| WH-02 | Payments, dues, ticketing                          | Financial and liability scope; not a FABA goal                                          |
| WH-03 | Public (signed-out) activity pages or a public API | Privacy; FABA is faculty-only                                                           |
| WH-04 | Native iOS or Android apps                         | A PWA is enough at this scale                                                           |
| WH-05 | Campus SSO, HR, or directory integration           | Explicit non-goal                                                                       |
| WH-06 | Following people, likes, ranked feeds              | Not a social network; avoids popularity dynamics                                        |
| WH-07 | Photo galleries and uploads                        | Storage, moderation, and privacy cost. Revisit in Phase 6                               |
| WH-08 | Free-form hashtags                                 | Taxonomy sprawl. Use curated categories and tags                                        |
| WH-09 | Rideshare or carpool coordination                  | Liability. Organizers can mention it in descriptions                                    |

---

## 7. Mobile-first UX design

### 7.1 Principles in practice

- **Content first, no splash.** Pages are server-rendered with real content in the first response. There is no client-side "app shell" that loads data after a spinner.
- **The thumb zone owns the actions.** Primary actions (RSVP, Post, Save) live in a sticky bar at the bottom. Navigation is at the bottom. Destructive actions sit far from primary ones.
- **One primary action per screen.** Everything else goes into an overflow menu or **More options** (progressive disclosure).
- **Forms ask for the minimum.** Five required fields to post an activity. Every optional field is collapsed.
- **Shareable, back-button-safe URLs.** Filters, search, and tabs live in the URL.
- **Informal, warm voice.** Sentence case, verbs on buttons ("I'm in", "Post activity"), friendly empty states, and no bureaucratic language.

### 7.2 Tap budget

These targets are acceptance criteria for UX reviews.

| Task                                          | Target                                          |
| --------------------------------------------- | ----------------------------------------------- |
| See upcoming activities after opening the app | 0 taps                                          |
| RSVP from the feed                            | 1 tap                                           |
| Open an activity                              | 1 tap                                           |
| Change or withdraw an RSVP                    | 2 taps                                          |
| Apply a common filter                         | 1 tap                                           |
| Post a new activity                           | about 6 taps plus typing, in 60 seconds or less |
| Reach the activity behind a new notification  | 2 taps                                          |
| Cancel my activity                            | 3 taps                                          |
| Report something                              | 3 taps                                          |

### 7.3 Primary navigation

A **bottom navigation bar** on phones. It grows by phase, but never past 5 items.

| Phase       | Items                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 1           | **Discover** · **＋ Post** · **Me**                                                                                                   |
| 2           | **Discover** · **Plans** · **＋ Post** · **Alerts** (badge) · **Me**                                                                  |
| 3 and later | Same 5 items. **Discover** gains a segmented control, **Activities \| Groups**. Leagues live inside Groups, and are on hold (ADR-018) |

- The center **＋** is visually prominent. It is the only filled button in the bar.
- **Discover**'s tile shows the FABA logo in greyscale, darkened so it's at least 4.1:1 on the current tab's light blue tile, where the other items have line icons (UI-28).
- The **Alerts** badge shows the unread count (displayed as "9+" above 9).
- The top app bar is minimal: the FABA mark and wordmark (which return to Home), the motto "Bringing faculty together!" beside them (UI-08), and a **search** icon. Detail pages show **Back** and an overflow (⋯) menu.
- Moderators get a **Moderation** entry inside **Me**, not in the bottom bar.
- **Me** (UI-11) is a profile card, with the member's photo large and round, their name, department, bio and interests, **Edit profile** and **See my profile**. Under it, the settings are rows with icons, then the calendar feed in its own card, then how to add FABA to the home screen, with a sheet of steps for iPhone and for Android (UI-31), and **Delete account** at the bottom.
- **Groups** (Phase 3, GRP-01): a list of groups that aren't archived, by name, each a card (UI-10) with its banner across the top, or its category's tint and icon, then its name, its category, how many members it has, whether anyone can join, and the start of its description. Badges say **You're in** or **Requested**, and **League** while leagues are on (ADR-018). **Start a group** at the top opens a form with the name, category, description and who can join (anyone, or people the organizers approve). The new group's page is at `/groups/<slug>`, an address made from its name, and says "You started this group". There's no limit on how many groups a member starts (GRP-06). Each group shows how many active members it has (GRP-02). Its page has **Join** for an open group, or **Request to join** for an approval group, which tells its organizers in Alerts ("Dana Smith asked to join") and leaves the member waiting until an organizer approves them (GRP-05). Its members and moderators see who's in it on its page, after what's coming up, and its organizers approve, set roles and remove people from **Manage members** (UI-23). **Withdraw request** takes the request back, and **Leave group** is there for every member but the owner, who hands the group on first. The page lists the group's activities that are coming up, and its organizers have **Post an activity**, which opens Create with the group chosen (GRP-03). Its **Updates** come last, newest first, for its members: the organizers' one-way posts, up to 500 characters and 3 a day, which every member gets in Alerts. Each has **Report**, and moderators hide them as they do an activity's (GRP-04). They're kept in `activity_updates`, each row belonging to an activity or a group. The member count opens the group's **Members**, for its members and moderators: its owner, then its organizers, then everyone else (GRP-05). Its organizers see how many are asking to join, and **Approve** or **Decline** each, quietly for a decline. An approved member hears "You're in the group" in Alerts, and a join request in Alerts opens Members. Organizers **Remove** members, and the owner also removes organizers and makes members organizers and back. The owner can't be removed or step down: **Hand on this group** picks one of its members as the new owner, who hears "You own this group now", and the old owner stays on as an organizer, free to leave. A moderator can hand on any group, such as one whose owner left FABA, with a reason that goes to the audit log as `transfer_group`.

### 7.4 Home (Discover)

```text
+------------------------------------+
| FABA                          [Q]  |  <- search icon
+------------------------------------+
| [ ACTIVITIES ]  [  GROUPS  ]       |
| See what your fellow faculty are   |  <- what the page is for (UI-24)
| up to, get involved, and have some |
| fun!                               |
| [Category v] [Date v]              |  <- the only filters (UI-09)
|                                    |
| TODAY . TUE, OCT 21                |
| +--------------------------------+ |
| | [dice] Board game night  * NEW | |
| | 7:00 PM . Taylor 120           | |
| | (o)(o)(o) 8 going    [I'm in]  | |
| +--------------------------------+ |
| TOMORROW                           |
| +--------------------------------+ |
| | [ball] Lunch pickleball   FULL | |
| | 12:10 PM . Hart courts         | |
| +--------------------------------+ |
|          [ Show more ]             |
+------------------------------------+
| Discover  Plans  [ + ]  Alerts  Me |
+------------------------------------+
```

- A sentence under the tabs says what the page is for (UI-24). **Your next plan**, which repeated the next thing the member was going to, came off on 2026-11-17. That activity is in the feed, and first on Plans.
- Day headers ("Today", "Tomorrow", "Sat, Oct 25") make scanning fast.
- **NEW** marks activities created since the member's previous visit (Phase 2). This replaces notifying everyone about every new activity. A visit ends after 30 minutes away from Home, so the markers stay while the member browses and are gone when they come back later. A first visit marks nothing, and neither do the member's own activities. It's the last of a card's statuses, after Cancelled, Full and Board activity.
- **Show more** is a button, not infinite scroll. It keeps the footer reachable and works better with screen readers.
- Members based "Elsewhere / online" see **Online** chips first, and online activities are ordered first within each day.

### 7.5 Activity cards

| Element        | Rule                                                                                                                                                                                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date badge     | The month over the day, in white in the display face, at the top of a FABA blue column at the card's right, as tall as the card (UI-17)                                                                                                                  |
| Picture        | Under the title, at the left (UI-17). The cover's small copy (MEDIA-01), or the category's line icon on a tint of its color. Its label is the category's name                                                                                            |
| Category color | The picture's tint. UI-14 replaced the stripe down the left edge. Color is never the only signal                                                                                                                                                         |
| Title          | Up to 2 lines, in the display face in capitals (UI-14), truncated with an ellipsis                                                                                                                                                                       |
| When           | Beside the picture, in bigger text with no icon (UI-17). Relative for the next 6 days ("Tomorrow 6:30 PM", "Sat 7:00 AM"), absolute after that ("Nov 3, 6:30 PM"). Never cut off, and a line break only between the day and the time                     |
| Where          | Under the time, in bigger text with no icon (UI-17). Short place text or "Online". At most 1 line, ending with an ellipsis                                                                                                                               |
| Social proof   | Just the count, such as "8 going", at the bottom right of the white part (UI-17). Faces and "+3 guests" appear only in details                                                                                                                           |
| Status         | One badge at most, in priority order: Cancelled → Full → Board activity → New                                                                                                                                                                            |
| Action         | At the bottom of the blue column, 44 px tall (UI-17): **I'm in** as a white button, or **✓ Going** or **Maybe** in white. Cancelled, Full, On waitlist and You're hosting show there instead, in white. The whole card (except the button) opens details |

- **Layout** (UI-17, `mockups/activity_card.png`): white paper with the title across the top, the picture under it with the time and place beside it, and the going count at the bottom right, then a FABA blue column at the right with the date at the top and the member's answer at the bottom. A card is laid out for its own width: narrower than 24rem, the title, picture, text and date are a little smaller. (UI-03's layout put the date and picture at the left and I'm in along the bottom.)

### 7.6 Activity details

```text
+------------------------------------+
| <  Back                     [...]  |  <- Share, Mute, Report
+------------------------------------+
| Sunrise hike up the R              |  <- on cream paper (UI-26)
| Group: Trail Runners               |
|                                    |
| DATE AND TIME      Add to calendar |
| Sat, Oct 25 . 7:00-9:30 AM         |
|                                    |
| LOCATION              Open in Maps |
| R Mountain trailhead               |
|                                    |
| HOST                               |
| (o) Dana Smith                     |
|     Biology                        |
|                                    |
| DETAILS                            |
| Easy pace, about 3 miles round     |
| trip. Bring water and a headlamp.  |
|                                    |
| FOR ATTENDEES                      |
| [lock] Exact location shared with  |
| attendees after you RSVP.          |
|                                    |
| WHO'S GOING     [Manage attendees] |
| 12 going . 2 maybe                 |
| (o) Dana Smith  Organizer          |
| (o) Lee Park, History              |
| ...                                |
|                                    |
| CATEGORY                           |
| ([mtn] Outdoors)                   |
|                                    |
| UPDATES                            |
| Dana, 2h ago: Parking is at the... |
+------------------------------------+
|                      [  I'm in  ]  |  <- sticky action bar
+------------------------------------+
```

- The order of information follows the questions people ask: **what → when → where → who → details**. (Since UI-21, the details come before the list of who's going, and the host stays in the card.)
- **At a glance** (UI-05): when, where, who's going and the host are rows in one card, each with an icon (the host's with their avatar). **Add to calendar** and **Open in Maps** sit on their own lines under the time and the place. The category is a chip with its icon above the title. The details, **For attendees**, **Updates** and **Questions and comments** follow, each under a heading. (UI-21: the time and place are 1.25rem text with no icons, **Add to calendar** and **Open in Maps** are quiet words in the darker FABA blue at the right of their rows, and everyone going is listed on the page under **Who's going**, after the details. **Manage attendees** opens a sheet with the attendee list tools and co-organizers, for those who can manage them.) (UI-26 replaced the card on 2026-11-17: each fact is under a plain heading of its own, one after another, on cream paper, with the category in its own part after who's going.)
- **Maps >** opens the platform maps app with the place text as the query. There is no embedded map, which saves JavaScript, data, and privacy.
- **Cal >** is **Add to calendar** (ACT-08), beside the time as **Maps** is beside the place, so it's there for organizers too, whose sticky bar is full. It opens a sheet with **Download for Apple Calendar or Outlook** (the `.ics` in section 8.13) and **Open in Google Calendar**, and says the calendar's copy won't change if the activity does. It's hidden once the activity is over.
- **Organizer view:** the sticky bar shows **Edit** and **Post update** instead of RSVP. Their own RSVP state shows as "You're hosting".
- **For attendees** (ACT-09): shown only when the organizer added details. The organizer, members going and moderators see the details, and everyone else sees the note. After **I'm in**, the details replace the note without reloading, and the note comes back after **Maybe** or **Can't make it**.
- **Cancelled:** a full-width banner at the top ("Cancelled: _reason_"). RSVP is disabled. **Add to calendar** is hidden.
- **Group** (GRP-03): an activity posted under a group names it under the category, linked to the group, and adds "Group members only" when it's for them. Create has a **Group** choice, with **Everyone** (the default) or **Group members only**, only for members who organize a group. RLS keeps a members-only activity, its RSVPs, updates and details out of every list, search and page for anyone outside the group, and it's never announced to everyone. (Since UI-26, on 2026-11-17, it's "Group:" and the group's name, under the title.)
- **Board activity** (MOD-07): a "FABA board activity" badge under the category, and "Board activity" on its cards unless they say Cancelled or Full. An admin who organizes the activity has **Mark as board activity** (or **Not a board activity**) in the ⋯ menu. While a board activity is coming up and not yet announced, the menu also has **Announce to every member**, which asks first in a sheet. The sheet says it can't be taken back, and warns when the board has already sent 2 or more announcements in the last 30 days. Afterwards the admin sees "Announced 2h ago". (Since UI-26, the badge is under the title.)

### 7.7 Create-activity flow

```text
+------------------------------------+
| New activity                       |
+------------------------------------+
| What are you doing?                |
| [ e.g., Mountain biking, Disc golf]|
|                                    |
| When?                              |
| [[cal] Sat, Oct 25 |[clk] 7:00 AM] |
|                                    |
| Where?                             |
| [[pin] e.g., Hidden Valley Park  ] |
|                                    |
| Category                           |
| (v Outdoors)(Sports & Fitness)     |
| (Games)(Food & Socials) ...        |
|                                    |
| Details (optional)                 |
| [ Add anything helpful, such as  ] |
|                                    |
| Picture (optional)                 |
| [ Choose file ]  [ Describe it   ] |
|                                    |
| More options v                     |
|                                    |
| [ Cancel ]  [   Post activity   ]  |
+------------------------------------+
| Discover  Plans  [ + ]  Alerts  Me |  <- Post is current (UI-06)
+------------------------------------+
```

- **One screen, not a wizard.** Wizards add taps and hide context. The form is short enough to scroll.
- **Warm** (UI-25): the form is on a piece of warm paper (`mockups/new_activity_warm.png`), on the solid grey every page has, with a 2 px orange edge, and New activity's heading is white on a deeper orange, `#B8481A`, at 5.3:1 (UI-32, `mockups/new_activity_border.png`). Warm colors make posting feel exciting. (Its orange gradient gave way to the solid grey with UI-29, on 2026-11-18.) Edit activity is warm too, for its organizer, since it's the same form, and **＋ Post** in the bottom bar is orange to match.
- **Clear sections** (UI-06): each part is under a bold question, with no grey boxes. Text fields are full width with an example in them. The date and start time share one box with their icons, side by side, stacking under 360 px. There are no date shortcuts (UI-13): the browser's own calendar and time picker are all **When?** needs. The categories are chips, each a radio button underneath. **Cancel** and **Post activity** end the form, and the bottom bar stays, with **＋ Post** as the current item. **Edit activity** uses the same layout, with **Save changes**.
- **More options**, by phase:
  - **Phase 1:** end time, cost note, time zone.
  - **Phase 2:** spots (capacity), guests welcome, tags, details for attendees only.
  - **Phase 3:** repeats, group and visibility, co-organizers.
- **Smart defaults:**
  - Time defaults to the next round half hour after now, plus 1 day.
  - Category is preselected from the active Home filter.
  - The Online toggle swaps the place field for a link field.
- **Inputs:** native `<input type="date">` and `<input type="time">`. They are fast, accessible, and familiar on mobile.
- **Picture** (MEDIA-02): an optional cover, after Details, with its description, which is needed only once a picture is chosen. It's shrunk on the device, and saved as the cover when the activity is posted. A series shows it on every date. A picture that won't do comes back with the reason before anything is posted, and the form asks for it again, since a browser can't keep a chosen file.
- **After posting:** redirect to the activity with a "Posted!" toast and a **Share** prompt. The organizer is automatically going.
- **Local draft:** text typed into the form is kept in browser storage until it is posted or discarded. Details for attendees are left out, since they're often a home address and the computer may be shared.

### 7.8 RSVP interaction

- **One tap** flips **I'm in** to **✓ Going** instantly (optimistic). The going count and avatar row update, and a toast says "You're going · Undo" (5 seconds, announced through `role="status"`).
- **Second tap** on **✓ Going** opens a bottom sheet (a native `<dialog>`) with these options:
  - **Going** (selected).
  - **Maybe** (Phase 2).
  - **Can't make it**.
  - **Guests** stepper (Phase 2, when allowed).
  - **Mute updates** (Phase 2).
- **Full** (Phase 2): the button is disabled and reads **Full**. In Phase 3 it reads **Join waitlist**, and the sheet shows the member's position.
- **The server is the source of truth.** If the server rejects the RSVP (for example, it just filled), the UI reverts and explains in plain words.
- **No-JS fallback:** a standard `<form method="post">` and a redirect back to the same scroll position (using a URL fragment anchor).

### 7.9 Notification center (Phase 2)

- **Layout:** a reverse-chronological list grouped as **New** (unread) and **Earlier**. **All | Unread** at the top shows every alert or only the new ones (`?show=unread`).
- **Cards** (UI-07, UI-15, UI-16, UI-20): each alert is a piece of white paper, with square corners and a shadow, and three lines: the activity's or group's name in the display face in capitals, the sentence that says what happened (which wraps as far as it needs), and the relative time. There's no icon or chevron. Screen readers hear the sentence first, after "Unread", and the name is drawn above it. The cards stay straight and close together. On hover, the name is underlined.
- **Unread treatment** (UI-15): light-blue paper and a dot before the name, not color alone. The dot is drawn as a border, so it still shows in high contrast, where the paper gives way to a plain border.
- **Tapping a row** marks it read and opens the target. A long press or the overflow menu offers **Mute this activity**.
- **Mark all read** is a text button at the top right.
- **Removing** (NOTIF-21): an × at each card's top right removes it, and **Clear**, at the right of the **Earlier** heading, removes every alert that's been read. Removing a new one marks it read. The list comes back at the alert that took the removed one's place. A removed alert is hidden, not deleted, and shows again only if it comes back as new.
- **Copy examples:**
  - "**Board game night** moved to **7:30 PM**, Fri (was 7:00)"
  - "**Sunrise hike** was cancelled: _weather_"
  - "**Dana** posted an update in **Sunrise hike**"
  - "**Board game night**: details for attendees changed", which never shows the details
  - "3 new people are going" to **Pickleball**, for its organizer
  - "You're going on Fri, Dec 4, 7:00 PM" for **Board game night**, which is already read, under **Earlier**
  - "Reminder: **Lunch pickleball** today at 12:10 PM, Hart courts"
- **Empty state:** "You're all caught up. We'll let you know when plans change."

### 7.10 Search and filters

- **Search** (Phase 2): the search icon opens a dedicated `/search` view with an autofocused input, recent searches (stored on the device), and popular categories. Submitting runs the search and shows results as standard cards with the same filters.
- **Filters** (UI-09): just two buttons, **Category** and **Date**, side by side. Each names what's chosen ("Category: Outdoors", "Date: This weekend") and opens a panel that drops down over the feed. They're disclosures, so they open without JavaScript, and they close with Escape or a tap elsewhere.
  - **Category** has a chip for each category, with its icon.
  - **Date** has **Any time**, **Today**, **This week** and **This weekend**, then **Pick dates** with From and To.
  - The choices are links (`?when=weekend&cat=outdoors`, `?from=2026-11-20&to=2026-11-22`), so a filter can be shared. A chosen one is FABA blue with a check.
- **Combining filters:** a category and dates combine with AND. **Clear filters** shows whenever a filter is on.
- **Out of the way on Discover** (UI-36): the filters are hidden behind **Filters**, quiet words with a caret at the right, on the line of the first day's heading. Tapping it shows **Category** and **Date** with **Filters** at their right, and **Clear filters** and **Follow** on the next line when a filter is on. The row starts shown when a filter is on. Without JavaScript it's always shown, and Search always shows it.
- **Removed** (UI-09): the row of date pills (UI-04), and More filters' **Has spots left** and tags (SRCH-03). Older links with `?spots=` or `?tag=` ignore them.

### 7.11 Empty states

| Where                             | Message                                                      | Action                           |
| --------------------------------- | ------------------------------------------------------------ | -------------------------------- |
| Home, nothing upcoming            | "It's quiet right now. Be the one who gets people together." | **Post an activity**             |
| Filter or search, no results      | "Nothing matches _pickleball this weekend_."                 | **Clear filters** · **Post one** |
| Plans, nothing upcoming           | "No plans yet. Find something fun."                          | **Browse activities**            |
| Alerts                            | "You're all caught up."                                      | —                                |
| Attendee list, only the organizer | "Be the first to join Dana."                                 | **I'm in**                       |
| Groups (Phase 3)                  | "No groups yet. Start one around something you love."        | **Start a group**                |
| Moderation queue                  | "No open reports. Nice."                                     | —                                |

### 7.12 Loading states

- **First load:** server-rendered HTML with content. There are no skeletons on the first paint.
- **Navigations:** Astro link prefetch on tap and viewport for primary links, and CSS cross-document view transitions for a smooth, app-like feel with zero JavaScript.
- **Buttons:** show an inline spinner and disable themselves while submitting, which prevents double posts. The label remains visible.
- **Partial content** ("Show more", unread badge): skeleton rows sized like the real content, so the page does not shift.
- **Pictures** (UI-27): cards' pictures and faces load as they scroll into view. On a phone, an activity's cover and a group's banner are a medium copy of the whole picture, at most 1080 px on its longest side (MEDIA-03, MEDIA-05), not the full photo. A browser keeps a picture for 5 minutes, then asks again and hears "not changed" when its copy is current. A cover or banner whose width and height were kept has its shape's space before it loads, so the page doesn't move (MEDIA-04).
- **Slow responses:** if an action takes longer than 3 seconds, show "Still working…". After 10 seconds, show a retry option.

### 7.13 Error states

| Type                                            | Treatment                                                                                                                           |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Field validation                                | Inline under the field, linked with `aria-describedby`. Focus moves to the first invalid field. Values the member typed are kept    |
| Action conflict (for example, "Just filled up") | Toast plus UI revert, in plain language                                                                                             |
| Offline                                         | A slim banner: "You're offline. We'll keep what you typed." Forms are disabled, and browsing cached pages still works (Phase 3 PWA) |
| 403 or hidden                                   | "This activity isn't available." with a link to Home. It never reveals whether the activity exists                                  |
| 404                                             | A friendly not-found page with a link to Discover                                                                                   |
| 500                                             | "Something went wrong on our side (ref `7F3K2Q`)." with **Try again**. The ref ties to logs                                         |
| Session expired                                 | Silently redirect to sign-in with `next`, and return the member to the same page                                                    |
| Rate limited                                    | "You're doing that a lot. Try again in a few minutes."                                                                              |

### 7.14 Accessibility (target: WCAG 2.2 AA)

- **Structure:** semantic HTML first: landmarks (`header`, `nav`, `main`), one `h1` per page, real `<button>` and `<a>` elements, and a visible "Skip to content" link.
- **Contrast:** text at least 4.5:1 and UI components at least 3:1, checked in both light and dark themes, by the axe checks in each (UI-33). Status is never conveyed by color alone.
- **Text scaling:** the layout supports text scaled to 200% and the OS large-text setting, with no horizontal scrolling at 320 px wide.
- **Focus:** visible focus rings on every interactive element. Bottom sheets use native `<dialog>` with focus containment and return focus to the opening control.
- **Announcements:** toasts and RSVP state changes are announced with `role="status"`. Errors use `role="alert"` sparingly.
- **Motion:** honor `prefers-reduced-motion` (no view transitions, no animated counters).
- **Forms:** every input has a visible `<label>`, correct `autocomplete` and `inputmode` values, and native date and time pickers.
- **Testing:** automated axe checks in CI, plus a manual VoiceOver (iOS) and TalkBack (Android) pass before each phase release.

### 7.15 Touch targets and one-handed use

- **Size:** every tap target is at least **44 × 44 px**, with at least 8 px between adjacent targets. Card RSVP buttons are 44 px tall even when they look smaller.
- **Placement:** primary actions sit in the bottom third of the screen: the sticky action bar, bottom navigation, and bottom sheets. There are no essential controls in the top corners, except **Back**.
- **Gestures:** no gestures are required. Swipes (for example, swipe to mark read) are optional shortcuts with visible equivalents.
- **Typing:** inputs use the right keyboard (`inputmode="url"` for links), and the form scrolls the focused field above the keyboard.
- **Forms** (UI-12): one style in the layout gives every form full-width fields, 48 px tall, with 16 px text so iOS doesn't zoom in, bold questions, no grey boxes, short choices as chips (`.choices`) and long ones as rows (`.rows`). A form ends with **Cancel** beside its main action (`.form-actions`). Buttons are as tall as a field: the main action FABA blue, others outlined (`.secondary`), and what removes or deletes outlined in red (`.danger`).
- **Links on their own** (UI-12) look like outlined buttons (`a.button`) but stay links. Links inside a sentence, the footer's links, and Back keep their own look.

### 7.16 Responsive behavior on larger screens

| Width                                  | Layout                                                                                                                                                                                                                                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Under 640 px (phones)                  | Single column, bottom navigation, sticky action bars, bottom sheets                                                                                                                                                                                                                                          |
| 640 to 1023 px (large phones, tablets) | Single centered column (max 640 px). Bottom navigation stays. Sheets become centered dialogs                                                                                                                                                                                                                 |
| 1024 px and up (laptops)               | The top app bar holds navigation links and a **Post activity** button. Discover uses a 2-column layout: a filter sidebar (left) and the feed (max 720 px). Detail pages use a 2-column layout: details (left) and an attendee and updates rail (right). The sticky action bar becomes an inline button group |

The same HTML serves all widths. CSS (container queries and media queries) handles the layout, and there is no separate desktop app.

### 7.17 Visual and content style

- **Fonts:** a system font stack for text. One self-hosted display face, Anton (SIL Open Font License, 18 KB for Latin), is for headings, card titles, tabs, filter labels, badges and the bottom bar's labels, in capitals by CSS (UI-14). Headings and card titles start each word with a capital instead (UI-30). It's preloaded, with fallbacks sized to it, and no font service is used.
- **Look:** cut paper (UI-14, `mockups/discover_collage.webp`), with square pieces (UI-16) on a solid, nearly white grey, `#F4F6F8`, that fills at least the screen (UI-29). (UI-16's torn-paper photo came off on 2026-11-17, for a flat gray-blue and then a blue gradient. UI-29 replaced the gradient on 2026-11-18, since a designer advised that saturated gradients can tire older adults' eyes.) Every corner is square, like the paper, except faces, which stay round. New and Edit activity are warm: their form is on warm paper with a thin orange edge, so posting feels exciting, and **＋ Post** is orange to match (UI-25, UI-32). New activity's heading is white on a deeper orange. An activity's, a group's and a member's page, Post an update, Report and Edit profile have their content on a piece of cream paper instead of straight on the page, and read top to bottom: each fact under a plain heading, all the same size, in 17 px text with room between the parts, and forms that ask a few clear questions (UI-26). FABA blue is `#006CC2` (UI-29), and a tab that isn't current is white with FABA blue words. **Back** is navy, and a look test measures text straight on the page, as the accessibility checks do. Each page's content sits straight on the page, and cards, tabs and page headings are pieces of paper. Discover, Plans, Alerts and Me have no banner, since the bottom bar shows which page it is: their headings are for screen readers only (UI-18). Instead, Discover, Groups, Plans and Alerts start with a short sentence that says what the page is for, in plain dark text with no shadow (UI-24, UI-29). **Search** is a magnifying glass at the right of the header's strip, on every page with the bottom bar (UI-19). Buttons are square, in the display face in capitals like the tabs, while quiet words such as **Add to calendar** stay in the system font (UI-22). Each piece has square corners and a shadow, deeper for the logo strip and the footer. A few things tilt, by 2 degrees at most. Text on the page is at least 5:1, links are the darker FABA blue, and in high-contrast mode the shadows give way to plain borders. Headings and card titles start each word with a capital, by CSS, instead of being in all capitals, while buttons, tabs and the bottom bar keep theirs (UI-30, 2026-11-19).
- **Themes:** light and dark mode follow the OS setting (UI-33, 2026-11-19), unless a member chooses Light or Dark on Me, which that device keeps in a cookie (UI-34). In the dark, the page is `#0F141B`, cards `#1E2631`, cream paper `#171D26` and warm paper `#221B16`. Orange stays as it is, FABA blue `#0A74CF` is behind white words, and blue words are a lighter `#6DB3FF`. Colors are tokens by their job, such as `--blue-text` and `--danger`, so each theme sets them in one place.
- **Color:** a warm primary color and a distinct, accessible color plus icon for each category.
- **Icons:** an inline SVG sprite, without an icon font.
- **Voice:** first-name friendly and inclusive. Avoid official-sounding language. The footer on every page reads: _"FABA is an informal faculty social space, not an official BYU-Idaho communication channel."_

---

## 8. Functional requirements

Requirements use "must" for required behavior. **P** is the phase in which a requirement is introduced. Story IDs in the Source column point to Section 6.

### 8.1 Authentication

| ID        | Requirement                                                                                                                                                                                                             | P   | Source  |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-AUTH-1 | The system must authenticate users only through Google OAuth via Supabase Auth, using the PKCE flow and the `openid email profile` scopes. Email/password and magic links must be disabled in staging and production    | 1   | AUTH-01 |
| FR-AUTH-2 | The system must reject account creation for any email not exactly `@byui.edu` (case-insensitive) using the before-user-created hook, and must re-check the domain and `email_verified` at the OAuth callback and in RLS | 1   | AUTH-02 |
| FR-AUTH-3 | Sessions must be stored in `HttpOnly`, `Secure`, `SameSite=Lax` cookies, refreshed in middleware, and verified with `getClaims()` on every protected request                                                            | 1   | AUTH-03 |
| FR-AUTH-4 | Logout must be a POST request that clears the session server-side and client-side                                                                                                                                       | 1   | AUTH-03 |
| FR-AUTH-5 | Every protected route must redirect signed-out users to sign-in with a validated relative `next` path                                                                                                                   | 1   | AUTH-04 |
| FR-AUTH-6 | Accounts must be keyed by the Supabase user ID. The private email must sync from the verified identity on each sign-in, and loss of the `byui.edu` domain must make the account ineligible                              | 1   | AUTH-05 |
| FR-AUTH-7 | Suspended and ineligible accounts must be blocked in middleware and denied by RLS                                                                                                                                       | 1   | MOD-04  |
| FR-AUTH-8 | Members must be able to sign out of all devices                                                                                                                                                                         | 2   | AUTH-03 |

### 8.2 Profiles and privacy

| ID        | Requirement                                                                                                                                                                            | P   | Source  |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-PROF-1 | A profile must be created automatically when an auth user is created, prefilled with the Google name and avatar                                                                        | 1   | PROF-01 |
| FR-PROF-2 | Members must accept the current guidelines version before accessing protected pages                                                                                                    | 1   | PROF-01 |
| FR-PROF-3 | Members must be able to edit their display name, avatar choice, department, bio, interests, "based in", and faculty type. They must not be able to modify their role, status, or email | 1   | PROF-02 |
| FR-PROF-4 | Email must be hidden from other members by default and shown only on opt-in. Moderators and admins can always see it                                                                   | 1   | PROF-04 |
| FR-PROF-5 | Faculty type, "based in", and RSVP history must never be shown to other members                                                                                                        | 1   | PROF-03 |
| FR-PROF-6 | Members must be able to delete their account. The system must anonymize past content and delete personal data                                                                          | 1   | PROF-05 |
| FR-PROF-7 | No profile or activity data may be visible to signed-out visitors, and the app must send `noindex`                                                                                     | 1   | INFO-01 |

### 8.3 Activities

| ID        | Requirement                                                                                                                                                          | P   | Source                   |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------------------------ |
| FR-ACT-1  | Members must be able to create activities with a title, start time, place or online link, and category. Description, end time, cost note, and time zone are optional | 1   | ACT-03                   |
| FR-ACT-2  | Activities must be published immediately, with no approval step                                                                                                      | 1   | ACT-03                   |
| FR-ACT-3  | Organizers must be able to edit, cancel (with an optional reason), and restore (before the start) their activities. Hard delete is reserved for admins               | 1   | ACT-04, ACT-05           |
| FR-ACT-4  | Past activities must allow description edits only                                                                                                                    | 1   | ACT-04                   |
| FR-ACT-5  | A member must be limited to 10 new activities per 24 hours                                                                                                           | 1   | ACT-03                   |
| FR-ACT-6  | The feed must list upcoming, published, non-hidden activities in chronological order with cursor pagination                                                          | 1   | ACT-01                   |
| FR-ACT-7  | Organizers must be able to set capacity, allow guests (with a maximum per RSVP), and add attendee-only private details                                               | 2   | RSVP-04, RSVP-06, ACT-09 |
| FR-ACT-8  | Organizers must be able to post one-way updates to attendees                                                                                                         | 2   | NOTIF-04                 |
| FR-ACT-9  | Organizers must be able to duplicate a past activity                                                                                                                 | 2   | ACT-07                   |
| FR-ACT-10 | Organizers must be able to add up to 3 co-organizers with equal edit rights                                                                                          | 3   | ACT-10                   |
| FR-ACT-11 | Activities must support "everyone" or "group members only" visibility                                                                                                | 3   | GRP-03                   |
| FR-ACT-12 | Organizers must be able to remove an attendee, and export attendee names as CSV                                                                                      | 3   | RSVP-09                  |

### 8.4 Categories and tags

| ID       | Requirement                                                                                                                                                      | P   | Source  |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-CAT-1 | Every activity must have exactly one category from a curated list (initially 10)                                                                                 | 1   | ACT-03  |
| FR-CAT-2 | Categories must have a slug, a name, an icon, a color token, a sort order, and an active flag. Inactive categories remain on old activities but cannot be chosen | 1   | —       |
| FR-CAT-3 | Activities may have 0 to 3 curated tags (Family-friendly, Beginner-friendly, Accessible, Free, and so on)                                                        | 2   | SRCH-03 |
| FR-CAT-4 | Admins must be able to manage categories and tags in the UI                                                                                                      | 3   | MOD-08  |
| FR-CAT-5 | Free-form tags are not supported                                                                                                                                 | —   | WH-08   |

### 8.5 RSVPs

| ID        | Requirement                                                                                                                                               | P   | Source             |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------------------ |
| FR-RSVP-1 | A member must have at most one RSVP per activity, with status `going` or `not_going`                                                                      | 1   | RSVP-01            |
| FR-RSVP-2 | All RSVP writes must go through one database function that enforces activity state (not cancelled, hidden, or past) and, later, capacity and the waitlist | 1   | RSVP-01            |
| FR-RSVP-3 | The organizer must automatically be going and must not be able to withdraw                                                                                | 1   | RSVP-02            |
| FR-RSVP-4 | Going lists must be visible to members. `not_going` responses must be visible only to their owner                                                         | 1   | RSVP-03            |
| FR-RSVP-5 | The system must support `maybe`, a guest count, and capacity enforcement that is safe under concurrency                                                   | 2   | RSVP-04 to RSVP-06 |
| FR-RSVP-6 | Members must have a Plans view (going, organizing, past)                                                                                                  | 2   | RSVP-08            |
| FR-RSVP-7 | The system must support a first-in, first-out waitlist with atomic auto-promotion until 1 hour before the start                                           | 3   | RSVP-07            |
| FR-RSVP-8 | Members must be able to RSVP to all upcoming occurrences of a series                                                                                      | 3   | REC-04             |

### 8.6 Recurring activities

| ID       | Requirement                                                                                                                                                 | P   | Source         |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | -------------- |
| FR-REC-1 | Organizers must be able to create series: weekly, every 2 weeks, or monthly (by date or nth weekday), ending on a date or rolling (with a 12-month maximum) | 3   | REC-01         |
| FR-REC-2 | Occurrences must be materialized as activities up to 8 weeks ahead, with a daily top-up job, and generated in the series' time zone                         | 3   | REC-01         |
| FR-REC-3 | Editing must support "just this date" and "this and future dates". Cancelling one date must not affect the series                                           | 3   | REC-02, REC-03 |

### 8.7 Groups and leagues

| ID        | Requirement                                                                                                                        | P   | Source           |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------- | --- | ---------------- |
| FR-GRP-1  | Members must be able to create groups (open or approval) and become their owner                                                    | 3   | GRP-01           |
| FR-GRP-2  | Members must be able to join, request to join, and leave groups. Organizers approve or remove members                              | 3   | GRP-02, GRP-05   |
| FR-GRP-3  | Groups must support organizer roles, ownership transfer, one-way updates, and auto-archiving after 6 months of inactivity          | 3   | GRP-04, GRP-05   |
| FR-LEAG-1 | Leagues must be groups with seasons, registration (player or free agent), and team or individual-ladder formats                    | 4   | LEAG-01, LEAG-02 |
| FR-LEAG-2 | Organizers must be able to manage teams, captains, and rosters                                                                     | 4   | LEAG-03          |
| FR-LEAG-3 | Games must be activities linked to a home and away team. Round-robin generation must be supported                                  | 4   | LEAG-04          |
| FR-LEAG-4 | Scores must be reported by a captain and confirmed by the opponent or organizer. Standings must be computed from confirmed results | 4   | LEAG-05          |

### 8.8 Notifications

| ID       | Requirement                                                                                                                                              | P   | Source   |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | -------- |
| FR-NOT-1 | The system must store one notification row per recipient with a type, payload snapshot, target, `dedupe_key`, `created_at`, and `read_at`                | 2   | NOTIF-01 |
| FR-NOT-2 | Notifications must be created in the same database transaction as the triggering change, by database functions only. Clients cannot insert notifications | 2   | NOTIF-02 |
| FR-NOT-3 | The system must provide an unread count, mark read, and mark all read                                                                                    | 2   | NOTIF-01 |
| FR-NOT-4 | Members must be able to mute an activity. Cancellations bypass mute                                                                                      | 2   | NOTIF-08 |
| FR-NOT-5 | Notifications older than 90 days must be purged                                                                                                          | 2   | NOTIF-01 |
| FR-NOT-6 | The system must support per-type preferences, stored per channel                                                                                         | 3   | NOTIF-10 |
| FR-NOT-7 | Members must be able to remove an alert, or every one they've read. A removed alert is hidden until it's purged, so it isn't made again                  | 6   | NOTIF-21 |

**Notification type catalog.** This table is the source for `docs/notifications.md`.

| Type                                      | Trigger                                            | Recipients                            | Unread?               | Dedupe window        | Mute applies | P   |
| ----------------------------------------- | -------------------------------------------------- | ------------------------------------- | --------------------- | -------------------- | ------------ | --- |
| `activity_changed`                        | Time, date, place, link, or private details edited | Going and maybe, excluding the editor | Yes                   | 10 min per activity  | Yes          | 2   |
| `activity_cancelled`                      | Cancel                                             | Going and maybe                       | Yes                   | None                 | **No**       | 2   |
| `activity_restored`                       | Restore                                            | Previously going and maybe            | Yes                   | None                 | No           | 2   |
| `organizer_update`                        | Update posted                                      | Going and maybe                       | Yes                   | None                 | Yes          | 2   |
| `rsvp_confirmed`                          | Own RSVP to going. Deleted on leaving or maybe     | Self                                  | **No** (created read) | 1 per activity       | No           | 2   |
| `new_attendees`                           | Others say I'm in. Counts who's new since read     | Organizers                            | Yes                   | 1 hour per activity  | Yes          | 2   |
| `reminder`                                | `pg_cron` schedule                                 | Going                                 | Yes                   | 1 per activity       | Yes          | 2   |
| `board_announcement`                      | Admin announces                                    | All active members                    | Yes                   | 1 per activity       | No           | 2   |
| `report_received`                         | New report                                         | Moderators                            | Yes                   | 1 per target per day | No           | 3   |
| `rsvp_promoted`                           | Waitlist promotion                                 | Self                                  | Yes                   | None                 | No           | 3   |
| `follow_new_activities`                   | New activity in a followed category or group       | Followers                             | Yes                   | 1 per follow per day | —            | 3   |
| `group_update`, `group_join_request`      | Group events                                       | Members / organizers                  | Yes                   | None                 | Yes          | 3   |
| `group_join_approved`, `group_owner`      | Approved, or handed the group                      | Self                                  | Yes                   | None                 | Yes          | 3   |
| `league_*` (score to confirm, sub needed) | League events                                      | Captains, free agents                 | Yes                   | Per game             | Yes          | 4   |

### 8.9 Moderation

| ID       | Requirement                                                                                                                        | P   | Source |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------- | --- | ------ |
| FR-MOD-1 | Moderators must have a reports queue with dismiss, hide, and suspend actions, each requiring a reason                              | 1   | MOD-02 |
| FR-MOD-2 | Hidden content must be invisible everywhere except to its owner and moderators. The owner sees the reason                          | 1   | MOD-03 |
| FR-MOD-3 | Suspension must block all access (enforced by RLS) and hide the member's upcoming organized activities                             | 1   | MOD-04 |
| FR-MOD-4 | All moderation and role actions must be written to an append-only audit log inside the same transaction                            | 1   | MOD-05 |
| FR-MOD-5 | Admins must be able to feature activities as board activities and send announcements                                               | 2   | MOD-07 |
| FR-MOD-6 | The system must provide admin UIs for moderators, categories, tags, and audit log viewing, plus report notifications to moderators | 3   | MOD-08 |

### 8.10 Reporting inappropriate content

| ID       | Requirement                                                                                                                                                                 | P   | Source   |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | -------- |
| FR-REP-1 | Members must be able to report activities and profiles with a reason and an optional note. The reporter's identity is visible to moderators only                            | 1   | MOD-01   |
| FR-REP-2 | The system must allow one report per member per target, and at most 10 reports per member per day                                                                           | 1   | MOD-01   |
| FR-REP-3 | Organizer updates must be reportable                                                                                                                                        | 2   | NOTIF-04 |
| FR-REP-4 | Groups must be reportable                                                                                                                                                   | 3   | MOD-08   |
| FR-REP-5 | The guidelines page must include an out-of-app contact for urgent safety concerns (the board's contact details), and must say that emergencies go to 911 or campus security | 1   | INFO-01  |

### 8.11 Search and filtering

| ID        | Requirement                                                                                                                         | P   | Source  |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-SRCH-1 | The system must provide category filter chips encoded in the URL                                                                    | 1   | ACT-06  |
| FR-SRCH-2 | The system must provide full-text search over title, description, place, and organizer name, excluding private details              | 2   | SRCH-01 |
| FR-SRCH-3 | The system must provide date filters (today, this week, this weekend, custom) computed in the viewer's time zone                    | 2   | SRCH-02 |
| FR-SRCH-4 | The system must provide filters for in person or online, has spots, free, and tags, combined with AND and encoded in the URL        | 2   | SRCH-03 |
| FR-SRCH-5 | Search and filters must respect visibility (hidden, cancelled, and group-only activities) through RLS, not just application filters | 2   | —       |

### 8.12 Activity history

| ID        | Requirement                                                                                                             | P   | Source  |
| --------- | ----------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-HIST-1 | The system must show "My activities" (going and organizing, upcoming)                                                   | 1   | HIST-02 |
| FR-HIST-2 | Plans → Past must list activities from the past 24 months                                                               | 2   | RSVP-08 |
| FR-HIST-3 | The system must provide a full past archive including group histories. A member's attendance history is private to them | 3   | HIST-01 |

### 8.13 Calendar integration

FABA does not write to anyone's calendar. Members pull FABA activities into their own calendar, which keeps the integration simple and avoids broad Google Calendar permissions.

| ID       | Requirement                                                                                                                          | P   | Source |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------ | --- | ------ |
| FR-CAL-1 | The system must provide a per-activity `.ics` download (with a stable UID and correct time zone) and a Google Calendar template link | 2   | ACT-08 |
| FR-CAL-2 | The system must provide a personal, revocable iCal subscription feed of going activities, using a hashed token                       | 3   | CAL-01 |
| FR-CAL-3 | Writing to members' Google calendars through OAuth is **not** planned, because it requires broader scopes and more trust             | —   | —      |

**The `.ics` file** (`/activities/<id>.ics`, ACT-08) holds the title, the place, the description, the FABA link and the time in UTC, which every calendar shows in its own time zone. An activity without an end time lasts an hour in a calendar. Its `UID` is the activity's id and its `SEQUENCE` is the edit version, so downloading it again after an edit updates the event the calendar already has. A cancelled activity's file says `STATUS:CANCELLED`. The file is read with the member's session, so an activity they can't see isn't found, and its details for attendees go in only when the member's answer is going. The Google Calendar link leaves the details out, since a link's text reaches Google and stays in the browser's history.

---

## 9. Technical architecture

### 9.1 Overall system architecture

```mermaid
flowchart TB
  subgraph Device["Faculty member's phone or laptop"]
    BR["Browser<br/>server-rendered HTML and CSS<br/>small vanilla JS enhancements"]
  end

  subgraph CF["Cloudflare"]
    EDGE["Edge: TLS, WAF,<br/>rate-limit rules"]
    ASSETS["Static assets<br/>hashed CSS/JS, icons,<br/>prerendered public pages"]
    subgraph WK["FABA Worker (one per environment)"]
      MW["Astro middleware<br/>session, eligibility, headers"]
      PAGES["On-demand pages"]
      ACTS["Astro Actions and API routes"]
    end
    RL["Rate limiting binding"]
  end

  subgraph SB["Supabase project (one per environment)"]
    AUTH["Supabase Auth<br/>Google provider<br/>before-user-created hook"]
    API["Data API (PostgREST)<br/>tables, views, RPC"]
    PG[("PostgreSQL<br/>RLS, functions, pg_cron")]
  end

  GOOGLE["Google OAuth<br/>(byui.edu Workspace)"]

  BR -->|HTTPS| EDGE
  EDGE --> ASSETS
  EDGE --> MW
  MW --> PAGES
  MW --> ACTS
  PAGES -->|"user JWT"| API
  ACTS -->|"user JWT"| API
  MW -->|"getClaims and refresh"| AUTH
  ACTS --> RL
  API --> PG
  AUTH --> PG
  BR <-->|"OAuth redirects"| GOOGLE
  AUTH <-->|"code exchange"| GOOGLE
```

**In one paragraph:** the browser talks only to the FABA Worker. The Worker is the Astro app, built with `@astrojs/cloudflare`. Static assets are served directly from Cloudflare's edge. Every other request runs through Astro middleware, which validates the Supabase session from `HttpOnly` cookies, then renders a page or runs an Action. The Worker reads and writes data through Supabase's Data API **as the signed-in user** (the user's JWT plus the publishable key), so PostgreSQL Row Level Security decides what each request may see or change. Supabase Auth owns identity and the Google OAuth exchange. A database hook enforces the `@byui.edu` gate at account creation. Scheduled data work (reminders, cleanup) runs inside Postgres with `pg_cron`.

### 9.2 Rendering strategy: static, server, or hybrid?

| Option                   | Fit for FABA                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fully static             | ❌ Nearly every page is personalized and behind sign-in, and data changes constantly                                                                                                                                                                                                                                                                                     |
| Fully on-demand (SSR)    | ✅ Works, but wastes compute on pages that never change                                                                                                                                                                                                                                                                                                                  |
| **Hybrid (recommended)** | ✅ `output: 'server'` makes on-demand rendering the default. The handful of public, unchanging pages (about, privacy, guidelines, help) set `export const prerender = true` and are served as static assets. The landing page (`/`) stays on-demand, because prerendered pages are served before the Worker runs and so could not redirect signed-in members to Discover |

**Why on-demand rendering by default:**

- Personalized HTML on the first response means no client-side data fetching, no loading spinners, and very little JavaScript. That is the fastest experience on phones.
- Astro form Actions, which are the no-JavaScript-friendly way to handle mutations, require on-demand pages.
- Supabase's own Astro guidance assumes `output: 'server'`, because there is no user at build time.

**Islands:** most pages ship **no framework JavaScript**. Progressive enhancement uses small vanilla TypeScript `<script>` modules for:

- Optimistic RSVP and undo.
- Unread-badge polling.
- Local form drafts.
- The Web Share API.

Introduce a UI framework island (Preact recommended, for its size) only if a component becomes genuinely stateful, such as a league standings editor in Phase 4. The JavaScript budget is **30 KB gzipped or less per page**.

### 9.3 Responsibilities and how Astro and Workers communicate

**Astro does not call a separate Worker.** The Cloudflare adapter compiles the Astro app _into_ a Worker. Middleware, page frontmatter, Actions, and API endpoints all execute inside the Worker, so "communication" is in-process function calls. Cloudflare bindings (rate limiter, and later the queue) are imported from `cloudflare:workers` (`import { env } from 'cloudflare:workers'`) and typed with `wrangler types`.

| Component                       | Owns                                                                                                                                                                                                                                                      | Does not own                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| **Astro (inside the Worker)**   | Routing; HTML rendering; middleware (session, eligibility, security headers); Actions (input validation, calling RPC, mapping errors); a few API routes (`/api/notifications/unread-count`, `/activities/[id].ics`, `/healthz`); UI components and styles | Business invariants (capacity, quotas, permissions); scheduling |
| **Cloudflare Workers platform** | Hosting and the global edge; static assets; TLS; WAF and rate-limiting rules; the rate limiting binding; logs and observability; Smart Placement near the database                                                                                        | Long-term data; identity                                        |
| **Supabase Auth**               | Google OAuth exchange; user records (`auth.users`); JWT issuing, signing, and refresh rotation; the before-user-created hook; session lifetime settings                                                                                                   | Profiles; roles; any FABA data                                  |
| **PostgreSQL**                  | The schema; **all authorization (RLS)**; business rules in functions (RSVP capacity, quotas, notification fan-out, moderation and audit); `pg_cron` jobs (reminders, purges, series generation); full-text search                                         | Rendering; external delivery; secrets for third parties         |

**Rule of thumb:** if an invariant must hold even when someone calls the Data API directly with their own token, it belongs in **Postgres**. If it is about presentation or flow, it belongs in **Astro**.

### 9.4 Astro application structure

```text
faba/
├─ astro.config.mjs          # output: 'server', cloudflare adapter, env schema, prefetch
├─ wrangler.jsonc            # worker name per environment, vars, observability, placement, ratelimits
├─ src/
│  ├─ middleware.ts          # create Supabase client, getClaims, eligibility, onboarding, headers
│  ├─ env.d.ts               # App.Locals types (user, profile, supabase)
│  ├─ actions/               # Astro Actions, one file per domain
│  │  ├─ index.ts            # export const server = { activities, rsvps, profile, moderation, notifications }
│  │  ├─ activities.ts
│  │  ├─ rsvps.ts
│  │  ├─ profile.ts
│  │  ├─ moderation.ts
│  │  └─ notifications.ts    # Phase 2
│  ├─ pages/
│  │  ├─ index.astro         # landing for visitors; redirects signed-in members to /discover (on-demand)
│  │  ├─ about.astro  privacy.astro  guidelines.astro   # prerender = true
│  │  ├─ auth/login.astro    # GET: sign-in screen; POST: start Google OAuth
│  │  ├─ auth/callback.ts  auth/logout.ts
│  │  ├─ not-eligible.astro  paused.astro  welcome.astro
│  │  ├─ discover.astro      # Home feed with ?cat= ?when= ?q=
│  │  ├─ search.astro        # Phase 2
│  │  ├─ activities/new.astro
│  │  ├─ activities/[id]/index.astro  activities/[id]/edit.astro
│  │  ├─ activities/[id].ics.ts       # Phase 2
│  │  ├─ plans.astro         # Phase 2 (Phase 1: me/activities)
│  │  ├─ notifications.astro # Phase 2
│  │  ├─ people/[id].astro
│  │  ├─ me/index.astro  me/edit.astro  me/delete.astro
│  │  ├─ mod/index.astro     # moderator queue
│  │  ├─ api/notifications/unread-count.ts
│  │  └─ healthz.ts
│  ├─ components/            # ActivityCard, RsvpButton, BottomNav, Chip, Sheet, Toast, EmptyState…
│  ├─ layouts/               # PublicLayout, AppLayout
│  ├─ lib/
│  │  ├─ server/
│  │  │  ├─ supabase.ts      # per-request user-scoped client factory (publishable key)
│  │  │  ├─ admin.ts         # secret-key client: ONLY account deletion and jobs (lint-restricted)
│  │  │  ├─ auth.ts          # domain check, next-path validation, cookie options
│  │  │  ├─ errors.ts        # DB error code to ActionError and user message
│  │  │  ├─ ratelimit.ts
│  │  │  └─ log.ts           # structured logger with request id, no PII
│  │  ├─ validation/         # Zod schemas shared by Actions and forms
│  │  ├─ time.ts             # time zone and relative-date helpers
│  │  ├─ notifications/      # type catalog and per-channel templates (Phase 2)
│  │  └─ db.types.ts         # generated with `supabase gen types`
│  ├─ scripts/               # tiny progressive-enhancement modules
│  └─ styles/                # tokens.css, base.css
├─ supabase/
│  ├─ config.toml            # local auth config (Google, hook), uses env() for secrets
│  ├─ migrations/            # timestamped SQL migrations (forward-only)
│  ├─ seed.sql               # fake members, categories, activities for local and preview
│  └─ tests/                 # pgTAP: RLS matrix, functions, constraints
├─ tests/
│  ├─ unit/                  # Vitest
│  ├─ integration/           # Vitest against local Supabase
│  └─ e2e/                   # Playwright (mobile viewports)
├─ docs/
│  ├─ faba-design-document.md
│  ├─ adr/                   # architecture decision records
│  ├─ runbooks/              # grant moderator, restore backup, rotate keys…
│  └─ notifications.md       # Phase 2
└─ .github/
   ├─ workflows/             # ci.yml, preview.yml, deploy-staging.yml, deploy-production.yml
   ├─ pull_request_template.md
   └─ CODEOWNERS
```

**Configuration notes for the current Astro version:**

- Cloudflare Pages is no longer supported by the adapter. **Deploy to Workers.**
- Disable features FABA doesn't use, so no extra bindings are provisioned:
  - Astro's KV-backed sessions (FABA uses Supabase cookies).
  - Runtime image transforms. Set the image service to `passthrough`, since FABA has no uploads before Phase 6.
- Declare every environment variable in Astro's `env.schema` (`astro:env`). Secrets get `context: 'server', access: 'secret'`, so a missing variable fails fast and secrets can never be imported into client code.
- Keep Astro's built-in origin check for form submissions (`security.checkOrigin`) enabled.

### 9.5 API boundaries

| Boundary                   | Protocol                                              | Contents                                                                                                               | Auth                                                        |
| -------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Browser ↔ Worker           | HTTPS                                                 | HTML pages (GET); Astro Actions (POST, as form or RPC at `/_actions/*`); JSON: unread count; `.ics` files; auth routes | Session cookie. Actions re-check the user in their handler  |
| Worker ↔ Supabase Data API | HTTPS (supabase-js)                                   | Table and view reads; RPC calls to Postgres functions                                                                  | The user's JWT plus the publishable key, so **RLS applies** |
| Worker ↔ Supabase Auth     | HTTPS (supabase-js)                                   | OAuth start, code exchange, refresh, sign-out, admin delete-user                                                       | PKCE. The secret key is used only for admin delete-user     |
| Supabase Auth ↔ Postgres   | Internal                                              | before-user-created hook; trigger that creates the profile                                                             | `supabase_auth_admin`                                       |
| Browser ↔ Supabase         | **None** (until Realtime, if ever adopted in Phase 6) | —                                                                                                                      | —                                                           |
| Third parties ↔ FABA       | **None** (no public API)                              | —                                                                                                                      | —                                                           |

**Assume a hostile client.** The publishable key is public, and a determined member can copy their own access token out of the browser's developer tools and call the Data API directly. Therefore:

- Tables with business rules (`activities`, `rsvps`, `notifications`, `reports`, moderation fields) get **no direct INSERT, UPDATE, or DELETE privileges** for the `authenticated` role. Writes go through `SECURITY DEFINER` functions that check `auth.uid()` and every rule explicitly.
- Simple self-owned data (profile fields, notification `read_at`) may be updated directly. Column-level `GRANT UPDATE (…)` plus RLS restrict what can change.
- The `anon` role gets **no privileges** on any FABA table, because FABA has no public data.

### 9.6 Supabase integration and data access pattern

- **Per-request client:** middleware creates a `createServerClient` from `@supabase/ssr` with `getAll` and `setAll` cookie adapters over `Astro.cookies` and the request headers, and stores it on `Astro.locals.supabase`. Every page and Action uses this client, so it carries the user's session.
- **Admin client:** `src/lib/server/admin.ts` creates a secret-key client. It may be imported only by the account-deletion Action. The push sender (`src/lib/server/push/send.ts`, NOTIF-20) makes its own, since it runs outside any request. Remember that the secret key **bypasses RLS**.
  - **ESLint's `no-restricted-imports` enforces both rules (OPS-04).**
    - Importing `server/admin` is an error everywhere in `src` except the account-deletion Action.
    - Importing `createClient` from `@supabase/supabase-js` is an error everywhere in `src` except those two files.
  - Both rules are in one entry. In flat config, a later block's setting for the same rule replaces an earlier one's, so separate blocks would cancel each other out.
  - `tests/unit/lint-rules.test.ts` runs them on code at the paths that matter.
- **Typed queries:** generate `db.types.ts` with `supabase gen types typescript` in CI, and fail the build if it drifts from the migrations.
- **Reads:**
  - The Data API's query builder, on tables and on views marked `security_invoker = true` so RLS applies.
  - Search and feed queries with complex filters use one SQL function each (`search_activities`, `get_feed`), so ordering and pagination are tested in SQL.
- **Writes:** RPC functions (Section 10.5). One round trip per user action.
- **Round trips per page:** aim for 2 or fewer: `get_session_context()` (profile status, role, unread count) plus the page's main query.
- **Region and placement:** create Supabase projects in a US West region close to Idaho. Enable Workers **Smart Placement**, so SSR runs near the database while static assets still come from the nearest edge.
- **Why not Hyperdrive or direct Postgres connections?** A direct connection bypasses RLS unless the code sets the role and JWT claims on every transaction. That adds connection management and makes security depend on application code. At FABA's scale, the HTTP Data API is fast enough and keeps RLS as the single authorization layer. Revisit only with measured latency problems (Phase 6).

### 9.7 Authentication and authorization flow

#### Sign-in sequence

```mermaid
sequenceDiagram
  autonumber
  actor U as Faculty member
  participant W as FABA Worker (Astro)
  participant SA as Supabase Auth
  participant G as Google
  participant DB as Postgres

  U->>W: Tap Continue with Google (POST /auth/login, next=/activities/42)
  W->>SA: signInWithOAuth(google, PKCE, hd=byui.edu, prompt=select_account)
  W-->>U: 302 to Supabase authorize URL and set HttpOnly cookies (PKCE verifier, next)
  U->>SA: GET authorize
  SA-->>U: 302 to Google
  U->>G: Choose byui.edu account and consent (openid email profile)
  G-->>U: 302 to Supabase callback with code
  U->>SA: GET /auth/v1/callback
  SA->>G: Exchange code, read verified email
  alt New user
    SA->>DB: before-user-created hook checks email domain
    DB-->>SA: allow, or reject with 403
  end
  alt Rejected
    SA-->>U: 302 to /auth/callback with error
    U->>W: GET /auth/callback?error=...
    W-->>U: Not eligible page (Try a different account)
  else Allowed
    SA->>DB: Insert auth user, trigger creates profile and private row
    SA-->>U: 302 to /auth/callback?code=...
    U->>W: GET /auth/callback?code=...
    W->>SA: exchangeCodeForSession(code, verifier)
    SA-->>W: Access token (1 h) and refresh token
    W->>W: Verify email domain and email_verified (defense in depth)
    W->>DB: rpc sync_my_identity() updates private email, checks status
    W-->>U: Set HttpOnly session cookies, 302 to /welcome or next
  end
```

#### Eligibility gate: four layers

| Layer                           | Where                                     | Purpose                                                                               | Strength                                                             |
| ------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1. `hd=byui.edu`                | Google OAuth parameter                    | Nudges the account chooser toward school accounts                                     | **User experience only.** It can be bypassed, so it is never trusted |
| 2. before-user-created hook     | Postgres function called by Supabase Auth | Prevents non-`byui.edu` _accounts_ from ever being created                            | Authoritative for new accounts                                       |
| 3. Callback check               | Worker `/auth/callback`                   | Catches existing accounts whose email changed. Requires `email_verified`              | Authoritative per sign-in                                            |
| 4. `private.is_active_member()` | Every RLS policy                          | The JWT `email` claim must end in `@byui.edu` and the profile status must be `active` | Last line of defense on every query                                  |

**Optional stronger gate (Phase 0 decision):** if BYU-Idaho IT is willing to host the Google Cloud project inside the `byui.edu` Workspace organization, the OAuth consent screen can be set to **Internal**. Google itself then allows only `byui.edu` users. The four layers remain as defense in depth.

#### Middleware, on every non-asset request

1. Create the user-scoped Supabase client from cookies.
2. Call `supabase.auth.getClaims()`. This verifies the JWT signature, locally when asymmetric signing keys are used, and refreshes an expired session through the refresh token, writing new cookies. **Never trust `getSession()` for authorization.**
3. If the route is public (landing, legal pages, `/auth/*`, `/not-eligible`, `/healthz`), continue.
4. If there are no valid claims, redirect to `/auth/login?next=<validated path>`.
5. If the claims' email is not `@byui.edu`, sign out and redirect to `/not-eligible`.
6. Call `rpc('get_session_context')`, which returns `{ status, role, display_name, avatar, guidelines_ok, unread_count }`. Store the result on `Astro.locals`.
7. If the status is `suspended` or `ineligible`, redirect to `/paused` or `/not-eligible`. If `!guidelines_ok`, redirect to `/welcome`.
8. Set response headers: `Cache-Control: private, no-store`, the CSP, and the other security headers (Section 9.14).

#### Session handling

- **Cookie options:** `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, and a max-age that matches the refresh-token lifetime. Because no browser code uses Supabase, `HttpOnly` costs nothing and blocks token theft through cross-site scripting.
- **Token lifetimes:** access tokens use Supabase's default 1-hour expiry. Keep refresh-token rotation and reuse detection on, which is the Supabase default. Set an inactivity timeout of about 30 days if the plan supports it (Assumption).
- **Logout:** a POST form calls `signOut()` (local scope), clears cookies, and redirects. "Sign out everywhere" (Phase 2) uses global scope.
- **Off-boarding:** when a faculty member leaves, Google disables their account, so they cannot sign in again. Existing sessions end at refresh or inactivity expiry. Moderators can suspend immediately if needed.
- **Role checks:** roles are read from the database through RLS helper functions, not from JWT custom claims. Role changes therefore apply on the very next request, with no token-refresh lag.

#### Accounts whose email address changes

| Scenario                                                                        | Behavior                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Same Google account, new `@byui.edu` address (for example, after a name change) | Same Supabase user, because the identity is tied to Google's stable subject ID. `sync_my_identity()` updates the private email and the opted-in public email. Nothing else changes                                               |
| Same Google account, address no longer `@byui.edu`                              | The callback check and RLS fail. The profile status becomes `ineligible` and the person sees **Not eligible**. Their upcoming organized activities show "organizer no longer active", and moderators can transfer or cancel them |
| A brand-new Google account for the same person                                  | A new FABA account. An admin can transfer organized activities with an audited runbook. A merge feature is not planned                                                                                                           |

**Phase 0 spike:** confirm exactly how Supabase updates `auth.users.email` and the identity data when Google reports a changed email. Design `sync_my_identity()` to read the verified identity email in either case.

### 9.8 Row Level Security design

**Principles**

1. RLS is **enabled on every table** in exposed schemas, and a CI check fails if any table lacks it (Supabase Security Advisor plus a pgTAP test that queries `pg_tables`).
2. `anon` gets no table privileges. `authenticated` gets `SELECT` where needed, column-limited `UPDATE` only on self-owned tables, and `EXECUTE` on the public RPC functions.
3. Helper functions live in a non-exposed `private` schema. They are `STABLE`, `SECURITY DEFINER`, and `set search_path = ''`, and are called as `(select private.fn())` so Postgres evaluates them once per statement.
4. Policies reference `(select auth.uid())`, never a bare `auth.uid()`, and every column used in a policy is indexed.
5. Views use `security_invoker = true` so RLS applies to the caller.
6. Write-path functions are `SECURITY DEFINER`. Each one starts by asserting `private.is_active_member()` and its specific permission (for example, `private.is_activity_organizer(id)`), and writes audit rows for privileged actions.

**Helper functions (Phase 1, extended later without changing policies)**

| Function                                        | Returns true when                                                                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `private.is_allowed_email(email)`               | The domain after `@` is exactly `byui.edu` (case-insensitive). Used by the hook, the callback RPC, and RLS                                                               |
| `private.is_active_member()`                    | The JWT email is allowed **and** the caller's profile `status = 'active'` **and** the guidelines were accepted                                                           |
| `private.is_moderator()` / `private.is_admin()` | Active member with role `moderator` or `admin` / role `admin`                                                                                                            |
| `private.is_activity_organizer(activity_id)`    | Caller is the organizer. **Phase 3:** or a co-organizer, or a group organizer for group activities                                                                       |
| `private.can_view_activity(activity_id)`        | Active member, and the activity is not hidden (or the caller is the organizer or a moderator). **Phase 3:** and, for group-only activities, the caller is a group member |
| `private.is_going(activity_id)`                 | Caller has a `going` RSVP                                                                                                                                                |

**Policy summary**

| Table                           | SELECT                                                                                              | INSERT / UPDATE / DELETE                                                                                                                |
| ------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `profiles`                      | Own row; or active members see rows with `status='active'`; moderators see all                      | UPDATE own row, limited to the granted columns (name, avatar choice, department, bio, interests, time zone). No direct insert or delete |
| `profile_private`               | Own row; moderators                                                                                 | UPDATE own row, limited to `email_visible`, `based_in`, `faculty_type`. Email is changed only by `sync_my_identity()`                   |
| `categories`, `tags`            | Active members                                                                                      | None (migrations; admin RPC in Phase 3)                                                                                                 |
| `activities`                    | `private.can_view_activity(id)`                                                                     | None directly. Writes go through `create_activity`, `update_activity`, `cancel_activity`, `restore_activity`, and moderation RPCs       |
| `activity_private_details` (P2) | Organizer, going attendees, moderators                                                              | None directly (through `create_activity` and `update_activity`)                                                                         |
| `rsvps`                         | Own rows; `going` rows of viewable activities; organizers and moderators: every row but `not_going` | None directly (through `rsvp()`)                                                                                                        |
| `activity_updates` (P2)         | Viewable activity and not hidden                                                                    | None directly (through `post_activity_update()`)                                                                                        |
| `notifications` (P2)            | Own rows                                                                                            | UPDATE own rows, limited to `read_at`                                                                                                   |
| `activity_mutes` (P2)           | Own rows                                                                                            | None directly (through `mute_activity()`)                                                                                               |
| `reports`                       | Own reports; moderators                                                                             | None directly (through `report_content()` and moderation RPCs)                                                                          |
| `private.audit_log`             | Not exposed. Read through an admin-only RPC (Phase 3)                                               | Insert only from inside definer functions                                                                                               |
| Phase 3 and 4 tables            | Membership-based (for example, `group_members` visible to members of that group)                    | Through RPCs                                                                                                                            |

**Attendance history:** other members' `rsvps` rows are readable only until the activity is over (when it ends, or 3 hours after it starts without an end time, as `rsvp()` uses). After that, each member reads only their own, the organizer included, so nobody can list where a colleague has been (FR-PROF-5, FR-HIST-3). Counts stay on `activities`.

**Testing:** a pgTAP **RLS matrix** in `supabase/tests/` impersonates each persona (anon, ineligible-email JWT, suspended member, member, organizer, attendee, moderator, admin) and asserts the allowed and denied result for every table and operation. Policy changes cannot merge without this matrix passing (Section 12.9).

### 9.9 Validation and error handling

**Three layers of validation, each with a job:**

| Layer         | Tooling                                                                                            | Purpose                                                                                                        |
| ------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Browser       | HTML attributes (`required`, `maxlength`, `type=url`, `min`)                                       | Instant feedback, with no JavaScript needed                                                                    |
| Astro Actions | Zod schemas from `astro/zod`, in `src/lib/validation/` and shared with forms for limits and labels | Friendly field-level messages (`isInputError()` → `fields`); input normalization (trimming, time zone parsing) |
| Postgres      | `CHECK` constraints, foreign keys, unique keys, and assertions in functions                        | The authoritative final guard that no client can bypass                                                        |

**Error mapping.** Database functions raise errors with stable message keys (for example, `ACTIVITY_FULL`, `QUOTA_EXCEEDED`, `NOT_ORGANIZER`, `ACTIVITY_CLOSED`). `src/lib/server/errors.ts` maps them to an `ActionError` code (`CONFLICT`, `TOO_MANY_REQUESTS`, `FORBIDDEN`, `BAD_REQUEST`) and a human sentence. Unknown errors become `INTERNAL_SERVER_ERROR` with a short reference ID that is logged with the details.

**Idempotency.** Create forms carry a client-generated idempotency key in a hidden field. `create_activity` returns the existing row for a repeated key, so a double tap never creates duplicates.

**Concurrency.**

- `rsvp()` locks the activity row (`SELECT … FOR UPDATE`) before checking capacity.
- `update_activity` checks a `version` column (optimistic concurrency) and fails with `STALE_EDIT` if someone else saved first.

**Pattern.** Form Actions use POST, then redirect, then GET, so refreshes don't resubmit and Back works as expected.

### 9.10 Rate limiting

| Layer                                              | Limit (initial, tune with data)                                                                          | Mechanism                                                                                         |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Edge, per IP                                       | `/auth/*`: 20 requests/min. All POSTs: 120 requests/min                                                  | Cloudflare WAF rate-limiting rule                                                                 |
| Worker, per user                                   | Actions: 60 mutations/min                                                                                | Workers Rate Limiting binding, keyed by user ID (approximate counters, fine for abuse prevention) |
| Database, per user (authoritative business quotas) | 10 activities/day; 10 reports/day; 5 organizer updates per activity per day. No limit on groups (GRP-06) | Checks inside RPC functions, counting recent rows (indexed)                                       |
| Supabase Auth                                      | Built-in auth rate limits                                                                                | Supabase configuration                                                                            |

Limits return HTTP 429, or the `TOO_MANY_REQUESTS` Action error, with a friendly message. Abuse indicators (repeated 429s, rejected-domain sign-in spikes) are logged.

### 9.11 Caching

| What                                              | Policy                                                                                                                                                                                                         |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hashed static assets (CSS, JS, icons)             | `Cache-Control: public, max-age=31536000, immutable` (the adapter default)                                                                                                                                     |
| Prerendered public pages                          | Served as static assets from the edge                                                                                                                                                                          |
| All authenticated HTML, Actions, JSON, and `.ics` | `Cache-Control: private, no-store`. These responses are personalized and may set cookies, so they must never be stored by shared caches. This also keeps private pages out of the browser cache after sign-out |
| Categories and tags                               | Small, and change only by migration or admin action. Keep an in-memory, per-isolate cache with a 5-minute lifetime                                                                                             |
| Unread count                                      | Not cached. It is a cheap indexed count, polled at most every 60 seconds                                                                                                                                       |
| Navigation speed                                  | Astro prefetch for primary links, plus CSS cross-document view transitions                                                                                                                                     |
| Not used                                          | KV or edge caching of member data (privacy and staleness risk with no meaningful benefit at this scale)                                                                                                        |

### 9.12 Notification architecture

```mermaid
flowchart LR
  A["Domain RPC<br/>cancel_activity, update_activity,<br/>rsvp, post_activity_update"] -->|"same transaction<br/>via private.notify()"| N[("notifications<br/>one row per recipient")]
  CRON["pg_cron<br/>reminders, purge"] --> N
  N --> UI["In-app center and unread badge<br/>(Phase 2)"]
```

**Decisions to make now (Phases 1 to 2), so later channels need no redesign:**

1. **The canonical record is a per-recipient `notifications` row.** In-app is its only view today. Any later channel (such as Web Push) would be a delivery of the same row, never a separate notification system.
2. **There is one creation path.** Every notification is created by `private.notify(recipients, type, target, payload, dedupe_key)`, called from domain functions in the same transaction as the change (the transactional outbox pattern). The Worker never inserts notifications.
3. **The notification type catalog is typed.** `type` plus a versioned JSON `payload` schema (Section 8.8 catalog). Each type declares its default recipients and whether mute applies.
4. **Store data, not rendered text.** Payloads hold snapshots (activity title, old and new times, the organizer's name), and rendering happens at read time. Private details are the exception: `activity_changed` holds only `details_changed`, never the details, since maybe attendees get it but can't read them, and a notification stays after its reader stops going.
5. **Deduplication and batching keys exist from day one,** so notifications never multiply noise.
6. **Preferences are keyed by (user, type, channel)** from Phase 3, with defaults defined in the catalog. Mute (per activity) stays separate from preferences (per type).
7. **Each member's time zone is stored now,** for reminders and batched notices.
8. **Contact data is isolated.** Email lives in `profile_private`.

### 9.13 Logging and monitoring

- **Worker logs:**
  - Enable Workers observability (logs) in `wrangler.jsonc`.
  - Log structured JSON: `{ ts, level, req_id (cf-ray), route, status, ms, user_id, action, err_code }`.
  - **Never log** emails, names, activity text, tokens, or cookies. The user ID is a pseudonymous UUID and is acceptable.
- **Error tracking (optional, recommended from Phase 1):** Sentry's Cloudflare SDK on the free tier, with PII scrubbing on and the release tagged with the git SHA.
- **Supabase:**
  - API, Auth, and Postgres logs.
  - **Security Advisor** and **Performance Advisor**, reviewed before every release and kept at zero findings.
  - `cron.job_run_details` for `pg_cron` failures.
- **Uptime:** an external monitor calls `/healthz` every 5 minutes. `/healthz` runs a trivial database query and returns build information.
- **Alerts** go to the technical owner or the board's chat. Initial thresholds:
  - 5xx rate above 2% for 5 minutes.
  - `/healthz` failing twice.
  - Any `pg_cron` job failure.
  - Auth callback failure rate above 10%.
  - A spike in RLS denials (SQLSTATE `42501`), which usually indicates a deploy bug.
- **Product metrics (Phase 5):** a nightly `daily_metrics` rollup in Postgres, plus Cloudflare Web Analytics for page views. Both are cookieless, so no consent banner is needed.

### 9.14 Privacy and security considerations

**Data inventory**

| Data                       | Source            | Who can see it                                                  | Retention                                                                            |
| -------------------------- | ----------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Name, avatar URL           | Google (editable) | Members                                                         | While the account exists                                                             |
| Email                      | Google            | Self and moderators. Members, only if the member opted in       | While the account exists                                                             |
| Department, bio, interests | Member (optional) | Members                                                         | While the account exists                                                             |
| Faculty type, "based in"   | Member (optional) | Self only. Aggregated for the board with a minimum cohort of 10 | While the account exists                                                             |
| Activities, updates        | Organizers        | Members (subject to visibility and hiding)                      | Indefinitely. Anonymized if the organizer deletes their account                      |
| Private details (address)  | Organizers        | Organizer, going attendees, moderators                          | Purged 30 days after the activity ends, and when its organizer deletes their account |
| RSVPs                      | Members           | Going: members. Not going: self only. Others: self, organizer   | While the account exists                                                             |
| Notifications              | System            | Self                                                            | 90 days                                                                              |
| Reports                    | Members           | Reporter and moderators                                         | 2 years after resolution                                                             |
| Audit log                  | System            | Admins                                                          | 3 years                                                                              |
| Scheduled job history      | System            | Technical owners                                                | 30 days                                                                              |
| Logs                       | Platform          | Technical owners                                                | Platform default retention (days)                                                    |

**Security controls**

- **No public data:** `anon` has no table privileges, and every app page sends `X-Robots-Tag: noindex`.
- **Cross-site scripting:**
  - Astro escapes output by default, and `set:html` is **banned** for user content (enforced by lint).
  - User text is plain text with safe auto-linking.
  - A strict Content Security Policy (`default-src 'self'`; `img-src 'self' https://lh3.googleusercontent.com data:`; `frame-ancestors 'none'`) is set, using Astro's built-in CSP support if available in the installed version, or headers set in middleware otherwise.
- **Cross-site request forgery:** POST-only mutations; `SameSite=Lax` cookies; Astro's origin check enabled.
- **Open redirects:** `next` must be a same-origin relative path.
- **Direct object access:** every object access goes through RLS, and IDs are UUIDs, not sequential.
- **Headers:** HSTS, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`, and a `Permissions-Policy` that disables the camera, microphone, and geolocation.
- **Secrets:**
  - Never in the repository. Worker secrets are set through `wrangler secret`, and CI secrets are scoped GitHub Environment secrets.
  - Use a separate Supabase secret key per component, and rotate keys when a maintainer leaves.
- **Least privilege:**
  - Scoped Cloudflare API tokens (Workers edit for one account).
  - MFA required on Cloudflare, Supabase, Google Cloud, and GitHub accounts.
  - At least 2 admins on every platform, so there is no single point of failure.
- **Reduced surface:**
  - Disable unused Supabase features (Storage and Realtime until needed). Disable the GraphQL endpoint if it is unused.
  - Only Google is enabled as an auth provider in staging and production.
- **Dependencies:** Dependabot (weekly), `npm audit` in CI, and GitHub secret scanning and push protection.
- **Backups:**
  - Supabase daily backups (paid plan).
  - Consider point-in-time recovery once real usage begins.
  - Restore drill once per semester (runbook).
- **Notices:**
  - The privacy notice is written in plain language: what is collected, why, who sees it, retention, deletion, and contact.
  - FABA never sells or shares data and uses no ad or tracking scripts.
  - FABA collects **no student data**.

### 9.15 Hosting cost estimate

**Assumption:** prices below are approximate and must be verified in Phase 0.

| Item                                                                                                                               | Phase | Approximate monthly cost                           |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----- | -------------------------------------------------- |
| Cloudflare Workers Paid (more CPU-time headroom, logs)                                                                             | 1     | ~$5                                                |
| Supabase Pro for production (daily backups, no auto-pause)                                                                         | 1     | ~$25, plus compute if the default size is exceeded |
| Supabase staging. Free plan projects pause after inactivity, which is acceptable for staging. Alternatively, a second paid project | 0     | $0 to ~$10                                         |
| Domain                                                                                                                             | 0     | ~$1                                                |
| Error tracking, uptime monitor                                                                                                     | 1     | $0 (free tiers)                                    |
| **Total, Phases 1 to 4**                                                                                                           |       | **~$30 to $40/month**                              |

---

## 10. Initial database design

### 10.1 Conventions

- **Keys and timestamps:**
  - Primary keys are `uuid` with `gen_random_uuid()` defaults. The audit log uses `bigint` identity.
  - Timestamps are `timestamptz`. Every table has `created_at`, and mutable tables also have `updated_at`, maintained by trigger.
- **Statuses** are `text` columns with `CHECK` constraints, which are easier to evolve than Postgres enums.
- **Schemas:**
  - `public` holds tables and RPC functions exposed through the Data API.
  - `private` holds helper functions, the audit log, and job internals. It is **not** exposed through the API.
- **Soft states, not deletes:** activities are cancelled or hidden rather than deleted. Account deletion is the main real delete, and it cascades.
- **Foreign keys to profiles:**
  - Content tables use `ON DELETE SET NULL`, so content survives and shows "Former member".
  - Personal tables (RSVPs, notifications, private details) use `ON DELETE CASCADE`.
- **Migrations** are forward-only SQL files in `supabase/migrations/`. Each phase's tables arrive in that phase's migrations.

### 10.2 MVP and Phase 2 entity relationships

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "1 to 1"
  PROFILES ||--|| PROFILE_PRIVATE : "private data"
  PROFILES ||--o{ ACTIVITIES : organizes
  CATEGORIES ||--o{ ACTIVITIES : classifies
  ACTIVITIES ||--o{ RSVPS : receives
  PROFILES ||--o{ RSVPS : makes
  ACTIVITIES ||--o| ACTIVITY_PRIVATE_DETAILS : "P2"
  ACTIVITIES ||--o{ ACTIVITY_UPDATES : "P2"
  ACTIVITIES ||--o{ ACTIVITY_TAGS : "P2"
  TAGS ||--o{ ACTIVITY_TAGS : "P2"
  PROFILES ||--o{ NOTIFICATIONS : "receives P2"
  PROFILES ||--o{ REPORTS : files

  PROFILES {
    uuid id PK
    text display_name
    text role
    text status
    timestamptz guidelines_accepted_at
  }
  PROFILE_PRIVATE {
    uuid user_id PK
    citext email
    bool email_visible
    text faculty_type
  }
  ACTIVITIES {
    uuid id PK
    uuid organizer_id FK
    text category_id FK
    text title
    timestamptz starts_at
    text status
    timestamptz hidden_at
    int going_count
  }
  RSVPS {
    uuid activity_id PK
    uuid user_id PK
    text status
    smallint guest_count
  }
  NOTIFICATIONS {
    uuid id PK
    uuid recipient_id FK
    text type
    jsonb payload
    text dedupe_key
    timestamptz read_at
    timestamptz removed_at
  }
  REPORTS {
    uuid id PK
    uuid reporter_id FK
    text target_type
    uuid target_id
    text status
  }
```

### 10.3 Phase 1 tables

#### `profiles` (Phase 1)

- **Purpose:** a member's identity as other members see it.
- **Important fields:**
  - `id` (PK, FK to `auth.users.id`, `ON DELETE CASCADE`).
  - `display_name` (2 to 50 characters).
  - `avatar_url`, `use_initials`.
  - `department` (60 characters or fewer), `bio` (280 characters or fewer), `interests text[]` (category slugs, 20 at most).
  - `public_email` (null unless the member opted in, kept in sync by the identity-sync function).
  - `timezone` (default `America/Denver`).
  - `role` (`member` | `moderator` | `admin`).
  - `status` (`active` | `suspended` | `ineligible`).
  - `guidelines_version`, `guidelines_accepted_at`.
  - `created_at`, `updated_at`.
- **Relationships:** 1:1 with `auth.users` and `profile_private`. 1:many with activities and RSVPs.
- **Ownership rules:**
  - Created by a trigger on `auth.users` insert.
  - Self-update is limited to the granted columns.
  - Role and status change only through audited moderation or admin RPCs.
- **Indexing:** the primary key. Phase 2 adds a trigram index on `display_name` (for organizer search).

#### `profile_private` (Phase 1)

- **Purpose:** personal data visible only to the member and moderators. It is a separate table because RLS works on rows, not columns.
- **Important fields:**
  - `user_id` (PK, FK to `profiles`, cascade).
  - `email citext`, `email_visible bool`.
  - `based_in` (`rexburg_area` | `elsewhere` | null), `faculty_type` (`full_time` | `part_time` | `prefer_not` | null).
  - `last_seen_at` and `previous_visit_at` (for the "New since your last visit" marker). `record_visit()` sets them when Home loads, writing at most every 5 minutes within a visit.
- **Ownership rules:** self (for the granted columns) and moderators. Email is written only by `sync_my_identity()`.
- **Indexing:** the primary key. A unique index on `email` helps support runbooks.

#### `categories` (Phase 1)

- **Purpose:** the curated activity categories.
- **Important fields:** `id` (slug PK, such as `outdoors`), `name`, `icon`, `color_token`, `sort_order`, `is_active`.
- **Ownership rules:** seeded by migration. Admin RPC from Phase 3. Readable by active members.
- **Indexing:** the primary key is enough (about 10 rows).

#### `activities` (Phase 1, extended in Phases 2 to 4)

- **Purpose:** the core entity, used for one-off activities, recurring occurrences, and league games.
- **Important fields (Phase 1):**
  - `id`, `organizer_id` (FK to `profiles`, `SET NULL`), `category_id`.
  - `title`, `description`.
  - `starts_at`, `ends_at` (`CHECK ends_at > starts_at`), `timezone`.
  - `location_type` (`in_person` | `online`), `location_name`, `online_url` (`CHECK https`).
  - `cost_note`.
  - `status` (`published` | `cancelled`), `cancel_reason` (up to 200 characters), `cancelled_at`.
  - `hidden_at`, `hidden_reason`, `hidden_by`.
  - `going_count`, `guest_total` (denormalized, maintained **only** by `rsvp()`).
  - `version` (bumped by every edit), `idempotency_key`.
  - `time_or_place_changed_at`: when the start, end, or place last changed. It drives the "Updated" label (ACT-04). `updated_at` can't, because every RSVP changes it.
  - `created_at`, `updated_at`.
- **Phase 2 adds:** `capacity`, `guests_allowed`, `max_guests_per_rsvp`, `maybe_count`, `is_board_activity`, `announced_at`, `copied_from_id`, and `search_doc tsvector` (generated: title weight A, place weight B, description weight C).
- **Phase 3 adds:** `group_id`, `visibility` (`members` | `group`), `series_id`, `series_detached`.
- **Phase 4 adds:** league games link through `matches.activity_id` (no new columns here).
- **Relationships:**
  - Phase 1: many-to-1 with profiles and categories; 1-to-many with RSVPs.
  - Phase 2 adds: 1-to-1 with private details; 1-to-many with updates and tags.
- **Ownership rules:** organizer (and co-organizers from Phase 3) through RPCs. Moderators can hide or unhide only. No direct client writes.
- **Indexing:**
  - Partial `(starts_at)` where `status = 'published' and hidden_at is null`, for the main feed.
  - `(organizer_id, starts_at desc)`.
  - `(category_id, starts_at)`, partial.
  - Unique `(organizer_id, idempotency_key)`.
  - **Phase 2:** GIN on `search_doc`.
  - **Phase 3:** `(group_id, starts_at)` and `(series_id, starts_at)`.
- **Why denormalized counts?** All RSVP writes pass through one function that already locks the activity row for capacity checks. Maintaining the counts there is safe and simple. It also lets every member see accurate "maybe" and guest totals, even though RLS hides the underlying non-going rows. A nightly `pg_cron` job checks that the counts match the RSVP rows and alerts on drift.

#### `rsvps` (Phase 1, extended later)

- **Purpose:** one member's response to one activity.
- **Important fields:**
  - `activity_id`, `user_id` (composite PK; FKs cascade).
  - `status`: `going` | `not_going` in Phase 1. Phase 2 adds `maybe`. Phase 3 adds `waitlisted`.
  - `guest_count` (Phase 2).
  - Muting (Phase 2) is kept in `activity_mutes`, one row per muted RSVP, which only its member can read (NOTIF-08).
  - `waitlisted_at` (Phase 3).
  - `created_at`, `updated_at`.
- **Relationships:** many-to-1 with activities and profiles.
- **Ownership rules:** written only by `rsvp()` (as the member), by `create_activity` (organizer auto-going), and by organizer removal (Phase 3).
- **Indexing:**
  - The primary key `(activity_id, user_id)`.
  - `(user_id, status)` for **Plans**.
  - `(activity_id, status)` for attendee lists and reminders.

#### `reports` (Phase 1)

- **Purpose:** member reports of inappropriate content.
- **Important fields:**
  - `id` (uuid, so the audit log can name a report), `reporter_id` (`SET NULL`).
  - `target_type` (`activity` | `profile`; Phase 2 adds `activity_update`; Phase 3 adds `group`), `target_id` (no foreign key).
  - `reason` (`inappropriate` | `spam` | `unsafe` | `other`), `note` (500 characters or fewer).
  - `status` (`open` | `dismissed` | `actioned`), `resolved_by`, `resolved_at`, `resolution_note` (the reason, also in the audit log).
  - `created_at`.
- **Ownership rules:** created through `report_content()`, which allows only what the reporter can see (an activity that isn't hidden, or an active member), never their own. Resolved through moderation RPCs. Visible to the reporter and to moderators.
- **Indexing:**
  - Unique `(reporter_id, target_type, target_id)`.
  - Partial `(created_at)` where `status = 'open'`, for the queue.
  - `(reporter_id, created_at)`, for the daily quota.

#### `private.audit_log` (Phase 1)

- **Purpose:** an append-only record of privileged actions.
- **Important fields:** `id bigint identity`, `actor_id` (uuid, deliberately no foreign key; null for a runbook run in the dashboard), `action` (`hide` | `unhide` | `suspend` | `reinstate` | `dismiss_report` | `set_role` | `delete_account` | `data_fix` | `transfer_activity` | `cancel_activity`), `target_type` (`activity` | `profile` | `report`), `target_id`, `reason` (500 characters or fewer), `metadata jsonb` (never personal data), `created_at`.
- **Ownership rules:** inserted only through `private.audit()`, which `SECURITY DEFINER` functions call in the same transaction as the change. No privileges for any application role. A trigger refuses updates, and deletes of rows newer than 3 years, even for the database owner. In Phase 1, admins read it in the dashboard ([Reading the audit log](runbooks/audit-log.md)). Phase 3 adds an admin RPC.
- **Indexing:** `(target_type, target_id)`, `(actor_id, created_at)`, `(created_at)`.

### 10.4 Tables added in later phases

| Table                      | Phase | Purpose and key fields                                                                                                                                                                                                                      | Ownership and RLS                                                                                                            | Indexes                                                                                                                |
| -------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `tags`, `activity_tags`    | 2     | Curated tags (`id` slug, `name`, `is_active`), joined to activities (PK `activity_id, tag_id`)                                                                                                                                              | Read by members. Written through activity RPCs                                                                               | `activity_tags(tag_id, activity_id)`                                                                                   |
| `activity_private_details` | 2     | `activity_id` PK, `details` (500 characters or fewer), `updated_at`                                                                                                                                                                         | Organizer, going attendees, moderators. Purged 30 days after the activity ends, and when its organizer deletes their account | Primary key                                                                                                            |
| `activity_updates`         | 2     | `id`, `activity_id` or (P3) `group_id`, `author_id`, `body`, `hidden_at`, `created_at`                                                                                                                                                      | Viewers of the activity. Created through RPC                                                                                 | `(activity_id, created_at desc)`                                                                                       |
| `notifications`            | 2     | `id`, `recipient_id`, `type`, `activity_id` (`SET NULL`), `actor_id`, `payload jsonb`, `dedupe_key`, `read_at`, `removed_at`, `created_at`                                                                                                  | Own rows. `read_at` can be updated. Created only by `private.notify()`                                                       | `(recipient_id, created_at desc)`; partial `(recipient_id) where read_at is null`; unique `(recipient_id, dedupe_key)` |
| `groups`                   | 3     | `id`, `slug`, `name`, `description`, `category_id`, `kind` (`interest` \| `league`), `join_policy`, `owner_id`, `idempotency_key`, `archived_at`, `hidden_at`                                                                               | Visible to members (unless hidden). Managed through RPC                                                                      | `slug` unique; `(kind, archived_at)`                                                                                   |
| `group_members`            | 3     | PK `(group_id, user_id)`, `role` (`owner` \| `organizer` \| `member`), `status` (`active` \| `pending`), `joined_at`                                                                                                                        | Members of the group and the member themself                                                                                 | `(user_id, status)`                                                                                                    |
| `activity_organizers`      | 3     | PK `(activity_id, user_id)`, `added_by`                                                                                                                                                                                                     | Through RPC. Referenced by `is_activity_organizer()`                                                                         | `(user_id)`                                                                                                            |
| `activity_series`          | 3     | `id`, `organizer_id`, `group_id`, a template of activity fields, `freq` (`weekly` \| `biweekly` \| `monthly_date` \| `monthly_nth`), `by_weekday`, `start_date`, `until_date`, `timezone`, `generated_through`, `cover_image_id` (MEDIA-02) | Organizer through RPC. Occurrences generated by `pg_cron`                                                                    | `(generated_through)`                                                                                                  |
| `series_subscriptions`     | 3     | PK `(series_id, user_id)`, created by "I'm in for all upcoming"                                                                                                                                                                             | Self                                                                                                                         | `(user_id)`                                                                                                            |
| `follows`                  | 3     | PK `(user_id, target_type, target_id)`, where target is a category or group                                                                                                                                                                 | Self                                                                                                                         | `(target_type, target_id)`                                                                                             |
| `notification_preferences` | 3     | PK `(user_id, type, channel)`, `enabled`                                                                                                                                                                                                    | Self                                                                                                                         | Primary key                                                                                                            |
| `calendar_feed_tokens`     | 3     | `user_id`, `token_hash` (unique), `created_at`, `revoked_at`                                                                                                                                                                                | Self (the hash is never returned)                                                                                            | `token_hash`                                                                                                           |
| `terms` (optional)         | 3     | Semester `name`, `starts_on`, `ends_on`, for the "until end of semester" quick pick                                                                                                                                                         | Read by members. Admin write                                                                                                 | `(ends_on)`                                                                                                            |
| `league_seasons`           | 4     | `id`, `group_id`, `name`, `starts_on`, `ends_on`, `format` (`teams` \| `ladder`), `points_win`, `points_tie`, `points_loss`, `registration_open`, `status`                                                                                  | League members. Organizer writes                                                                                             | `(group_id, status)`                                                                                                   |
| `season_registrations`     | 4     | PK `(season_id, user_id)`, `kind` (`player` \| `free_agent`), `note`, `status`                                                                                                                                                              | League members and the registrant                                                                                            | `(season_id, kind)`                                                                                                    |
| `teams`, `team_members`    | 4     | `teams(id, season_id, name, color, captain_id)`; `team_members` PK `(team_id, user_id)`                                                                                                                                                     | League members read. The organizer writes                                                                                    | `(season_id)`, `(user_id)`                                                                                             |
| `matches`                  | 4     | `id`, `season_id`, `activity_id` (time, place, RSVP), `home_team_id`, `away_team_id`, `home_score`, `away_score`, `status` (`scheduled` \| `reported` \| `confirmed` \| `forfeit`), `reported_by`, `confirmed_by`                           | League members read. Captains report, and the opponent or organizer confirms                                                 | `(season_id, status)`, `(activity_id)`                                                                                 |
| `standings` (view)         | 4     | Computed from confirmed matches                                                                                                                                                                                                             | `security_invoker`                                                                                                           | —                                                                                                                      |
| `daily_metrics`            | 5     | `date`, `metric`, `value`, `dimension`                                                                                                                                                                                                      | Moderators and admins (aggregates only)                                                                                      | `(metric, date)`                                                                                                       |

### 10.5 Key database functions (RPC)

| Function                                                                                   | Phase       | Summary                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------ | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_session_context()`                                                                    | 1           | Status, role, guidelines check, display info, and unread count (from Phase 2) in one call                                                                                           |
| `sync_my_identity()`                                                                       | 1           | Copies the verified email from `auth.users` into the private and public email fields. Marks the profile `ineligible` if the domain no longer matches                                |
| `accept_guidelines(version)`                                                               | 1           | Records acceptance                                                                                                                                                                  |
| `create_activity(payload, idempotency_key)`                                                | 1           | Checks the quota and inserts the activity. Adds the organizer's going RSVP. Returns the existing row for a repeated key                                                             |
| `update_activity(id, patch, expected_version)`                                             | 1           | Organizer check, version check, and past-activity rules. **Phase 2:** detects material changes and calls `notify()`                                                                 |
| `cancel_activity(id, reason)` / `restore_activity(id)`                                     | 1           | Status change. **Phase 2:** notifies going and maybe attendees                                                                                                                      |
| `rsvp(activity_id, status, guests)`                                                        | 1           | Locks the activity, validates its state, updates counts. **Phase 2:** capacity. **Phase 3:** waitlist and promotion                                                                 |
| `report_content(target_type, target_id, reason, note)`                                     | 1           | Quota, deduplication, insert                                                                                                                                                        |
| `moderate_hide`, `moderate_unhide`, `dismiss_report`, `suspend_member`, `reinstate_member` | 1           | Moderator or admin checks; audit log row                                                                                                                                            |
| `private.set_member_role(user_id, role, reason)`                                           | 1           | Database owner only, run from the roles runbook (MOD-06). Keeps at least one admin; audit log row                                                                                   |
| `delete_my_account()`                                                                      | 1           | Cancels upcoming solo-organized activities, clears RSVPs, and audit-logs the deletion. The Worker then deletes the auth user with the admin API, and cascades complete the deletion |
| `search_activities(q, filters, cursor)` / `get_feed(filters, cursor)`                      | 2 (feed: 1) | Filtered, paginated reads (`SECURITY INVOKER`, so RLS applies)                                                                                                                      |
| `post_activity_update(activity_id, body)`                                                  | 2           | Organizer check, quota, insert, notify                                                                                                                                              |
| `mark_notifications_read(ids \| all)`                                                      | 2           | Sets `read_at` on the caller's notifications                                                                                                                                        |
| `remove_notifications(ids)`, `clear_read_notifications()`                                  | 6           | Sets `removed_at` on the caller's notifications: the ones given, which it marks read too, or every read one                                                                         |
| `mute_activity(activity_id, muted)`                                                        | 2           | Adds or removes the member's `activity_mutes` row                                                                                                                                   |
| `share_cover_with_series(activity_id)`                                                     | 6           | Gives a series a date's cover, for its other dates and the ones it adds later (MEDIA-02)                                                                                            |
| `private.notify(...)`                                                                      | 2           | The single notification creation path. Handles deduplication upserts and mute rules                                                                                                 |
| `private.generate_reminders()`, `private.purge_old_data()`, `private.check_counts()`       | 2           | `pg_cron` jobs                                                                                                                                                                      |
| Group, series, waitlist, and follow functions                                              | 3           | For example `create_group`, `join_group`, `create_series`, `generate_occurrences`                                                                                                   |
| League functions                                                                           | 4           | `create_season`, `register_for_season`, `generate_round_robin`, `report_score`, `confirm_score`                                                                                     |

### 10.6 How the schema grows

| Phase | New tables                                                                                                                                                          | Notable changes to existing tables                                                                                       |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 1     | `profiles`, `profile_private`, `categories`, `activities`, `rsvps`, `reports`, `private.audit_log`                                                                  | —                                                                                                                        |
| 2     | `tags`, `activity_tags`, `activity_private_details`, `activity_updates`, `notifications`, `activity_mutes`                                                          | `activities`: capacity, guest options, board flags, `search_doc`, `has_private_details`. `rsvps`: `maybe`, `guest_count` |
| 3     | `groups`, `group_members`, `activity_organizers`, `activity_series`, `series_subscriptions`, `follows`, `notification_preferences`, `calendar_feed_tokens`, `terms` | `activities`: group, visibility, series columns. `rsvps`: `waitlisted`. Helper functions extended                        |
| 4     | `league_seasons`, `season_registrations`, `teams`, `team_members`, `matches`, `standings` view                                                                      | `groups.kind = 'league'`                                                                                                 |
| 5     | `daily_metrics`                                                                                                                                                     | —                                                                                                                        |

**Expected volume (year 1):**

- About 2,600 profiles at most.
- About 2,000 to 3,000 activities.
- About 30,000 RSVPs.
- About 150,000 notifications per year, with roughly 40,000 alive at any time after the 90-day purge.

That is trivially small for Postgres. Correct indexes matter more for RLS-heavy queries than raw volume does.

---

## 11. Deployment and development workflow

### 11.1 Repository organization

- **One repository, one package.** Section 9.4 shows the layout. A monorepo or workspaces would add tooling without benefit while there is a single deployable.
- **Database as code:** `supabase/migrations/` is the source of truth for the schema, policies, functions, grants, and `pg_cron` jobs. `supabase/tests/` holds pgTAP tests next to them.
- **Decisions as code:** `docs/adr/NNN-title.md` records significant decisions (Section 13.2), and `docs/runbooks/` holds operational procedures.
- **`CODEOWNERS`:** changes to `supabase/migrations/**`, `supabase/tests/**`, `src/middleware.ts`, `src/lib/server/**`, and `.github/workflows/**` require review from a technical owner.

### 11.2 Environments

|                         | Local                                                              | Preview (per PR)                                                 | Staging                                         | Production                                               |
| ----------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------- |
| **App**                 | `astro dev` (runs on `workerd` through the Cloudflare Vite plugin) | A preview version of the `faba-staging` Worker, with its own URL | The `faba-staging` Worker on `staging.<domain>` | The `faba` Worker on `<domain>`                          |
| **Database and auth**   | Local Supabase in Docker (`supabase start`)                        | Staging Supabase project                                         | Staging Supabase project                        | Production Supabase project (free plan for now, ADR-019) |
| **Google OAuth client** | Dev client (redirects to the local Supabase)                       | Staging client                                                   | Staging client                                  | Staging client (ADR-020)                                 |
| **Auth providers**      | Google, plus email/password **for test users only**                | Google                                                           | Google                                          | Google only                                              |
| **Data**                | `seed.sql` personas                                                | Synthetic staging data                                           | Synthetic data and team accounts only           | Real                                                     |
| **Deployed by**         | Developer                                                          | PR workflow, on every push                                       | Merge to `main`                                 | Release tag plus manual approval                         |
| **Migrations applied**  | `supabase db reset`                                                | Not applied (see 11.6)                                           | Automatically, before the Worker deploys        | Automatically, before the Worker deploys, after approval |

**Staging never holds real member data.** The Phase 1 pilot runs in **production** as a quiet soft launch, before the public announcement.

### 11.3 Branching strategy

- **Trunk-based development.** `main` is always deployable and protected.
- **Short-lived branches** named `feat/ACT-03-create-form`, `fix/…`, or `chore/…`, ideally merged within 1 to 3 days. Use feature flags (environment variables, or the Phase 3 `app_settings` table) to merge incomplete work safely.
- **Squash-merge** with a conventional title (`feat(activities): create form (ACT-03)`).
- **Releases** are git tags (`v0.3.0`) cut from `main`. Hotfixes are a normal PR to `main` plus a patch tag. There are no long-lived release branches.

### 11.4 Pull requests and code review

- **PR template sections:**
  - **What and why** (story IDs).
  - **Screenshots** (mobile and desktop) for UI changes.
  - **Migration?**
  - **RLS or permission change?**
  - **Testing done.**
  - **Rollback notes.**
- **Required to merge:**
  - 1 approving review.
  - All required checks green.
  - The branch is up to date with `main`.
- **Second reviewer, a database-literate technical owner,** is required for any change to migrations, policies, `SECURITY DEFINER` functions, auth, or middleware.
- **Review checklist:**
  - Authorization enforced in Postgres, not only in the UI.
  - No secret-key usage outside `admin.ts`.
  - No `set:html` with user content.
  - Mobile layout checked at 375 px.
  - Accessible names present.
  - Copy follows the voice guide.
- **Keep PRs small** (about 400 changed lines or fewer, excluding generated types). Split by vertical slice.

### 11.5 Automated checks (GitHub Actions)

```mermaid
flowchart LR
  PR["Pull request"] --> L["lint and format"]
  PR --> T["typecheck<br/>astro check"]
  PR --> U["unit tests<br/>Vitest"]
  PR --> DB["database job<br/>supabase start, db reset,<br/>pgTAP, advisors, types drift"]
  PR --> B["build<br/>CLOUDFLARE_ENV=staging"]
  B --> E["e2e and a11y<br/>Playwright mobile + axe<br/>vs local stack"]
  B --> PV["preview deploy<br/>wrangler versions upload<br/>comment URL on PR"]
  L & T & U & DB & E --> M{"merge to main"}
  M --> S["deploy-staging<br/>db push, then wrangler deploy,<br/>then smoke tests"]
  S --> R{"release tag<br/>+ approval"}
  R --> P["deploy-production<br/>db push, then wrangler deploy,<br/>then smoke tests"]
```

| Job                                                                                                   | Runs on                                                        | Required to merge | Typical time |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------- | ------------ |
| Lint and format (ESLint, Prettier)                                                                    | PR                                                             | ✅                | under 1 min  |
| Typecheck (`astro check`)                                                                             | PR                                                             | ✅                | about 1 min  |
| Unit (Vitest)                                                                                         | PR                                                             | ✅                | about 1 min  |
| Database (local Supabase, migrations from zero, `seed.sql`, pgTAP, lint, generated-types drift check) | PR                                                             | ✅                | 3 to 4 min   |
| Build                                                                                                 | PR                                                             | ✅                | about 1 min  |
| End-to-end and accessibility at one size (Playwright: Pixel 7; axe)                                   | PR                                                             | ✅                | about 3 min  |
| End-to-end and accessibility at every size (Playwright: iPhone SE, Pixel 7, desktop; axe)             | Merge to `main`                                                | —                 | 5 to 7 min   |
| Lighthouse CI budgets                                                                                 | PR (label `perf`) and nightly                                  | Advisory          | about 2 min  |
| Preview deploy                                                                                        | PR (same-repository branches only, since forks get no secrets) | —                 | about 1 min  |
| OWASP ZAP baseline scan against staging                                                               | Nightly                                                        | Advisory          | about 5 min  |

A pull request runs every end-to-end test at one size, Pixel 7, since FABA is for phones first. That catches a change that breaks another feature before it merges, in about half the time. After a merge, `main` runs them at all three sizes, which is where WebKit (standing in for Safari) and the desktop layout are checked. A newer merge cancels a run that's still going, so merging several pull requests in a row runs them once. A failure there shows on the commit in `main`, and by default GitHub emails whoever merged.

### 11.6 Preview deployments

- **How:** each PR push builds with the staging configuration and runs `wrangler versions upload` (with a per-PR preview alias) against the `faba-staging` Worker. This produces a preview URL without changing what staging serves. A bot comment on the PR shows the URL.
- **Auth:** the staging Supabase project's redirect allow-list includes the preview URL pattern (a wildcard on the `workers.dev` preview host). Google's OAuth client only needs Supabase's callback URL, so previews need no Google changes.
- **Database:** previews share the **staging database**. As a result:
  - PRs **without** migrations get fully working previews.
  - PRs **with** migrations are verified by the CI database job (local Supabase from zero plus pgTAP). The preview is labeled "UI against current staging schema", and reviewers test the migration locally.
  - Supabase Branching (a per-PR database, a paid feature) can be adopted later if migration-heavy PRs become common. Record that as an ADR.
- **Data:** previews use the same synthetic staging data. Treat preview URLs as semi-public. They require sign-in, but must never show real data.

### 11.7 Staging

- **Deploys automatically on merge to `main`:**
  1. `supabase db push` to the staging project.
  2. `CLOUDFLARE_ENV=staging astro build`.
  3. `wrangler deploy`.
  4. Smoke tests: landing loads, `/healthz` returns OK, protected routes redirect to sign-in, and the Google redirect starts.
- **Purpose:**
  - Integration with real Google OAuth (a manual checklist for auth-touching releases, Section 12.5).
  - Demos to the board.
  - Rehearsing migrations before production.
- **Data:** synthetic data is reset by a manual `seed-staging` workflow when needed.

### 11.8 Production deployment

1. **Cut a release.** A maintainer creates a GitHub Release (tag `vX.Y.Z`) from `main`. Release notes are generated from PR titles.
2. **Approve.** The `deploy-production` workflow targets the `production` GitHub Environment, which requires approval from a technical owner (and the product owner for phase releases).
3. **Migrate.** `supabase db push` to production. For risky migrations, the runbook first takes an on-demand backup.
4. **Deploy.** Build with `CLOUDFLARE_ENV=production`, then `wrangler deploy`. For high-risk releases, use a gradual rollout (`wrangler versions deploy`, at 10% and then 100%).
5. **Verify.** Run the production smoke tests and manually sign in with a real `@byui.edu` account.
6. **Announce** in the board's channel, with a link to the release notes.

**Timing:** release when a maintainer is around for the next 2 hours. Avoid Fridays and exam weeks.

### 11.9 Database migrations

- **Authoring:** `supabase migration new <name>` (handwritten SQL), or `supabase db diff` from local changes. Review the SQL in the PR, because generated SQL still needs a human read.
- **Rules:**
  1. **Forward-only.** Never edit a migration that has run in staging. Write a new one.
  2. **Expand, then contract.** Add the new column or table, deploy code that uses both, backfill, deploy code that uses only the new one, then remove the old one in a **later** release. The previously deployed Worker must always work against the new schema, which is what makes Worker rollback safe.
  3. **Same-PR requirements.** Every new table in the same PR gets: RLS enabled, grants, policies, indexes for policy columns, and pgTAP tests.
  4. **Idempotent seeds.** Reference data (categories, tags) is seeded in migrations with `ON CONFLICT DO NOTHING`. Fake data lives only in `seed.sql`.
  5. **Jobs as code.** `pg_cron` schedules are created in migrations.
- **Order:** migrations always run **before** the Worker deploys, in both staging and production.
- **Drift check:** a nightly job runs `supabase db diff` against staging and alerts if anyone changed the schema by hand in the dashboard.

### 11.10 Environment variables and secrets

| Name                                                                    | Kind                                                  | Stored in                                                                                     | Environments        | Used by                                                       |
| ----------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------- |
| `SITE_URL`                                                              | var                                                   | `wrangler.jsonc` per environment                                                              | all                 | Redirects, `.ics` URLs                                        |
| `SUPABASE_URL`                                                          | var                                                   | `wrangler.jsonc` per environment                                                              | all                 | Server client                                                 |
| `SUPABASE_PUBLISHABLE_KEY`                                              | var (public by design, but still server-only in FABA) | `wrangler.jsonc` per environment                                                              | all                 | Server client                                                 |
| `SUPABASE_SECRET_KEY`                                                   | **secret**                                            | `wrangler secret put`; locally, `.dev.vars`                                                   | all                 | `admin.ts` only                                               |
| `ALLOWED_EMAIL_DOMAIN`                                                  | var (`byui.edu`)                                      | `wrangler.jsonc`                                                                              | all                 | Callback check. A CI test asserts it matches the SQL function |
| `SENTRY_DSN`                                                            | secret                                                | `wrangler secret`                                                                             | staging, production | Error tracking                                                |
| `LOG_LEVEL`, feature flags                                              | var                                                   | `wrangler.jsonc`                                                                              | all                 | —                                                             |
| `CALENDAR_FEED_PEPPER`                                                  | secret                                                | `wrangler secret`                                                                             | all (Phase 3)       | Token hashing                                                 |
| `VAPID_PUBLIC_KEY`                                                      | var                                                   | `wrangler.jsonc` per environment; locally `.dev.vars`, made by `npm run setup:dev-vars`       | all (Phase 6)       | Web Push: browsers subscribe with it (NOTIF-20)               |
| `VAPID_PRIVATE_KEY`                                                     | **secret**                                            | `wrangler secret put`; locally `.dev.vars`                                                    | all (Phase 6)       | Web Push: signs each push. Push is off without it             |
| Google OAuth client ID and secret                                       | secret                                                | Supabase project Auth settings; locally `supabase/.env` read by `config.toml` through `env()` | per environment     | Supabase Auth                                                 |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`                         | secret                                                | GitHub Environment secrets                                                                    | staging, production | CI deploys                                                    |
| `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD` | secret                                                | GitHub Environment secrets                                                                    | staging, production | `supabase db push`                                            |

**Rules:**

- **Nothing secret is committed.** Commit `.dev.vars.example` and `supabase/.env.example` with placeholder values.
- **All variables are declared in Astro's `env.schema`,** so a missing variable fails at startup.
- **Accounts are organization-owned.** Cloudflare, Supabase, Google Cloud, and GitHub accounts belong to a FABA organization with at least 2 owners, never a single personal account.
- **Rotate** the Supabase secret key and the Cloudflare token when a maintainer leaves, following a runbook.
- **Use new-style keys from day one.** Supabase is phasing out the legacy `anon` and `service_role` keys, so start with the publishable and secret keys.
- **Keep auth settings in code if possible.** Consider managing hosted Supabase Auth settings with `supabase config push`. Otherwise, document every dashboard setting in `docs/runbooks/supabase-settings.md`.

### 11.11 Rollbacks

| What broke                     | Action                                                                                                                                                               | Time         |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Worker code                    | `wrangler rollback`, or re-run the production workflow for the previous tag. Safe because migrations are expand/contract                                             | Minutes      |
| A gradual rollout looks bad    | Shift 100% back to the previous version with `wrangler versions deploy`                                                                                              | Minutes      |
| A migration bug (no data loss) | Write a forward-fix migration and ship it through the normal pipeline (expedited review)                                                                             | Under 1 hour |
| Data corruption or loss        | Stop writes using the maintenance flag (middleware serves a read-only banner), restore with point-in-time recovery or the backup runbook, and communicate to members | Hours        |
| A risky feature misbehaving    | Turn off its feature flag (for example, board announcements)                                                                                                         | Minutes      |

### 11.12 Monitoring after deployment

- **Automatically:** smoke tests run, and the workflow fails loudly (with a notification) if any check fails.
- **For 30 minutes after every production deploy,** the deployer watches:
  - Worker error rate and p95 latency.
  - Supabase API errors and RLS denials (`42501`).
  - Auth callback failures.
- **Before a phase release:** review the Supabase Security and Performance Advisors (zero new findings), and check `pg_cron` job runs.
- **Within 48 hours:** record each release's outcome in its GitHub Release (any incidents, follow-ups).

---

## 12. Testing strategy

### 12.1 Overview

| Type             | Tools                                                                   | Primary scope                                                                                       | When it runs                                          |
| ---------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Unit             | Vitest                                                                  | Validation schemas, time and date helpers, error mapping, notification templates, `next` validation | Every PR                                              |
| Integration      | Vitest with local Supabase                                              | Actions → RPC → database, including quotas, concurrency, and notification fan-out                   | Every PR                                              |
| Database and RLS | pgTAP (`supabase test db`)                                              | Every policy, grant, function, and constraint                                                       | Every PR                                              |
| End-to-end       | Playwright (mobile and desktop projects)                                | Core journeys J1 to J8                                                                              | Every PR (local stack); smoke tests after each deploy |
| Accessibility    | axe (`@axe-core/playwright`), plus manual screen-reader testing         | Every page in the e2e suite                                                                         | Every PR (automated); each phase release (manual)     |
| Performance      | Lighthouse CI, k6, `EXPLAIN ANALYZE`                                    | Page budgets, server latency, query plans                                                           | PRs labeled `perf`; nightly; before phase releases    |
| Security         | RLS matrix, ZAP baseline, dependency and secret scanning, manual review | Authorization, headers, dependencies                                                                | Every PR, nightly, and each phase release             |
| User acceptance  | A pilot cohort with scripted tasks                                      | Real-world usability                                                                                | Each phase release                                    |

**Definition of "tested" for a story:**

- Its acceptance criteria are covered by automated tests at the lowest sensible level.
- Any new table, policy, or function has pgTAP coverage.
- Must Have journeys have an e2e test.
- axe reports no violations.

### 12.2 Unit testing

- **Pure logic only:** Zod schemas (boundary lengths, time rules), relative-date formatting and "this weekend" ranges in `America/Denver` (including daylight saving dates), deep-link `next` validation (attack strings), the DB-error-to-message mapping, notification template rendering for every type (snapshot tests), and recurrence expansion (Phase 3).
- **Target:** at least 90% line coverage for `src/lib/**`. There is no coverage target for `.astro` templates, which e2e tests cover instead.

### 12.3 Integration testing

- Run against the local Supabase started by CI, using the seeded personas.
- **Examples:**
  - `create_activity` respects the quota, and repeated idempotency keys return the same row.
  - 20 parallel `rsvp()` calls never exceed capacity, and the counts match the RSVP rows (Phase 2).
  - Cancelling notifies exactly the going and maybe attendees, and not the person who cancelled (Phase 2).
  - Deduplication collapses repeated edits within the window (Phase 2).
  - `delete_my_account` anonymizes the member's content and cascades their personal data.
  - Actions map database errors to the right `ActionError` codes.

### 12.4 End-to-end testing

- **Playwright projects:** iPhone SE (375 px, small-screen worst case), Pixel 7, iPad Mini, and desktop Chrome. Playwright's WebKit engine stands in for Safari.
- **Core suite (Phase 1):**
  - Sign in (test auth) → welcome → discover.
  - Category chip filter.
  - Create activity → detail page → edit → cancel → restore.
  - RSVP → undo → withdraw.
  - Attendee list.
  - Report → moderator hides it → hidden from another member.
  - Suspended member is blocked.
  - Sign out → Back button does not reveal private pages.
- **No-JS checks:** run key flows (RSVP, create) with JavaScript disabled to prove progressive enhancement.
- **Smoke suite** (`@smoke` tag) runs after every staging and production deploy, without sign-in: landing loads, `/healthz` returns OK, protected routes redirect, and the Google redirect URL is well-formed.

### 12.5 Authentication testing

- **Automated (local and CI):** the local Supabase enables the email/password provider for **seeded test users only**. Staging and production configurations never enable it, and a CI assertion checks this in the configuration. Playwright's global setup signs in each persona through `@supabase/ssr` and saves the resulting cookies as storage state, so the app contains **no test-only login route**.
- **Hook and domain tests (pgTAP):** call the before-user-created function directly with the following emails and assert the result for each:
  - `a@byui.edu`
  - `A@BYUI.EDU`
  - `a@student.byui.edu`
  - `a@byui.edu.evil.com`
  - `a@gmail.com`
  - an empty string
  - a missing email
- **Middleware tests:**
  - An expired access token is refreshed and new cookies are written.
  - A forged or tampered JWT is rejected.
  - A JWT with a non-`byui.edu` email signs the user out.
  - A suspended or ineligible status redirects.
  - `next` values such as `//evil.com`, `https://evil.com`, and `/\evil.com` fall back to `/`.
- **Manual checklist** (staging and production, for every release that touches auth), using a real `@byui.edu` account and a personal Gmail account:
  - First sign-in.
  - Returning sign-in.
  - Rejection.
  - Try a different account.
  - Deep link.
  - Sign out.
  - Sign-in from an in-app browser.
  - Sign-in on iOS Safari and on Android Chrome.

### 12.6 Mobile and responsive testing

- **Automated:** Playwright screenshot comparisons per breakpoint (320, 375, 768, 1024, and 1440 px) for key pages. Fail on horizontal overflow (an `element.scrollWidth > clientWidth` check).
- **Real devices,** before each phase release: at least one current iPhone (Safari) and one mid-range Android phone (Chrome), on cellular data. Include iOS large text and Android font scaling at 200%.
- **One-handed review:** confirm the primary action on each screen is within the bottom third of the screen.

### 12.7 Accessibility testing

- **Automated:** axe on every page and dialog state visited by e2e tests. Zero violations at WCAG 2.2 A and AA levels is a merge requirement.
- **Manual:**
  - Keyboard-only pass (focus order, visible focus, dialogs).
  - VoiceOver (iOS) and TalkBack (Android) pass on the core journeys.
  - 200% zoom.
  - `prefers-reduced-motion`.
- **Design-time:** contrast checks on design tokens in both themes.
- **UAT:** include at least one assistive-technology user in the pilot if possible.

### 12.8 Security testing

- **Authorization (the highest risk):**
  - The RLS matrix (12.9).
  - E2E "direct access" tests: as member B, call A's `update_activity` Action and the Data API directly with B's own token. Assert a refusal in both cases.
- **`SECURITY DEFINER` checklist** for every definer function:
  - `search_path = ''` is set.
  - The function asserts `is_active_member()` and its specific permission.
  - Inputs are validated.
  - Privileged actions are audit-logged.
  - The function has pgTAP coverage.
- **Headers:** an automated assertion of the CSP, HSTS, `noindex`, and `Cache-Control` values on representative responses.
- **Scanning:**
  - Dependabot and `npm audit` (fail on high severity).
  - GitHub secret scanning with push protection.
  - A nightly OWASP ZAP baseline scan of staging.
- **Phase release review:** an OWASP ASVS Level 1 self-assessment checklist, kept in `docs/security-checklist.md`.

### 12.9 Database and RLS testing

- **Tooling:** pgTAP via `supabase test db`, with helper functions to create users and impersonate them (by setting the `authenticated` role and JWT claims within a transaction).
- **The RLS matrix:**
  - **Personas:** anon, ineligible-email JWT, suspended, member, organizer, going attendee, non-attendee, moderator, admin.
  - **Coverage:** each table and each operation (select, insert, update, delete) and each RPC.
  - **Assertions:** the expected rows or error. These tests are table-driven, so adding a persona or table is one line.
- **Global assertions:**
  - Every table in `public` has RLS enabled.
  - `anon` has no table privileges.
  - No `public` function is `SECURITY DEFINER` without `search_path` set.
- **Function tests:** capacity, quotas, deduplication, cancellation fan-out, waitlist promotion (Phase 3), recurrence generation across daylight saving changes (Phase 3), and standings (Phase 4).
- **Migration tests:** CI rebuilds the database from zero on every PR. The nightly drift check covers staging.

### 12.10 Performance testing

- **Budgets** (Lighthouse CI, mobile emulation, throttled 4G):
  - Largest Contentful Paint under 2.0 seconds.
  - Total Blocking Time under 200 ms.
  - Cumulative Layout Shift under 0.1.
  - JavaScript at most 30 KB gzipped.
  - CSS at most 25 KB gzipped.
  - Measured on landing, discover, activity detail, and create.
- **Server:** a k6 test against staging before each phase release: 100 virtual users browsing, plus 20 RSVPing and creating concurrently. Targets: p95 server time under 500 ms and an error rate under 0.5%.
- **Queries:** seed 10,000 activities and 100,000 RSVPs locally, then run `EXPLAIN ANALYZE` on the feed, search, Plans, and unread-count queries as an authenticated persona (so the RLS cost is included). There must be no sequential scans on the large tables.
- **Real users:** watch real-user metrics in Cloudflare Web Analytics after each release.

### 12.11 User acceptance testing

- **Cohort:** about 25 faculty:
  - Board members.
  - Full-time and part-time faculty.
  - At least 3 remote or online faculty.
  - Mixed ages and comfort levels with technology.
  - An assistive-technology user if possible.
- **Format:** a 2-week soft launch in production. Each participant starts with 5 scripted tasks (for example, "Find something to do this weekend and RSVP", "Post a lunch walk for Thursday"), then uses the app freely.
- **Feedback:** a link in the **Me** screen (a short form, or the board's contact details).
- **Exit criteria:**
  - At least 90% of scripted tasks completed without help.
  - A System Usability Scale (SUS) score of 75 or more.
  - No open Severity 1 or 2 issues.
  - The board signs off.

---

## 13. Risks and decisions

### 13.1 Risk register

Likelihood (L) and impact (I) use H, M, and L.

| ID          | Risk                                                                                                          | L   | I   | Mitigation                                                                                                                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------- | --- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R-ADOPT-1   | **Low adoption** (an "empty room" at launch)                                                                  | H   | H   | The board seeds 10 to 15 real activities before the announcement. Launch at the start of a semester. A 60-second, one-tap sign-in. Board announcements through existing channels. Feature "board activities". Measure weekly and talk to non-returning users |
| R-AUTH-1    | **Students or staff also have `@byui.edu` accounts** and get in                                               | M   | M   | Faculty attestation on Welcome. "Not faculty" report reason. Moderators can suspend. If abuse occurs, consider an allow-list of faculty emails from the board (a manual list, not an HR integration). Confirm with IT in Phase 0                             |
| R-AUTH-2    | **The university's Google Workspace blocks unverified third-party OAuth apps**, so sign-in fails for everyone | M   | H   | Request only basic scopes. The Workspace blocked a new production client in November 2026, so production shares staging's (ADR-020). If it blocks that one too, ask IT to allow-list the client ID (ADR-016)                                                 |
| R-AUTH-3    | **Authentication edge cases** (email changes, in-app browsers, departed faculty keeping sessions)             | M   | M   | Identity keyed by user ID; `sync_my_identity()`; four-layer gate; in-app browser detection and guidance; an inactivity timeout; moderators can suspend                                                                                                       |
| R-CONTENT-1 | **Inappropriate content** (offensive, commercial, or unsafe posts)                                            | M   | H   | Guidelines accepted at sign-up; report button everywhere; moderation queue in Phase 1; hide and suspend; audit log; rate limits; plain-text-only content; named moderators with a 2-business-day service target                                              |
| R-NOTIF-1   | **Notification overload** leads members to ignore or mute FABA                                                | M   | H   | No "new activity" notification to everyone. Instead: a "New since last visit" marker, follow-based batches, deduplication windows, per-activity mute, a limit of 2 announcements a month, and per-type preferences in Phase 3. Track mute rates              |
| R-PRIV-1    | **Privacy concerns** (exposing names, attendance, or home addresses)                                          | M   | H   | Nothing public. Email hidden by default. Private details visible only to going attendees and then purged. `not_going` responses never shown. Attendance history private. Plain-language privacy notice. Self-service deletion. No trackers                   |
| R-PERF-1    | **Poor mobile performance**                                                                                   | L   | H   | SSR with almost no JavaScript; system fonts; no embedded maps or images; Smart Placement; budgets enforced in CI; real-device checks                                                                                                                         |
| R-LEAG-1    | **League management becomes complicated**                                                                     | H   | M   | Phase 4 is limited to teams, schedule, scores, and standings. Games reuse activities. No brackets, statistics, or officials. One real league pilots it. Organizer guide. Defer anything not used by the pilot league                                         |
| R-DB-1      | **Database permission errors**: data leaks, or legitimate actions blocked                                     | M   | H   | Writes only through definer RPCs; helper functions; table-driven pgTAP RLS matrix required in CI; CODEOWNERS review; Security Advisor at zero; monitoring of `42501` errors after deploys                                                                    |
| R-SCOPE-1   | **Overbuilding too early** (chat, images, leagues before the basics work)                                     | H   | M   | Phase gates with success metrics. The Won't Have Yet list is reviewed at each phase kickoff. "Make each phase independently usable" is the test. A new feature request needs a story and a metric                                                            |
| R-POL-1     | **University policy, branding, or approval** concerns delay launch                                            | M   | H   | Engage the appropriate office in Phase 0. Use no university logo. Prominent "unofficial" disclaimer. Use an independent domain unless IT offers a subdomain                                                                                                  |
| R-POL-2     | **Members treat FABA as an official channel**                                                                 | M   | M   | Footer disclaimer, guidelines language, and no "official" styling. Board activities are labeled as FABA board activities, not university events                                                                                                              |
| R-SAFE-1    | **Injury or liability at outdoor or sports activities**                                                       | M   | H   | A participation disclaimer (at your own risk, FABA does not supervise) on the guidelines page and on Outdoors and Sports activity pages. Ask about university risk-management requirements in Phase 0. Rideshare features are out of scope                   |
| R-OPS-1     | **Bus factor**: a single volunteer maintainer leaves                                                          | H   | H   | Organization-owned accounts with 2 or more owners; documentation (this document, ADRs, runbooks); boring technology choices; at least 2 people able to deploy                                                                                                |
| R-OPS-2     | **Moderator burnout or slow response**                                                                        | M   | M   | 3 or more moderators, with a rotation; mobile-friendly queue; in-app report notifications (Phase 3); clear, simple guidelines                                                                                                                                |
| R-SEC-1     | **A leaked secret key** (it bypasses RLS)                                                                     | L   | H   | Used in one module only; separate keys per component; GitHub secret scanning; rotation runbook; never sent to the browser (Supabase also blocks secret keys from browsers)                                                                                   |
| R-TECH-1    | **Platform changes** (Astro or adapter major versions, Supabase key deprecation, pricing)                     | M   | M   | Pin versions; Dependabot with grouped updates; read changelogs; new-style Supabase keys from day one; a cost review each semester                                                                                                                            |
| R-TECH-2    | **Time zone and daylight saving bugs** (reminders, "this weekend", recurrence)                                | M   | M   | Store `timestamptz` plus an IANA time zone; compute in the database or a single helper module; unit-test the daylight saving dates; show the time zone when it differs from the viewer's                                                                     |

### 13.2 Decision log

Each ADR has its own file in [`docs/adr/`](adr/README.md). ADRs 001 to 013 are the initial decisions. ADRs 014 to 017 record the Phase 0 answers to the [unresolved questions](#unresolved-questions-to-answer-before-development).

| ADR | Decision                                                                                                                    | Status                                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 001 | `output: 'server'`, with public pages prerendered                                                                           | Accepted                                                       |
| 002 | A single Cloudflare Worker hosts the Astro app; no separate API service; Service Bindings if a second Worker is ever needed | Accepted                                                       |
| 003 | Server-only Supabase access with the user's JWT; no Supabase client in the browser; `HttpOnly` cookies                      | Accepted                                                       |
| 004 | Writes to rule-bearing tables only through `SECURITY DEFINER` RPC functions; direct updates only for self-owned columns     | Accepted                                                       |
| 005 | Four-layer eligibility gate; roles read from the database, not JWT claims                                                   | Accepted. External consent screen, no IT approval (2026-10-29) |
| 006 | `pg_cron` for data jobs                                                                                                     | Accepted                                                       |
| 007 | Notification model: per-recipient rows, typed payload snapshots, one creation path, deliveries per channel later            | Accepted                                                       |
| 008 | Denormalized RSVP counts maintained only by `rsvp()`, with a nightly reconciliation                                         | Accepted                                                       |
| 009 | Previews share the staging database; Supabase Branching deferred                                                            | Accepted, revisit at Phase 3                                   |
| 010 | Basic RSVP and minimal moderation move into Phase 1                                                                         | Accepted (2026-10-29)                                          |
| 011 | No UI framework by default; vanilla progressive enhancement, with Preact only if needed                                     | Accepted                                                       |
| 012 | GitHub Actions (not Cloudflare's Git integration) for CI/CD, to control the migrate-then-deploy order                       | Accepted                                                       |
| 013 | Staging holds only synthetic data; the pilot runs in production                                                             | Accepted                                                       |
| 014 | Replace the Node adapter and Docker Compose Postgres with Cloudflare Workers and Supabase; free tiers until launch          | Accepted. Production plan in ADR-019, its Google client in 020 |
| 015 | Any `byui.edu` account can join; no faculty attestation or allow-list                                                       | Accepted                                                       |
| 016 | FABA runs independently of BYU-Idaho: no IT, branding, risk-management, or policy approvals                                 | Accepted                                                       |
| 017 | Phase 1 serves in-person Rexburg activities only; no "Online" activities or "based in" field                                | Accepted                                                       |
| 018 | Leagues are on hold; FABA starts with basic groups. Leagues are switched off in `src/lib/features.ts`, not removed          | Accepted                                                       |
| 019 | Production starts on Supabase's free plan, kept awake by a daily ping; Pro once there's a budget, 400 MB, or a pause        | Accepted (2026-11-24)                                          |
| 020 | Production shares staging's Google OAuth client, since BYU-Idaho's Google Workspace blocked a new one                       | Accepted (2026-11-27)                                          |

---

## 14. Initial implementation backlog (Iteration 1)

**Iteration 1 goal:** finish Phase 0 and deliver the first vertical slice of Phase 1.

**Exit criteria:**

- A real `@byui.edu` user can sign in on **production**, accept the guidelines, see a feed of activities, post an activity, and view it.
- A Gmail account is rejected, and no account is created for it.
- Every step runs through the full CI/CD pipeline, with RLS tests passing.

**Sizing:** S is at most 0.5 day, M is 1 to 2 days, and L is 3 to 5 days. **Assumption:** 2 developers for about 3 weeks, plus part-time product and UX support.

RSVP, moderation, profile editing, and account deletion are the **next** iteration. Items tagged _stretch_ start only if the core finishes early.

### Product tasks

| ID    | Task                                                                                                                    | Size | Done when                                                  |
| ----- | ----------------------------------------------------------------------------------------------------------------------- | ---- | ---------------------------------------------------------- |
| PRD-1 | Review this document with the board. Confirm the phase changes (ADR-010) and the scope of Phase 1                       | S    | Board sign-off recorded                                    |
| PRD-2 | Drive the [unresolved questions](#unresolved-questions-to-answer-before-development) to decisions with owners and dates | M    | Every question has an answer or a decision date            |
| PRD-3 | Draft community guidelines v1, the participation disclaimer, and the privacy notice                                     | M    | Board-approved text merged into `src/content` or the pages |
| PRD-4 | Recruit the pilot cohort (about 25, mixed: full-time, part-time, remote)                                                | S    | List of names and consent to participate                   |
| PRD-5 | Plan launch content: the board commits to 10 to 15 real activities for launch week                                      | S    | Calendar of seeded activities                              |
| PRD-6 | Set up GitHub Projects with story IDs, a phase field, and a MoSCoW field. Import the Phase 1 stories                    | S    | Board view exists                                          |
| PRD-7 | Define how each Phase 1 success metric will be measured                                                                 | S    | Metric definitions in `docs/metrics.md`                    |

### UX tasks

| ID   | Task                                                                                                                                                           | Size | Done when                                                       |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | --------------------------------------------------------------- |
| UX-1 | **Dropped** (see FND-01). Interview 6 to 10 faculty (at least 3 part-time and 2 remote): how they find activities today, their barriers, what devices they use | —    | —                                                               |
| UX-2 | Low-fidelity wireframes: Landing, Welcome, Not eligible, Discover, Activity detail, Create/Edit, Me                                                            | M    | Reviewed by the team                                            |
| UX-3 | Test the wireframes on phones with 5 faculty against the tap budget (7.2)                                                                                      | S    | Issues logged, wireframes revised                               |
| UX-4 | Design tokens: colors (light and dark, contrast-checked), type scale, spacing, radius, category colors and icons                                               | M    | `tokens.css` spec delivered                                     |
| UX-5 | Component specs: ActivityCard, Chip, BottomNav, Sheet, Toast, EmptyState, form field and error                                                                 | M    | Specs include states (default, pressed, disabled, focus, error) |
| UX-6 | Copy deck v1: buttons, empty states, errors, Not eligible, Welcome, footer disclaimer                                                                          | S    | Copy file reviewed by the board                                 |

### Database tasks

| ID    | Task                                                                                                                                                                | Size | Done when                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ----------------------------------------- |
| DB-1  | Initialize the Supabase CLI project. Local `config.toml` with the Google provider (`env()` secrets), hook configuration, and the test-only password provider        | S    | `supabase start` works from a clean clone |
| DB-2  | Migration: `private` schema and helper functions (`is_allowed_email`, `is_active_member`, `is_moderator`, `is_admin`, `is_activity_organizer`, `can_view_activity`) | M    | pgTAP tests pass                          |
| DB-3  | Migration: `profiles` and `profile_private`, a trigger on `auth.users` insert, column-level grants, and RLS                                                         | M    | RLS matrix tests pass for these tables    |
| DB-4  | Migration: `categories` (with seed data) and `activities` (constraints, indexes, RLS, `idempotency_key`, `version`)                                                 | M    | Constraint and RLS tests pass             |
| DB-5  | The before-user-created hook function, with grants to `supabase_auth_admin`                                                                                         | S    | Domain test cases (12.5) pass             |
| DB-6  | RPCs: `get_session_context`, `sync_my_identity`, `accept_guidelines`, `create_activity`, `update_activity`, `cancel_activity`, `restore_activity`, `get_feed`       | L    | pgTAP and integration tests pass          |
| DB-7  | Revoke all `anon` privileges and set default privileges for future tables. Add global assertions (RLS on every table, no `anon` grants)                             | S    | Global pgTAP assertions pass              |
| DB-8  | `seed.sql` with personas (member, organizer, moderator, admin, suspended) and 50 activities over the next 6 weeks                                                   | S    | Local feed looks realistic                |
| DB-9  | Type generation script, plus a CI drift check                                                                                                                       | S    | CI fails on stale types                   |
| DB-10 | _Stretch:_ `rsvps` and the `rsvp()` function with counts (start of the next iteration)                                                                              | M    | Tests pass                                |

### Authentication tasks

| ID   | Task                                                                                                                                                                                                                             | Size | Done when                                                     |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------- |
| AU-1 | Google Cloud: create an organization-owned project and OAuth clients (dev, staging, production). Configure the consent screen (Internal or External per IT) with the basic scopes                                                | S    | Clients exist. Credentials stored in Supabase per environment |
| AU-2 | Supabase Auth settings per environment: Google provider, site URL, redirect allow-list (including the preview pattern), other providers disabled, hook enabled, refresh rotation, inactivity timeout. Document them in a runbook | S    | Settings verified on staging and production                   |
| AU-3 | `src/lib/server/supabase.ts`: per-request `@supabase/ssr` client with `HttpOnly` cookie options                                                                                                                                  | S    | Unit-tested cookie options                                    |
| AU-4 | Routes: `POST /auth/login` (PKCE, `hd`, `prompt`, `next` cookie), `GET /auth/callback` (exchange, domain and verified checks, `sync_my_identity`), `POST /auth/logout`                                                           | M    | Manual checklist (12.5) passes on staging                     |
| AU-5 | Middleware: `getClaims()`, public-route list, eligibility, session context, redirects (Welcome, Paused, Not eligible), headers                                                                                                   | M    | E2E and middleware tests pass                                 |
| AU-6 | Spikes: Supabase's behavior when a Google account's email changes; in-app browser handling                                                                                                                                       | S    | Findings recorded in ADR-005 notes                            |
| AU-7 | Test auth for CI: Playwright global setup produces storage state per persona through `@supabase/ssr`                                                                                                                             | S    | E2E tests sign in as each persona                             |

### Astro tasks

| ID   | Task                                                                                                                                                     | Size | Done when                                                                        |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------------------------------------------------- |
| AS-1 | Add `@astrojs/cloudflare`; `output: 'server'`; `env.schema`; disable sessions and image transforms; enable prefetch; keep origin checks on               | S    | `astro build` and `astro dev` work on `workerd`                                  |
| AS-2 | Layouts: `PublicLayout`, `AppLayout` (bottom navigation, header, footer disclaimer, skip link)                                                           | M    | Responsive at 320 to 1440 px. axe clean                                          |
| AS-3 | Base styles from the UX-4 tokens: light and dark themes, focus styles, system fonts                                                                      | S    | Visual check plus a contrast test                                                |
| AS-4 | Pages: landing (on-demand; redirects members), about, privacy, and guidelines (prerendered), Not eligible, Paused, Welcome (Action: `accept_guidelines`) | M    | J1 works end to end                                                              |
| AS-5 | Discover: feed grouped by day, category chips in the URL, "Your next plan" placeholder (removed by UI-24), empty state, **Show more**                    | M    | ACT-01 and ACT-06 acceptance criteria pass                                       |
| AS-6 | Activity detail page, including the cancelled banner and the organizer view                                                                              | M    | ACT-02 acceptance criteria pass                                                  |
| AS-7 | Create and Edit form plus Actions: Zod validation, error mapping, idempotency key, local draft, cancel and restore                                       | L    | ACT-03, ACT-04, and ACT-05 acceptance criteria pass, with and without JavaScript |
| AS-8 | Me page (read-only profile and sign out). Editing comes next iteration                                                                                   | S    | AUTH-03 passes                                                                   |
| AS-9 | Error pages: 404, 403, and 500 (with a reference ID)                                                                                                     | S    | Tests pass                                                                       |

### Cloudflare Worker tasks

| ID   | Task                                                                                                                                           | Size | Done when                       |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------- |
| CF-1 | Create the `faba-staging` and `faba` Workers. `wrangler.jsonc` per-environment configuration. Custom domains. Preview URLs enabled for staging | S    | Both environments serve the app |
| CF-2 | Enable observability. Structured logger with request ID and PII rules                                                                          | S    | Logs visible, with no PII       |
| CF-3 | Security headers, CSP, and `Cache-Control` rules in middleware                                                                                 | S    | Header assertions pass          |
| CF-4 | Rate limiting binding and helper. WAF rate-limit rule on `/auth/*`                                                                             | S    | 429 path tested                 |
| CF-5 | Enable Smart Placement. Measure server response time from Idaho and from a remote location                                                     | S    | Numbers recorded in the ADR     |
| CF-6 | `/healthz` endpoint and an external uptime monitor with alerting                                                                               | S    | An alert fires in a test        |

### Testing tasks

| ID   | Task                                                                                                                     | Size | Done when                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------ | ---- | ----------------------------------------- |
| TS-1 | Vitest setup. Unit tests for validation, time helpers, and `next` validation                                             | S    | Running in CI                             |
| TS-2 | Playwright setup: mobile and desktop projects, axe integration, persona storage states                                   | M    | Running in CI against the local stack     |
| TS-3 | E2E: sign in → welcome → discover → filter → create → detail → edit → cancel → restore. Sign out and Back                | M    | Green in CI                               |
| TS-4 | pgTAP RLS matrix scaffold (table-driven) covering profiles, profile_private, categories, and activities for all personas | M    | Green in CI. A documented way to add rows |
| TS-5 | Lighthouse CI with budgets on landing, discover, and detail                                                              | S    | Runs on `perf`-labeled PRs                |
| TS-6 | Manual auth checklist executed on staging and production                                                                 | S    | Checklist results recorded in the release |

### Deployment tasks

| ID   | Task                                                                                                                                                 | Size | Done when                                                |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------------------------- |
| DP-1 | GitHub settings: protect `main` (required checks, 1 review, squash only); `CODEOWNERS`; PR template; Dependabot; secret scanning and push protection | S    | Settings applied                                         |
| DP-2 | `ci.yml`: lint, typecheck, unit, database, build, e2e                                                                                                | M    | Runs under 10 minutes                                    |
| DP-3 | `preview.yml`: `wrangler versions upload` with a per-PR alias, plus a PR comment with the URL                                                        | S    | Preview URL works with Google sign-in                    |
| DP-4 | `deploy-staging.yml`: `db push` → build → deploy → smoke tests                                                                                       | M    | Merge to `main` updates staging automatically            |
| DP-5 | `deploy-production.yml`: release tag → environment approval → `db push` → build → deploy → smoke tests                                               | M    | First production release done                            |
| DP-6 | GitHub Environments and secrets; `.dev.vars.example`; `supabase/.env.example`; secrets runbook                                                       | S    | A new developer runs the app locally in under 30 minutes |
| DP-7 | Runbooks: rollback, backup restore, key rotation, grant moderator, Supabase settings                                                                 | S    | Files exist in `docs/runbooks/`                          |
| DP-8 | Production Supabase project on a paid plan in a US West region. Verify backups. Organization-owned accounts with 2 or more owners                    | S    | Verified by a second person                              |

---

## Unresolved questions to answer before development

Each question had a **recommended default** so work could begin. Phase 0 answered them on 2026-10-29 (FND-02), and the decisions are recorded as ADRs in [`docs/adr/`](adr/README.md). Questions 4 and 7 still have parts open, each with an owner and a date.

1. **Who else has `@byui.edu` Google accounts?** If students or staff do, is a faculty attestation plus moderation acceptable, or does the board want a manually maintained allow-list? _Default: attestation plus moderation._
   - **Answer:** every `byui.edu` email has a Google account, and any of them can join. There's no faculty attestation and no allow-list, because students who take part as teaching assistants and adjuncts are welcome ([ADR-015](adr/015-any-byui-account-can-join.md)).
2. **Will BYU-Idaho IT allow this OAuth app,** and would they host it as an **Internal** Google app (the strongest domain restriction)? _Default: an External app with basic scopes. Ask IT to allow-list the client ID._
   - **Answer:** FABA owns an External app with basic scopes, and IT isn't asked. Accounts outside `byui.edu` are refused at sign-up ([ADR-005](adr/005-eligibility-gate.md), [ADR-016](adr/016-independent-of-byu-idaho.md)).
3. **What university approvals are needed** for the FABA name, any logo use, the domain, and the "unofficial" positioning, and who is the institutional contact? _Default: an independent domain, no university marks, and a prominent disclaimer._
   - **Answer:** none. An independent domain, no university marks, a prominent disclaimer, and no institutional contact ([ADR-016](adr/016-independent-of-byu-idaho.md)).
4. **Who owns FABA operationally?** That means the product owner, 2 or more technical owners, admins, and at least 3 moderators, plus the expected report response time. _Default: 2 admins, 3 moderators, 2 business days._
   - **Answer:** FABA board members own it. The board names the admins and moderators from its own members and sets the report response time. Zack Alvey is the technical owner.
   - **Open:** the names and the response time. Owner: Zack Alvey, with the board, by 2026-11-13. Until then, plan for 2 business days.
5. **How many part-time faculty are remote or online-only,** and should regions beyond Rexburg be first-class? _Default: "Online" activities and "based in" ship in Phase 1. Revisit regions after Phase 2 data._
   - **Answer:** Rexburg only for now. No "Online" activities and no "based in" field in Phase 1. Revisit when remote faculty ask, or after Phase 2 data ([ADR-017](adr/017-rexburg-only-for-now.md)).
6. **Is a participation disclaimer enough** for outdoor and sports activities, or does university risk management require more? _Default: a disclaimer on the guidelines and on Outdoors and Sports pages. No waivers._
   - **Answer:** the default. A disclaimer only, with no waivers and no risk-management review ([ADR-016](adr/016-independent-of-byu-idaho.md)).
7. **Who pays for hosting** (about $30 to $40 a month), and whose payment method and organization owns the accounts? _Default: the FABA board budget, with organization-owned accounts._
   - **Answer:** free tiers for local, preview, and staging until launch ([ADR-014](adr/014-cloudflare-and-supabase-stack.md)).
   - **Open:** who pays for production, and which plan it starts on. Owner: Zack Alvey, with the board, by 2026-11-13. This must be settled before the pilot, which runs in production.
8. **Who is building FABA, how many hours per week, and what is the target launch?** _Default: 2 developers, launching Phase 1 at the start of the next semester._
   - **Answer:** launch Phase 1 as soon as possible, during Fall 2026. The team and hours aren't recorded here.
9. **Should spouses and families be part of activities?** This affects the priority of guest counts and the "Family" category. _Default: guest counts in Phase 2, Family category from Phase 1._
   - **Answer:** the default. The Family category from Phase 1, and guest counts in Phase 2.
10. **Are there institutional privacy or data-retention policies** the privacy notice and the retention table (9.14) must follow? _Default: the retention table in Section 9.14, with self-service deletion._
    - **Answer:** the default. The retention table in Section 9.14 with self-service deletion. No institutional policy applies ([ADR-016](adr/016-independent-of-byu-idaho.md)).
11. **Should the board approve the Phase 1 scope change** (basic RSVP and minimal moderation moved earlier, ADR-010)? _Default: yes._
    - **Answer:** yes. Approved on 2026-10-29 ([ADR-010](adr/010-rsvp-and-moderation-in-phase-1.md)).
