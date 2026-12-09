import { test } from '@playwright/test';
import { draftAllKnownSummitEvents } from '../../utils/summitHelpers/summitEventSetupHelper';

// Safety-net cleanup: parks every Summit event the "Summit Registration" data
// sheet knows about back to Draft, regardless of which spec actually touched
// it last. Run this after any Summit test run — including one that was
// stopped mid-way or crashed — since those are exactly the cases where a
// spec's own afterAll (which normally does this) never got a chance to run.
// Run with the matching TEST_ENV, e.g.
// `TEST_ENV=ueptest npx playwright test tests/_draftAllSummitEvents.spec.ts --project=chromium`
test('park every known Summit event back to Draft', async () => {
  const results = await draftAllKnownSummitEvents();
  const failures = results.filter(r => r.error);

  console.log(`Checked ${results.length} known Summit event(s): ${results.length - failures.length} ok, ${failures.length} failed.`);
  for (const failure of failures) {
    console.error(`❌ "${failure.eventName}": ${failure.error}`);
  }
});
