import { Page, expect, test } from '@playwright/test';
import { NewCasePage } from '../../pages/caseManagement/newCasePage';
import { getSFAccessToken } from '../sfJwtAuth';
import { runSOQL } from '../apiHelper';

export type OwnerType = 'User' | 'Queue';

// Drives the Case Details panel's inline edit to point Case Owner at a
// different User or Queue, then waits for the panel to drop back out of edit
// mode showing the new value - the inline save here doesn't reliably surface
// a toast (unlike the New Case form's Save or the Status path's dialog), so
// the Case Owner row itself updating is the save-succeeded signal, not a
// toast.
export async function changeCaseOwner(page: Page, ownerType: OwnerType, searchText: string, optionText: string) {
  const casePage = new NewCasePage(page);

  await test.step(`Change Case Owner to ${ownerType} "${optionText}"`, async () => {
    await casePage.changeCaseOwner(ownerType, searchText, optionText);
    await expect(casePage.caseOwnerValue).toContainText(optionText, { timeout: 15000 });
    console.log(`Case Owner changed to ${ownerType} "${optionText}".`);
  });
}

// Drives the same Case Details inline edit to set a new Priority value.
export async function changeCasePriority(page: Page, priority: string) {
  const casePage = new NewCasePage(page);

  await test.step(`Change Priority to "${priority}"`, async () => {
    await casePage.changeCasePriority(priority);
    await expect(casePage.priorityValue).toContainText(priority, { timeout: 15000 });
    console.log(`Priority changed to "${priority}".`);
  });
}

// UI-level check: confirms the Priority shown on the Case Details panel
// matches what was set. Split out from changeCasePriority's own assertion so
// a caller can re-check it later in a test (e.g. after a page reload)
// without re-running the change itself.
export async function verifyCasePriorityInUI(page: Page, expectedPriority: string) {
  await test.step(`Verify Priority="${expectedPriority}" in the UI`, async () => {
    const casePage = new NewCasePage(page);
    await expect(casePage.priorityValue).toContainText(expectedPriority, { timeout: 15000 });
    console.log(`Priority is verified as "${expectedPriority}".`);
  });
}

// API-level check: confirms Case Owner and Priority landed in Salesforce as
// expected, independent of what the UI displays. ownerType narrows which
// Owner sub-object field to assert (Owner.Name resolves for both a User and
// a Queue, but only a User Owner has a meaningful Owner.Type of "User" to
// cross-check against).
export async function verifyCaseOwnerAndPriorityInSalesforce(
  caseNumber: string,
  expected: { ownerName?: string; ownerType?: OwnerType; priority?: string }
) {
  await test.step(`Verify Case ${caseNumber} Owner/Priority in Salesforce via API`, async () => {
    const accessToken = await getSFAccessToken();
    const query = `
      SELECT Id, CaseNumber, Priority, Owner.Name, Owner.Type
      FROM Case
      WHERE CaseNumber = '${caseNumber}'
    `;
    const records = await runSOQL(query, accessToken);
    expect(records.length, `No Case found in Salesforce with Case Number ${caseNumber}`).toBe(1);
    const record = records[0];

    if (expected.ownerName) {
      expect(record.Owner?.Name, 'Case Owner').toBe(expected.ownerName);
    }
    if (expected.ownerType) {
      expect(record.Owner?.Type, 'Case Owner Type').toBe(expected.ownerType);
    }
    if (expected.priority) {
      expect(record.Priority, 'Priority').toBe(expected.priority);
    }

    console.log(`Case ${caseNumber} Owner/Priority verified successfully in Salesforce via API.`);
  });
}
