import path from 'path';
import { test, expect } from '@playwright/test';
import '../utils/Screenshothooks';
import { runSOQL } from '../utils/apiHelper';
import { getSFAccessToken } from '../utils/sfJwtAuth';
import { evaluateAndPrintPerson, printSummary, ResultRow } from '../utils/LicenseManagementHelpers/Licensereportprinter';
import { writeExcelReport } from '../utils/LicenseManagementHelpers/Excelreportwriter';

// -----------------------------------------------------------------------
// Migrated from Contact to Person Account (Account). Field API names below
// were confirmed against the org's live Account describe: every zBU_*__c
// field on Contact has a person-account-synced zBU_*__pc counterpart on
// Account, and Account exposes a "Users" child relationship via the
// standard User.AccountId lookup (populated for Person Account portal
// users alongside User.ContactId).
// -----------------------------------------------------------------------
interface PersonRecord {
  Id: string; // Account Id (Person Account)
  zBU_BUID__pc: string | null;
  Name: string | null;
  zBU_Billing_Career__pc: string | null;
  CreatedDate: string | null;
  zBU_SchoolCollegeAudience__pc: string | null;
  LastModifiedDate: string | null;
  // Child subquery result: the related User row(s) via User.AccountId.
  // Salesforce returns this as { totalSize, done, records: [...] } or
  // null/undefined if there are no related Users at all.
  Users: { records: Array<{ Profile: { Name: string } | null }> } | null;
}

test('Validate Person Account license assignments against metadata rules', async ({}, testInfo) => {
  // Default Playwright test timeout (120s, set in playwright.config.ts) is
  // sized for UI tests, not a ~51k-record data validation pass. Pagination
  // alone needs 1 round-trip per ~1000 records, plus evaluation/report time
  // on top - 20 minutes gives real headroom without masking a genuine hang.
  testInfo.setTimeout(20 * 60 * 1000);

  const accessToken = await getSFAccessToken();

  // -------------------------------------------------------------------
  // SOURCE: Person Account (Account), filtered with IsPersonAccount = true.
  //
  // Single query instead of two: the (SELECT Profile.Name FROM Users...)
  // subquery pulls the Profile directly onto each Account row via the
  // standard User.AccountId reverse relationship, named "Users" (confirmed
  // against the org's live Account describe — Person Account portal users
  // have both User.ContactId and User.AccountId populated, so joining on
  // AccountId here matches Account.Id directly with no correlation step).
  //
  // Query-level filters (only pull records we actually care about):
  //   - IsPersonAccount = true          -> only Person Accounts
  //   - zBU_BUID__pc != null            -> BUID is mandatory
  //   - zBU_Billing_Career__pc != null  -> Billing Career is mandatory
  //   - Id IN (subquery on User)        -> must have a related User with
  //     an assigned Profile (Profile is always non-null on a real User,
  //     so this is effectively "has an assigned Profile").
  // -------------------------------------------------------------------
  const personQuery = `
    SELECT Id, zBU_BUID__pc, Name, zBU_Billing_Career__pc,
           zBU_SchoolCollegeAudience__pc,LastModifiedDate,CreatedDate,
  (SELECT Profile.Name FROM Users WHERE Profile.Name != null LIMIT 1)
    FROM Account
    WHERE IsPersonAccount = true AND zBU_Active_User__pc = true
      AND zBU_BUID__pc != null
      AND zBU_Billing_Career__pc != null
      AND Id IN (SELECT AccountId FROM User WHERE AccountId != null AND Profile.Name != null)
  `;

  const people = (await runSOQL(personQuery, accessToken)) as PersonRecord[];
  console.log('Sample Users shape:', JSON.stringify(people[0]?.Users, null, 2));

  console.log(`Fetched ${people.length} Person records.`);

  const results: ResultRow[] = people.map((person, idx) => {
    const actualProfile = person.Users?.records?.[0]?.Profile?.Name ?? null;
    const row = evaluateAndPrintPerson({
      id: person.Id,
      buid: person.zBU_BUID__pc ?? '—',
      name: person.Name ?? '—',
      billingCareer: person.zBU_Billing_Career__pc ?? '',
      schoolCollege: person.zBU_SchoolCollegeAudience__pc ?? '',
      CreatedDate: person.CreatedDate ?? '',
      LastModifiedDate: person.LastModifiedDate ?? '',
      actualProfile,
      academicPlan: ''
    });

    if ((idx + 1) % 2000 === 0 || idx === people.length - 1) {
      console.log(`Evaluated ${idx + 1}/${people.length} record(s)...`);
    }

    return row;
  });

  printSummary(results);

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outputPath = path.join(process.cwd(), 'reports', 'license-reports', `License-Validation-${timestamp}.xlsx`);
  const reportPath = await writeExcelReport(results, outputPath);
  console.log(`\nExcel report written to: ${reportPath}`);
  await test.info().attach('License Validation Report', { path: reportPath });

  // Only records with proper data AND an actual Profile assigned are
  // "evaluable" — junk data (IGNORED) is excluded from the match/mismatch
  // gate entirely, but still surfaced in printSummary for follow-up.
  const ignoredCount = results.filter((r) => r.status === 'IGNORED').length;
  const noUserFoundCount = results.filter((r) => r.status === 'NO USER FOUND').length;
  const matchCount = results.filter((r) => r.status === 'MATCH').length;
  const mismatchCount = results.filter((r) => r.status === 'MISMATCH' || r.status === 'NO MATCH FOUND').length;

  console.log(
    `\n${ignoredCount} record(s) excluded as junk data, ${noUserFoundCount} excluded for no Profile assigned. ` +
      `${matchCount} matched, ${mismatchCount} need attention out of the evaluable set.`,
  );

  // Fails the test if any real mismatches exist in the evaluable set, so
  // this shows up clearly in CI.
  expect(mismatchCount, `${mismatchCount} Person record(s) have a mismatched Profile`).toBe(0);
});