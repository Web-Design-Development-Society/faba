# Member guide

The FABA member guide is a 29-page PDF guide to FABA for members who aren't technical: signing in,
finding activities, RSVPs, comments, posting and hosting, groups, alerts, the Me page, putting FABA
on a phone's home screen (with push), reporting, deleting an account, and a closing page on what
moderators and admins do.

It's built from `faba-member-guide.html`. Each `<section class="page">` in it is one US Letter page.
To change the words, edit the HTML and build the PDF again (step 6). The other steps are only for
new pictures.

FABA serves the PDF at `/help/faba-member-guide.pdf`, and its Help page links to it (INFO-02). The
build writes it straight to `public/help/faba-member-guide.pdf`, so that's the only copy: there's
none in this folder. Help gives its size, from `MEMBER_GUIDE` in `src/lib/contact.ts`. If a rebuild
changes the size in whole megabytes, `npm test` fails until that's updated.

## What's here

| Path                                | What it is                                                       |
| ----------------------------------- | ---------------------------------------------------------------- |
| `faba-member-guide.html`            | The guide's source: text, layout and print styles                |
| `public/help/faba-member-guide.pdf` | The built guide, outside this folder, which FABA serves          |
| `screens/`                          | Phone screenshots the guide uses                                 |
| `scripts/demo-data.mjs`             | Adds the made-up activities, group, comments and report it shows |
| `scripts/screenshots.mjs`           | Takes the phone screenshots (all but the four `ios-*.jpg`)       |
| `scripts/build-pdf.mjs`             | Checks every page fits, then prints the PDF                      |
| `scripts/local.mjs`                 | Local addresses and sign-in shared by the scripts                |

## Pictures come from the local app only

Every screenshot is taken from the app running on this computer against local Supabase, signed in as
the seeded test personas (`supabase/seed/local_accounts.sql`) and one made-up extra, "Sid Seller",
that `demo-data.mjs` creates. Never take pictures of tofaba.org or staging, and never put a real
member's name, photo or post in the guide.

## Updating the pictures

1. Start local Supabase from a clean seed, as in `docs/runbooks/local-supabase.md`:

   ```bash
   npx supabase start
   npx supabase db reset
   ```

   `db reset` wipes the local database and reloads the seed. It never touches staging or production.

2. Start the app with `npm run dev`, at http://localhost:4321.

3. Add the demo content (once per reset):

   ```bash
   node docs/guides/scripts/demo-data.mjs
   ```

4. Take the screenshots, all of them or only the ones named:

   ```bash
   node docs/guides/scripts/screenshots.mjs
   node docs/guides/scripts/screenshots.mjs discover rsvp-sheet
   ```

   Dates in the pictures follow today's date, so take them all again together.

5. The four iPhone pictures (`screens/ios-menu.jpg`, `ios-share.jpg`, `ios-add.jpg` and
   `ios-home.jpg`) are taken by hand in the iOS Simulator, because they show Safari and the Home
   Screen rather than FABA itself:
   - Build and serve the app without the dev toolbar: `npm run build`, then
     `npx astro preview --port 4330`.
   - In the Simulator's Safari, open http://localhost:4330/ and capture: the address-bar menu with
     **Share**; the share sheet after **View More**, showing **Add to Home Screen**; the
     **Add to Home Screen** screen with **Open as Web App** on; and the Home Screen with the FABA
     icon.
   - Make each one a JPEG 1740 pixels tall, for example
     `sips -s format jpeg -s formatOptions 82 -Z 1740 in.png --out docs/guides/screens/ios-menu.jpg`.

   The guide's iPhone steps follow Safari on iOS 27. When Apple moves things, change the steps on
   the "FABA on your home screen" page to match.

6. Build the PDF:

   ```bash
   node docs/guides/scripts/build-pdf.mjs
   ```

   It saves `public/help/faba-member-guide.pdf`. It stops with an error if a picture is missing or a
   page's content runs past the bottom. It also prints how full each page is. Add `--pages` to save
   each page as a PNG in `docs/guides/pages/` (ignored by git) to look over the layout.
