import { test } from '@playwright/test';
import { getSFAccessToken } from '../../utils/sfJwtAuth';
import { runSOQL } from '../../utils/apiHelper';

// Read-only investigation: lists every Case in the current org (TEST_ENV)
// whose Subject starts with "Automation" (the prefix newCaseCreation tests
// use, see buildSubject() in caseCreationHelper.ts), regardless of whether
// it's tracked in caseManagementFlowState.json. Does NOT delete anything.
test('list Automation-prefixed Cases in the current org', async () => {
  const accessToken = await getSFAccessToken();
  const records = await runSOQL(
    `SELECT Id, CaseNumber, Subject, Status, CreatedDate, Owner.Name FROM Case WHERE Subject LIKE 'Automation%' ORDER BY CreatedDate ASC`,
    accessToken
  );

  console.log(`Found ${records.length} Case(s) with Subject starting "Automation" in TEST_ENV=${process.env.TARGET_ENV}.`);
  for (const r of records) {
    console.log(`${r.CaseNumber} | ${r.Status} | ${r.CreatedDate} | Owner=${r.Owner?.Name} | ${r.Subject}`);
  }
});
