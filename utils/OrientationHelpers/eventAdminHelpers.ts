import test, { Page, expect } from '@playwright/test';
import { runSOQL } from '../apiHelper';
import { EventsPage } from '../../pages/orientationEvents/eventAdminPage';
import { getSFAccessToken } from '../sfJwtAuth';


const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function studentOrientationEligibilityCheck(registerData: any, email: string, buid: string, retries = 3, interval = 3000) {

  const admitTerm: string[] = typeof registerData.admitTerm === 'string'
    ? registerData.admitTerm.split('|').map((t: string) => t.trim())
    : registerData.admitTerm;

  const terms = admitTerm.map((t: string) => `'${t}'`).join(',');

  // EDF migration is now live in every org (ueptest, sptest, uepdevint,
  // spdevint) — these fields all live on Person Account (Account, __pc)
  // rather than Contact (__c). Confirmed live via describe that every
  // __pc field below exists on Account in ueptest.
  //
  // attendeeCount is parameterized so we can check both the "not yet
  // attended" (0) and "already attended" (1) cases without duplicating
  // the query body.
  const buildQuery = (attendeeCount: number) => `SELECT
        hed__Chosen_Full_Name__pc,
        PersonEmail,
        zBU_BUID__pc,
        zBU_UGO_Attendee_Count__pc,
        zBU_Orientation_Eligible__pc,
        zBU_Admit_Term__pc,
        zBU_Admit_Type_Audience__pc,
        zBU_CareerAudience__pc,
        zBU_EnrollmentStatusAudience__pc,
        zBU_SchoolCollegeAudience__pc
      FROM Account
      WHERE IsPersonAccount = true
      AND PersonEmail = '${email}'
      AND zBU_BUID__pc != null
      AND zBU_UGO_Attendee_Count__pc = ${attendeeCount}
      AND zBU_Orientation_Eligible__pc = true
      AND zBU_BUID__pc IN ('${buid}')
      AND zBU_Admit_Term__pc IN (${terms})
      AND zBU_SchoolCollegeAudience__pc IN ('CAS','MET','COM','CGS','UPAR')`;

  const notYetAttendedQuery = buildQuery(0);
  const alreadyAttendedQuery = buildQuery(1);

  for (let attempt = 1; attempt <= retries; attempt++) {
    const accessToken = await getSFAccessToken();

    const notYetAttendedRecords = await runSOQL(notYetAttendedQuery, accessToken);
    if (notYetAttendedRecords && notYetAttendedRecords.length > 0) {
      console.log(`Eligible student found for email: ${email}`);
      return true;
    }

    const alreadyAttendedRecords = await runSOQL(alreadyAttendedQuery, accessToken);
    if (alreadyAttendedRecords && alreadyAttendedRecords.length > 0) {
      console.log(`No eligible student found for email: ${email}`);
      return false;
    }

    if (attempt < retries) await sleep(interval);
  }

  // Neither the "not yet attended" nor the "already attended" query
  // returned a matching record after all retries — this means the
  // student record itself is missing or otherwise inconsistent, which
  // is a different (and more serious) condition than simply having
  // already attended, so we stop execution instead of returning false.
  throw new Error('The user trying to register is not found or data inconsistency');
}

export async function clickRequiredEvent(page: Page, registerData: any) {

  const query = `SELECT Name, OwnerID FROM conference360__Event__c`;
  const accessToken = await getSFAccessToken();
  const records = await runSOQL(query, accessToken);

  const matchedEvent = records.find((r: any) =>
    r.Name?.toLowerCase().includes(registerData.eventName.toLowerCase())
  );

  if (!matchedEvent) {
    throw new Error(`No event found matching: "${registerData.eventName}"`);
  }

  console.log(`Event found: ${matchedEvent.Name}`);
  await page.getByText(matchedEvent.Name, { exact: false }).first().click();
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(2000);
  await expect(page.getByRole("heading", { name: matchedEvent.Name, exact: false })).toBeVisible();
}

