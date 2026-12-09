import { test, expect } from '@playwright/test';

test('test', async ({ page }) => {
  await page.goto('https://test.salesforce.com/');
  await page.getByRole('textbox', { name: 'Username' }).click();
  await page.getByRole('textbox', { name: 'Username' }).click();
  await page.getByRole('textbox', { name: 'Username' }).fill('pgunda_sp@bu.edu.uepdevint');
  await page.getByRole('button', { name: 'Log In to Sandbox' }).click();
  await page.goto('https://test.salesforce.com/');
  await page.getByRole('textbox', { name: 'Username' }).click();
  await page.getByRole('textbox', { name: 'Username' }).click();
  await page.getByRole('textbox', { name: 'Username' }).fill('pgunda@bu.');
  await page.getByRole('textbox', { name: 'Username' }).click({
    modifiers: ['ControlOrMeta']
  });
  await page.getByRole('textbox', { name: 'Username' }).press('ControlOrMeta+a');
  await page.getByRole('textbox', { name: 'Username' }).fill('pgunda_sp@bu.edu.uepdevint');
  await page.getByRole('textbox', { name: 'Username' }).press('Enter');
  await page.getByRole('button', { name: 'Log In to Sandbox' }).click();
  await page.getByRole('button', { name: 'Log In With a Passkey' }).click();
});