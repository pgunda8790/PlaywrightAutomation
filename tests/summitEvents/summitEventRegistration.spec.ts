import { test, expect } from '@playwright/test';
import { summitRegistrationPage } from '../../pages/summitEvents/summitRegistrationPage';
import { readExcelData } from '../../utils/excelReader';

const testDataRows = readExcelData('summitEvents_test_data.xlsx', 'Registration');
const registerData = testDataRows.find(row => row.Type === 'yes');

test.describe('Summit Event Registration', () => {

    test('Registering for Summit', async ({ page }) => {

        const register = new summitRegistrationPage(page, registerData);

        await page.goto(process.env.summitEvent_URL!);
        await expect(register.login).toBeVisible();
        await expect(register.eventDate).toBeVisible();
        await expect(register.eventMonth).toBeVisible();
        await expect(register.eventYear).toBeVisible();
        await register.registerButton.click();
        

    });

});