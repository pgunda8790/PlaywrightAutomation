import { test } from '@playwright/test';
import { getSFAccessToken } from '../../utils/sfJwtAuth';
import { runToolingQuery, describeObject, runSOQL } from '../../utils/apiHelper';

// Scratch/dev tool: pulls Flow/RecordType/field metadata straight from the
// apstage (Admissions) org to document the real functional use case behind
// the "Recruitment Manager" wizard recorded in tests/ugrad/smoketest.spec.ts.
// Not part of the real suite.
//
//   TEST_ENV=apstage npx playwright test scripts/adhoc/_exploreRecruitmentManager.spec.ts --project=chromium

test('explore Recruitment Manager / Prospect metadata (apstage)', async () => {
  test.setTimeout(120000);

  const token = await getSFAccessToken();
  console.log('--- Auth OK, orgURL =', process.env.orgURL, '---');

  try {
    const flows = await runToolingQuery(
      `SELECT Id, MasterLabel, Description, ProcessType, ActiveVersionId FROM FlowDefinitionView
       WHERE MasterLabel LIKE '%Prospect%' OR MasterLabel LIKE '%ENSA%' OR MasterLabel LIKE '%Recruit%'`,
      token
    );
    console.log('\n--- Matching Flows ---\n' + JSON.stringify(flows, null, 2));
  } catch (e: any) {
    console.log('Flow query failed:', JSON.stringify(e.response?.data ?? e.message));
  }

  try {
    const allFlows = await runToolingQuery(
      `SELECT MasterLabel, ProcessType FROM FlowDefinitionView WHERE IsActive = true ORDER BY MasterLabel`,
      token
    );
    console.log(`\n--- All Active Flows (${allFlows.length}) ---\n` +
      allFlows.map((f: any) => `${f.MasterLabel} [${f.ProcessType}]`).join('\n'));
  } catch (e: any) {
    console.log('All-flows query failed:', JSON.stringify(e.response?.data ?? e.message));
  }

  try {
    const rts = await runSOQL(
      `SELECT DeveloperName, Name, Description FROM RecordType WHERE SobjectType = 'Contact' ORDER BY Name`,
      token
    );
    console.log('\n--- Contact Record Types ---\n' + JSON.stringify(rts, null, 2));
  } catch (e: any) {
    console.log('RecordType query failed:', JSON.stringify(e.response?.data ?? e.message));
  }

  try {
    const apps = await runToolingQuery(
      `SELECT DeveloperName, Label, Description FROM CustomApplication WHERE Label LIKE '%Recruit%'`,
      token
    );
    console.log('\n--- Matching Custom Apps ---\n' + JSON.stringify(apps, null, 2));
  } catch (e: any) {
    console.log('CustomApplication query failed:', JSON.stringify(e.response?.data ?? e.message));
  }

  try {
    const desc = await describeObject('Contact', token);
    const interesting = desc.fields.filter((f: any) =>
      /source|applying|citizenship|ethnic|major|special|hs_|high_school|graduation|prospect|recruit/i.test(f.name)
    );
    console.log('\n--- Interesting Contact Fields ---\n' +
      interesting.map((f: any) => `${f.name} (${f.label}) [${f.type}]`).join('\n'));
  } catch (e: any) {
    console.log('Describe failed:', JSON.stringify(e.response?.data ?? e.message));
  }
});
