// How members reach the FABA board outside the app (INFO-01): urgent safety concerns, a hidden
// activity or a paused account. The board chooses the address with FND-05. Until then it's null,
// and pages say "the FABA board" without a link.

export const BOARD_EMAIL: 'alveyz@byui.edu' | null = null;

// Where members write for help using FABA when the member guide doesn't answer their question
// (INFO-02). It's shown on Help, so it may get spam: a shared mailbox can take its place here.
export const HELP_EMAIL = 'alveyz@byui.edu';

/**
 * The member guide, at `public/help/`, which `docs/guides/scripts/build-pdf.mjs` writes. Help says how
 * big it is, and a unit test checks the size after each rebuild.
 */
export const MEMBER_GUIDE = { href: '/help/faba-member-guide.pdf', size: '5 MB' } as const;

/** The categories whose activities show the participation disclaimer (ADR-016, R-SAFE-1). */
export const PHYSICAL_CATEGORIES = ['outdoors', 'sports'];
