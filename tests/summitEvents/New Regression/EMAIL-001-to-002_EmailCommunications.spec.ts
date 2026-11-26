import { test } from '@playwright/test';
import '../../../utils/Screenshothooks';

// [EMAIL-001] .. [EMAIL-002]. No email-delivery verification infrastructure
// exists anywhere in this suite (no inbox polling, no SFMC API access) — the
// confirmation-email-related UI checks that ARE achievable without actual
// email access live in REG-013/REG-014 instead (page notification text,
// "Return to Portal" link).
test.describe('Email Communications', () => {

  // ── JIRA STORY: UEP-150 (PPV, not Done) — Event Registration Email Confirmation ──
  // Validation points: NOT AUTOMATED. No email-composition admin UI has been
  // explored in this suite (SFMC/marketing-cloud tooling, not a page on the
  // public Experience Cloud site) and verifying delivery needs inbox/SFMC
  // access this suite doesn't have.
  // ──────────────────────────────────────────────────────────────
  //
  // Jira cross-check (UEP-150, "Event Registration Email Confirmation", still
  // in PPV as of 2026-11-12 — not actually Done): this tracker description
  // ("compose a custom email... confirm it sends") doesn't map to a single
  // story with that AC anywhere in UEP — it reads as the general SFMC
  // confirmation-email capability, which is admin/marketing-cloud tooling
  // with no UI surfaced inside the Summit Experience Cloud site this suite
  // automates. Genuinely outside this suite's reach without SFMC credentials.
  test('[EMAIL-001] Staff can compose a custom email to event participants and confirm it sends with the customized content intact', async () => {
    test.skip(true, 'No email-composition admin UI has been explored anywhere in this suite (this is SFMC/marketing-cloud tooling, not a page on the public Experience Cloud site this suite automates), and verifying delivery needs inbox/SFMC access this suite doesn\'t have.');
  });

  // ── JIRA STORY: UEP-1884 (Done) — Event Registration Email Alert ──
  // Validation points: NOT AUTOMATED (confirmed working in prod via QA sign-
  // off instead). BCC configuration/delivery is entirely SFMC-side with no
  // UI on the public registration flow — needs inbox polling or SFMC API
  // access this suite doesn't have.
  // ──────────────────────────────────────────────────────────────
  //
  // Jira cross-check (UEP-1884, Done 2026-10-28): confirmed working in prod
  // via QA's own comment ("Business users are able to receive BCCs of reg
  // emails"). The BCC address is admin-configured server-side (SFMC-side,
  // synced from CRM per UEP-2070/2416) with no UI on the public registration
  // flow this suite touches to configure or verify it from — confirming the
  // alert actually arrived needs the same inbox/SFMC access EMAIL-001 does.
  test('[EMAIL-002] Enabling the registration email alert option on an event sends alert emails as registrations occur', async () => {
    test.skip(true, 'UEP-1884 is Done and confirmed working in prod (QA: "Business users are able to receive BCCs of reg emails"), but the BCC configuration and delivery are entirely SFMC-side with no UI on the public registration flow this suite automates — needs inbox polling or SFMC API access not currently available to verify delivery.');
  });

});
