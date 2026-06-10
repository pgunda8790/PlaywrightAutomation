import { test, expect } from '@playwright/test';
import { summitRegistration } from '../../pages/summitEvents/summitRegistrationPage'; // ← fix import
import { readExcelData } from '../../utils/excelReader';
import { createFlowState } from '../../utils/flowStateManager';

const testDataRows = readExcelData('summitEvents_test_data.xlsx', 'Registration');
const registerData = testDataRows.find(row => row.execute === 'yes');

const flow = createFlowState('adminFlowState.json');

test.describe('Summit Registration Flow', () => {

  test('Register for Summit Event', async ({ page }) => {
    test.setTimeout(180000);

    flow.resetState();

    const summit = new summitRegistration(page, registerData);

    await test.step('Login to SalesForce', async () => {
      await page.goto(process.env.LoginURL!);
      await summit.loginLink.click();
    });

    await test.step('Navigate to Summit Event', async () => {
      await summit.eventCard.waitFor({ state: 'visible' });
      await expect(summit.eventCard).toBeVisible();
    });

    await test.step('Click Register', async () => {
      await summit.registerButton.click();
    });

  });
});