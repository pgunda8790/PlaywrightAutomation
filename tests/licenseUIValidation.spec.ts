import { test, expect } from '@playwright/test';
import '../utils/Screenshothooks';

import { loginSF } from '../utils/auth';
import { readExcelData } from '../utils/excelReader';

import { EventsPage } from '../pages/orientationEvents/eventAdminPage';
import { navigateToEventsTab } from '../utils/OrientationHelpers/eventAdminHelpers';

const testDataRows = readExcelData('orientation_test_data.xlsx', 'Registration');
const registerData = testDataRows.find(row => row.Type === 'Staff Registration');

interface AccountCaptured {
  accountName: string;
  buid: string | null;
  billingCareer: string | null;
  academicPlanAudience: string | null;
  schoolCollegeAudience: string | null;
}

interface ValidationResult extends AccountCaptured {
  expectedProfile: string | null;
  actualProfile: string | null;
  pass: boolean;
}

test.describe('License Assignment Validation', () => {

  const studentEmail = registerData.studentEmail;
  

  // ─── TEST 1 — no dependencies ─────────────────────────────────────────────
  test('Validate the liscense is assigned as per the metadata', async ({ page, context }) => {

    const event = new EventsPage(page, registerData);
    const results: ValidationResult[] = [];

    await test.step('Login to SF', async () => {

        await test.step('Login to SalesForce', async () => {
              await loginSF(page);
              await page.waitForLoadState('domcontentloaded');
            });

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

    await test.step('Navigate to Accounts', async () => {
      // TODO: replace with your actual Accounts tab URL or nav click
      
      await page.waitForLoadState('domcontentloaded');
    });

    await test.step('Filter list view to Person Accounts', async () => {
      // TODO: confirm the actual list view picker selector in your org
      await page.click('button[title="Select a List View"], .slds-list-view-picker-header button');
      await page.click('text=Person Accounts');
      await page.waitForLoadState('domcontentloaded');
    });

    await test.step('Validate license/profile for each Person Account', async () => {
      // TODO: confirm the row/link selector for account name links in the list view
      const accountLinks = page.locator('table[role="grid"] a[data-refid="recordId"]');
      const totalAvailable = await accountLinks.count();
      const MAX_RECORDS = 20;
      const accountCount = Math.min(totalAvailable, MAX_RECORDS);
      console.log(`Validating ${accountCount} of ${totalAvailable} available Person Accounts`);

      for (let i = 0; i < accountCount; i++) {
        const accountLink = accountLinks.nth(i);
        const accountName = (await accountLink.textContent())?.trim() || `Account ${i}`;

        await test.step(`Validate account: ${accountName}`, async () => {

          let page2;
          await test.step('Open account in new page', async () => {
            [page2] = await Promise.all([
              context.waitForEvent('page'),
              accountLink.click({ modifiers: ['Control'] }), // TODO: adjust if org auto-opens in new tab
            ]);
            await page2.waitForLoadState('domcontentloaded');
          });

          const captured: AccountCaptured = { accountName, buid: null, billingCareer: null, academicPlanAudience: null, schoolCollegeAudience: null };
          await test.step('Capture license-driving fields', async () => {
            captured.buid = await getFieldValue(page2, 'zBU_BUID__c');
            captured.billingCareer = await getFieldValue(page2, 'zBU_Billing_Career__c');
            captured.academicPlanAudience = await getFieldValue(page2, 'zBU_Academic_Plan_Audience__c');
            captured.schoolCollegeAudience = await getFieldValue(page2, 'zBU_SchoolCollegeAudience__c');
          });

          const studentInput: StudentInput = {
            billingCareer: captured.billingCareer ?? '',
            schoolCollege: captured.schoolCollegeAudience ?? '',
            academicPlan: captured.academicPlanAudience ?? '',
          };
          const expectedProfile = getExpectedProfile(studentInput);

          // TODO: insert your 2 intermediate steps here before clicking
          // "View Customer User Profile".

          let page3;
          await test.step('Open Customer User Profile in new page', async () => {
            // TODO: confirm exact button label/selector
            const viewProfileButton = page2.locator('button:has-text("View Customer User Profile")');
            [page3] = await Promise.all([
              context.waitForEvent('page'),
              viewProfileButton.click(),
            ]);
            await page3.waitForLoadState('domcontentloaded');
          });

          let actualProfile: string | null = null;
          await test.step('Compare expected vs actual profile', async () => {
            actualProfile = await getFieldValue(page3, 'Profile');
            const pass = actualProfile === expectedProfile;
            results.push({ ...captured, expectedProfile, actualProfile, pass });
            expect(actualProfile, `${accountName}: expected "${expectedProfile}" but got "${actualProfile}"`).toBe(expectedProfile);
          });

          await test.step('Close Page 2 & Page 3, return to Page 1', async () => {
            await page3.close();
            await page2.close();
            await page.bringToFront();
            await page.waitForLoadState('domcontentloaded');
          });
        });
      }
    });

    await test.step('Summarize results', async () => {
      console.table(results);
      const failures = results.filter(r => !r.pass);
      expect(failures, `${failures.length} account(s) have profile mismatches:\n${JSON.stringify(failures, null, 2)}`).toHaveLength(0);
    });

  });

});

// ---------------------------------------------------------------------------
// Helper: read a Lightning field's displayed text by its data-field-name
// TODO: confirm this matches your actual Account/User page layout markup
// ---------------------------------------------------------------------------
async function getFieldValue(page, fieldApiName: string): Promise<string | null> {
  const locator = page.locator(
    `[data-field-name="${fieldApiName}"] lightning-formatted-text, [data-field-name="${fieldApiName}"]`,
  );
  try {
    const text = await locator.first().textContent({ timeout: 5000 });
    return text?.trim() || null;
  } catch {
    return null;
  }
}