export async function fillRegistrationDetailsByAdmin(page: Page, registerData: any) {

  const event = new EventsPage(page, registerData);
  await event.userSearch.click();
  await event.userSearch.pressSequentially(registerData.userName, { delay: 150 });
  await page.waitForTimeout(3000);
  /*await expect(event.userResult).toContainText(registerData.studentEmail, { timeout: 10000 });
  await event.userResult.click();

*/
  await expect(event.userResult).toContainText(registerData.studentEmail, { timeout: 10000 });
  await page.keyboard.press('Enter');
  
  console.log("Selected the Desired User");

  await event.emailOptIn.waitFor({ state: 'visible', timeout: 10000 });
  await event.emailOptIn.click();

  await expect(event.nextButton).toBeEnabled({ timeout: 10000 });
  await event.nextButton.click();

  // --- Dietary preference section ---
  await event.dietaryPreference.waitFor({ state: 'visible', timeout: 15000 });
  await event.dietaryPreference.click();

  await event.Yes.click();

  await event.dairyFree.waitFor({ state: 'visible', timeout: 10000 });
  await event.dairyFree.click();

  if (!(await event.dairyPreference.isVisible())) {
    await event.dairyFree.click(); // uncheck
    await page.waitForTimeout(500);
    await event.dairyFree.click(); // recheck
  }

  await event.dairyPreference.waitFor({ state: 'visible', timeout: 10000 });
  await expect(event.dairyPreference).toBeEnabled({ timeout: 10000 });
  await event.dairyPreference.fill(registerData.SpecificationMeal);
  console.log("Entered all the food preferences");

  await event.emergencyContactName.waitFor({ state: 'visible', timeout: 10000 });
  await event.emergencyContactName.fill(registerData.emergencyContactName);
  await event.emergencyContactPhone.fill(String(registerData.emergencyConatactPhone));
  await event.optionalTour.click();
  await event.readAndUnderstandInfo.scrollIntoViewIfNeeded();
  await event.readAndUnderstandInfo.fill(registerData.signatiureName);
  console.log("Entered all the additional details for the attendee");
}

export async function navigateToEventsTab(page:Page,registerData:any){
  
  const event = new EventsPage(page, registerData);

  await test.step('Navigate to the Events Tab', async () => {
    await event.EventsTab.waitFor({ state: 'visible', timeout: 30000 });
    await page.waitForTimeout(5000);
    await event.EventsTab.click();
    await event.recentView.waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForTimeout(1000);
    await event.recentView.click({ force: true });
    await page.waitForLoadState('domcontentloaded');
    await event.all.click();
    await event.printableView.waitFor({ state: 'visible', timeout: 10000 });

  });
  
}

export async function cancelAttendeeRegistration(page: Page, registerData: any){
  const event = new EventsPage(page, registerData);

    await test.step('Open attendee record and edit registration status', async () => {
    await event.attendeeLink.click();
    // mouse.wheel() dispatches at the current cursor position, which defaults
    // to (0,0) — on a Lightning record page that's inside the fixed global
    // header, not the scrollable related-list pane, so the wheel event never
    // reaches the list and nothing scrolls. Move the cursor into the content
    // area first.
    const viewport = page.viewportSize();
    if (viewport) {
      await page.mouse.move(viewport.width / 2, viewport.height / 2);
    }
    // The related list is a virtualized Lightning grid that lazily renders
    // more rows as you approach the bottom — it keeps growing every automation
    // run (68+ attendee rows as of 2026-11), so a small per-tick scroll can run
    // out of time before reaching this student's row. Scroll further per tick
    // and allow more overall time so this scales with list growth.
    await expect(async () => {
    await page.mouse.wheel(0, 1200);
    await page.waitForTimeout(1000);
    const isVisible = await event.getRegisteredAttendeeByUsername.isVisible();
    if (!isVisible) throw new Error('Not visible yet');
      }).toPass({ timeout: 60000, intervals: [2000] });
    await event.getRegisteredAttendeeByUsername.scrollIntoViewIfNeeded();
    await event.getRegisteredAttendeeByUsername.click();
    await event.editRegistrationStatus.click();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(5000);
  });

  await test.step('Set status to Cancelled and select cancellation reason', async () => {
    await event.registrationStatusField.click();
    if (!(await event.cancelledStatusValue.isVisible())) {
      await event.registrationStatusField.click();
    }
    await event.cancelledStatusValue.click();
    await event.registrationCancellationReason.click();
    await event.adminCancellationReason.click();
    await event.adminCancellationDescription.fill(registerData.adminCancellationComments);
    await event.saveEdit.click();
  });
}