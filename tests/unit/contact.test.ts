import { statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MEMBER_GUIDE } from '../../src/lib/contact';

// Help (INFO-02) links to the member guide and says how big it is, so the size has to follow the PDF
// each time docs/guides/scripts/build-pdf.mjs rebuilds it.
describe('the member guide', () => {
  it('is in public/ where Help links to it, and Help gives its size in whole megabytes', () => {
    const { size } = statSync(new URL(`../../public${MEMBER_GUIDE.href}`, import.meta.url));
    expect(MEMBER_GUIDE.size).toBe(`${Math.max(1, Math.round(size / 1_000_000))} MB`);
  });
});
