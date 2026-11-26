import { test } from '@playwright/test';
import { getSFAccessToken } from '../../utils/sfJwtAuth';
import { runSOQL, deleteRecord } from '../../utils/apiHelper';
import { createFlowState } from '../../utils/flowStateManager';

// One-off cleanup: deletes the Cases tracked in caseManagementFlowState.json
// for whichever org TEST_ENV points at (run with the matching TEST_ENV, e.g.
// `TEST_ENV=ueptest npx playwright test tests/_deleteTrackedCases.spec.ts
// --project=chromium`), then prunes the deleted entries from the flow file.
// Looks each Case up fresh by CaseNumber rather than trusting the stored
// Id/URL, since at least one tracked entry never captured a real record URL.
test('delete Cases tracked in caseManagementFlowState.json for the current org', async () => {
  // Stored URLs are Lightning UI links (*.sandbox.lightning.force.com), not
  // the API/Setup domain in orgURL (*.sandbox.my.salesforce-setup.com) - the
  // env slug ("--ueptest.") is the only part common to both, so match on that
  // instead of comparing hostnames directly.
  const orgSlug = `--${process.env.TARGET_ENV}.`;
  const casesFlow = createFlowState('caseManagementFlowState.json');
  const allCases: Array<{ caseNumber: string; url: string }> = casesFlow.getValue('createdCases') || [];

  const targetCases = allCases.filter(c => c.url.includes(orgSlug));

  console.log(`TEST_ENV=${process.env.TARGET_ENV}: ${targetCases.length} of ${allCases.length} tracked case(s) match this org.`);

  if (targetCases.length === 0) {
    return;
  }

  const accessToken = await getSFAccessToken();
  const deletedCaseNumbers = new Set<string>();

  for (const { caseNumber } of targetCases) {
    try {
      const records = await runSOQL(`SELECT Id FROM Case WHERE CaseNumber = '${caseNumber}'`, accessToken);
      if (records.length === 0) {
        console.log(`⚠️  Case ${caseNumber}: not found in Salesforce (already deleted?) — removing from flow file.`);
        deletedCaseNumbers.add(caseNumber);
        continue;
      }
      await deleteRecord('Case', records[0].Id, accessToken);
      console.log(`✅ Deleted Case ${caseNumber} (${records[0].Id})`);
      deletedCaseNumbers.add(caseNumber);
    } catch (error: any) {
      console.error(`❌ Failed to delete Case ${caseNumber}: ${error.message}`);
    }
  }

  const remaining = allCases.filter(c => !deletedCaseNumbers.has(c.caseNumber));
  casesFlow.setValue('createdCases', remaining);
  console.log(`Flow file updated: ${deletedCaseNumbers.size} entr(y/ies) removed, ${remaining.length} remaining.`);
});
