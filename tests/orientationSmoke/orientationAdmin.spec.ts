import { test, expect } from '@playwright/test';
import '../../utils/Screenshothooks';
import { EventsPage } from '../../pages/orientationEvents/eventAdminPage';
import { cancellationConfirmation, verifyAttendee } from '../../utils/OrientationHelpers/eventRegistrationHelpers';
import { studentOrientationEligibilityCheck, clickRequiredEvent, fillRegistrationDetailsByAdmin, navigateToEventsTab, cancelAttendeeRegistration } from '../../utils/OrientationHelpers/eventAdminHelpers';
import { loginSF } from '../../utils/auth';
import { EventRegistrationPage } from '../../pages/orientationEvents/eventRegistrationPage';
import { userLoginByPassMFA } from '../../utils/BuLogin';
import { AttendeePage } from '../../pages/orientationEvents/attendeeLinkPage';
import { readExcelData } from '../../utils/excelReader';
import { createFlowState } from '../../utils/flowStateManager';
import { register } from 'module';

const testDataRows = readExcelData('orientation_test_data.xlsx', 'Registration');
const registerData = testDataRows.find(row => row.Type === 'Staff Registration');

const flow = createFlowState('adminFlowState.json');

test.describe('Admin Orientation Event Flow', () => {

  const studentEmail = registerData.studentEmail;
  const BUID = registerData.buId;

  // ─── TEST 1 — no dependencies ─────────────────────────────────────────────
  test('Register attendee from Event ticket', async ({ page }) => {
    test.setTimeout(180000);

    flow.resetState();

    const event = new EventsPage(page, registerData);

    await test.step('Login to SalesForce', async () => {
      await loginSF(page);
      await page.waitForLoadState('domcontentloaded');
    });

    await test.step('Navigate to Events App',async()=>
    {
      await page.waitForTimeout(5000);
      await event.appLauncher.click();
      if(!(await event.appSearch.isVisible())) {
          await event.appLauncher.click();
          await page.waitForTimeout(2000);
        }
      if(!(await event.appSearch.isVisible())) {
          await event.appLauncher.click();
          await page.waitForTimeout(2000);
        }
      
      await event.appSearch.fill("Events");
      await event.eventsPlanner.click();
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(4000);
    });

    await navigateToEventsTab(page,registerData);

    await test.step('Check student orientation eligibility', async () => {
      const isEligible = await studentOrientationEligibilityCheck(registerData, studentEmail,BUID);
      if (!isEligible)
        {
          console.log("Student already registered: " + studentEmail);
          console.log("Cancelling the Student Registration");
          await clickRequiredEvent(page,registerData);
          await cancelAttendeeRegistration(page,registerData);
          await page.waitForLoadState('domcontentloaded');
          await page.waitForTimeout(1000);
          await event.EventsTab.click();

        }
        else
        {
      console.log("Student is Eligible for the orientationEvent");
        }
    });

    
    await test.step('Navigate to the required event', async () => {
      await page.waitForLoadState('domcontentloaded');
      await clickRequiredEvent(page, registerData);
    });

    await test.step('Select ticket and open registration page', async () => {
      await event.ticketSelction.waitFor({ state: 'visible', timeout: 10000 });
      await event.ticketSelction.click();
      await event.addAttendee.waitFor({ state: 'visible', timeout: 15000 });
      console.log("Registration page displayed for Admin");
    });

    await test.step('Fill registration details and complete registration', async () => {
      await fillRegistrationDetailsByAdmin(page, registerData);
      await event.summaryButton.click();
      await event.completeRegistration.waitFor({ state: 'visible', timeout: 15000 });
      await event.completeRegistration.click();
      await event.registrationCompleted.waitFor({ state: 'visible', timeout: 30000 });
      console.log("Registration completed on UI");
    });

    flow.markPassed('test1');
  });

  // ─── TEST 2 — needs test 1 ────────────────────────────────────────────────
  test('Verify attendee record and eligibility update in backend', async ({ page }) => {
    test.skip(!flow.hasPassed('test1'), 'Skipping: Test 1 did not pass');
    test.setTimeout(180000);

    await test.step('Verify attendee record in backend', async () => {
      const verified = await verifyAttendee(registerData);
      if (!verified) throw new Error('Attendee verification failed in backend');
    });

    await test.step('Wait for eligibility status to update in backend', async () => {
      console.log("Waiting for the backend to update eligibility...");
      await expect.poll(
        () => studentOrientationEligibilityCheck(registerData, studentEmail,BUID),
        { timeout: 60000, intervals: [5000] }
      ).toBe(false);
    });

    flow.markPassed('test2');
  });

  // ─── TEST 3 — needs test 1 + test 2 ──────────────────────────────────────
  test('Student can view attendeeLink after Staff Registration', async ({ page, context }) => {
    test.skip(!flow.hasPassed('test1', 'test2'), 'Skipping: Test 1 or 2 did not pass');

    const register = new EventRegistrationPage(page, registerData);

    await test.step('Student login to BU portal', async () => {
      await page.goto(process.env.MY_BU_PORTAL!);
      await userLoginByPassMFA(page, registerData.LoginName);
    });

    await test.step('Navigate to orientation', async () => {
      await register.newStudentOrientation.click();
    });

    await test.step('Verify Blackthorn attendee page is opened', async () => {
      const [newPage] = await Promise.all([
        context.waitForEvent('page',
          { predicate: page => page.url().includes('events.blackthorn.io'), timeout: 30000 }
        ),
        register.attendeeLink.click(),
      ]);
      await newPage.waitForLoadState('domcontentloaded');
      const attendee = new AttendeePage(newPage, registerData);
      await expect(attendee.agendaTab).toBeVisible({ timeout: 15000 });
      console.log("Student is able to open Blackkthorn Screen");
      console.log("Agenda Tab is visible");
    });
  });

  // ─── TEST 4 — needs test 1 only ───────────────────────────────────────────
  test('Attendee is set to No Show Cancelled', async ({ page }) => {
    test.skip(!flow.hasPassed('test1'), 'Skipping: Test 1 did not pass');
    test.setTimeout(180000);

    const event = new EventsPage(page, registerData);

    await test.step('Login to SalesForce', async () => {
      await loginSF(page);
      await page.waitForLoadState('domcontentloaded');
    });

    await navigateToEventsTab(page,registerData);
    await clickRequiredEvent(page,registerData);
    await cancelAttendeeRegistration(page,registerData);
   
    await test.step('Verify cancellation confirmation in backend', async () => {
      await cancellationConfirmation(
        page, registerData,
        registerData.adminCancellationReason,
        registerData.adminCancellationComments
      );
    });

  });

});