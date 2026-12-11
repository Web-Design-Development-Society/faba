// Builds public/help/faba-member-guide.pdf from faba-member-guide.html (docs/guides/README.md).
// FABA serves it from there, linked from Help (INFO-02), so that's the only copy:
//
//   node docs/guides/scripts/build-pdf.mjs
//
// Each page is a fixed US Letter page, so it first checks that every picture loads and that no
// page's text runs past its bottom, and says how full each page is. It stops without a PDF if
// anything's wrong. --pages saves a PNG of each page in docs/guides/pages/ (ignored by git) too.
/* global document -- used only in callbacks that run inside the page */
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const GUIDE = new URL('../faba-member-guide.html', import.meta.url);
const PDF = new URL('../../../public/help/faba-member-guide.pdf', import.meta.url);
const pictures = process.argv.includes('--pages');

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 816, height: 1056 } });
await page.emulateMedia({ media: 'print' });
await page.goto(GUIDE.href, { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);

const { missing, fill, anton } = await page.evaluate(() => ({
  missing: [...document.images].filter((img) => !img.naturalWidth).map((img) => img.src),
  // How much of each page's body its content uses, and by how much it overflows.
  fill: [...document.querySelectorAll('.page')].map((page, i) => {
    const body = page.querySelector('.body');
    const top = body.getBoundingClientRect().top;
    const bottom = Math.max(
      ...[...body.querySelectorAll('*')].map((el) => el.getBoundingClientRect().bottom)
    );
    return {
      page: i + 1,
      used: Math.round((100 * (bottom - top)) / body.clientHeight),
      over: Math.max(
        body.scrollHeight - body.clientHeight,
        Math.ceil(bottom - top - body.clientHeight)
      ),
    };
  }),
  anton: document.fonts.check('12px Anton'),
}));

console.log(fill.map(({ page, used }) => `p${page} ${used}%`).join('  '));
const problems = [
  ...missing.map((src) => `A picture doesn't load: ${decodeURIComponent(src)}`),
  ...fill
    .filter(({ over }) => over > 1)
    .map(({ page, over }) => `Page ${page} runs ${over}px over.`),
  ...(anton ? [] : ['The Anton font did not load. Run npm install.']),
];

if (pictures) {
  const dir = new URL('../pages/', import.meta.url);
  mkdirSync(dir, { recursive: true });
  const sections = await page.locator('.page').all();
  for (const [i, section] of sections.entries()) {
    await section.screenshot({
      path: new URL(`page-${String(i + 1).padStart(2, '0')}.png`, dir).pathname,
    });
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  await browser.close();
  process.exit(1);
}

mkdirSync(new URL('.', PDF), { recursive: true });
await page.pdf({ path: PDF.pathname, preferCSSPageSize: true, printBackground: true });
await browser.close();
console.log(`Saved ${PDF.pathname}, ${fill.length} pages.`);
