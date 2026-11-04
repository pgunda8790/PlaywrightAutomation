import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { summitRegistrationPage } from '../../../pages/summitEvents/summitRegistrationPage';
import {
  verifyEventAvailabilityAndDate,
  openMultiLevelRegistrationForm,
  selectMultiLevelInstances,
  completeMultiLevelYourInformationStep,
  makeUniqueEmail,
} from '../../../utils/summitHelpers/summitRegistrationHelper';
import { ensureSummitEventReady, reactivateSummitEvent, markSummitEventDraft } from '../../../utils/summitHelpers/summitEventSetupHelper';

const EVENT_NAME = 'Multi-Level Event Automation';
// Same fixture instance used by the other Multi-Level specs (UEP-SUMMIT-09/
// 11/31/51/64/87) — picked deliberately free of the known overlapping-time
// pair (UEP-SUMMIT-27) so this test isn't affected by that live defect.
const SELECTED_INSTANCE = 'Future Leaders Networking Session';

test.describe('Summit Event Registration for various types', () => {

  test.afterAll(async () => {
    await markSummitEventDraft(EVENT_NAME);
  });

  test('[UEP-SUMMIT-01] Multi-Level Summit Event needs to be created', async () => {
    const eventId = await ensureSummitEventReady(EVENT_NAME);
    expect(eventId).toBeTruthy();
  });

  // Scoped to the forward flow only (instance selection -> Tickets). A Back-
  // button check is deliberately left out here, unlike UEP-SUMMIT-90's
  // single-event version — there's no confirmed evidence yet of what step
  // Back actually returns to from a Multi-Level event's Tickets step, and
  // guessing would risk asserting behavior nobody has verified live.
  test('[UEP-SUMMIT-66] Verify the step indicator is shown and updates during Multi-Level registration', async ({ page }) => {
    await reactivateSummitEvent(EVENT_NAME);
    const registerData = { EventName: EVENT_NAME, FirstName: 'Priya', LastName: 'Nair', Email: makeUniqueEmail('priyanair_summit66@bu.edu') };
    await page.goto(process.env.summitEventUrl!);
    await page.waitForLoadState('domcontentloaded');

    const register = new summitRegistrationPage(page, registerData);
    await verifyEventAvailabilityAndDate(page, register, registerData);
    await openMultiLevelRegistrationForm(page, register);

    // The Multi-Level component folds instance selection into the "Your
    // Information" step itself (see multiLevelFirstName's own comment in the
    // page object) — the step indicator should already read "Your
    // Information" here, before any instance is checked.
    await expect(register.activeStepLabel, 'Step indicator should show "Your Information" on the instance-selection screen').toHaveText('Your Information');

    await selectMultiLevelInstances(register, [SELECTED_INSTANCE]);
    await completeMultiLevelYourInformationStep(register, registerData);

    await expect(register.activeStepLabel, 'Step indicator should advance to "Tickets" after registering for a Multi-Level instance').toHaveText('Tickets');
  });

});
