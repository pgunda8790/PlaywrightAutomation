import { test } from '@playwright/test';
import '../../../utils/Screenshothooks';

// [EMAIL-001] .. [EMAIL-002]. No email-delivery verification infrastructure
// exists anywhere in this suite (no inbox polling, no SFMC API access) — the
// confirmation-email-related UI checks that ARE achievable without actual
// email access live in REG-013/REG-014 instead (page notification text,
// "Return to Portal" link).
test.describe('Email Communications', () => {

  test('[EMAIL-001] Staff can compose a custom email to event participants and confirm it sends with the customized content intact', async () => {
    test.skip(true, 'No email-composition admin UI has been explored anywhere in this suite, and verifying delivery needs inbox/SFMC access this suite doesn\'t have.');
  });

  test('[EMAIL-002] Enabling the registration email alert option on an event sends alert emails as registrations occur', async () => {
    test.skip(true, 'No email-delivery verification infrastructure exists in this suite — needs inbox polling or SFMC API access not currently available.');
  });

});
