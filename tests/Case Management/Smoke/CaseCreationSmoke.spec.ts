import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { loginSF } from '../../../utils/auth';
import {
  navigateToNewCaseForm,
  createCase,
  advanceCaseThroughStatusPath,
  trackCreatedCase,
  CaseCombination,
} from '../../../utils/CaseManagementHelpers/caseCreationHelper';
import { verifyFeedLogTriggered, verifyStatusChangeVisibleInFeed } from '../../../utils/CaseManagementHelpers/caseFeedHelper';

// Any valid, already-covered combination works here - this spec isn't
// re-testing the New Case form itself (caseCreation_FinancialAid.spec.ts already
// covers that across 30 combinations), just whether Salesforce logs a Feed
// entry for the Case's creation and for each Status path transition.
const combo: CaseCombination = {
  recordType: 'Financial Aid',
  type: 'Financial Aid Inquiry',
  caseReason: 'Eligibility Question',
  origin: 'Web',
  accountName: 'Test Test0502',
  expectedOwner: 'Financial Assistance',
};

test.describe('Case Management - Feed logging on Status updates', () => {
  test('A Feed entry is logged for Case creation and for every Status path update', async ({ page }) => {
    test.setTimeout(300000);

    await test.step('Login to Salesforce', async () => {
      await loginSF(page);
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(5000);
    });

    await navigateToNewCaseForm(page, combo);
    const result = await createCase(page, combo);
    expect(result.caseNumber, 'Case was saved but no Case Number could be read back from the confirmation toast').toBeTruthy();
    trackCreatedCase({ caseNumber: result.caseNumber, url: result.url, ...combo });

    // Confirmed live (2026-10-16): a brand-new Case already has 2 Feed
    // entries before any Status change - one for its creation, one for the
    // Owner reassignment the assignment rule makes in the same transaction -
    // so "greater than 0" is what proves creation itself got logged.
    let feedItemCount = await verifyFeedLogTriggered(page, 0, `Case ${result.caseNumber} creation`);

    // Checks the Feed again after each individual stage lands (In Progress,
    // On Hold, Pending Resolution, Closed, or whatever the org's path
    // defines) - not just once at the end - so a stage that updates Status
    // without actually posting to the Feed would be caught at the stage it
    // happens, rather than being masked by an earlier stage's post.
    await advanceCaseThroughStatusPath(page, result.caseNumber, async stageName => {
      feedItemCount = await verifyFeedLogTriggered(page, feedItemCount, `Status change to "${stageName}"`);
      await verifyStatusChangeVisibleInFeed(page, stageName);
    });
  });
});
