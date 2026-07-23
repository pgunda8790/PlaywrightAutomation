import path from 'path';
import { test, expect } from '@playwright/test';
import '../utils/Screenshothooks';
import { runSOQL } from '../utils/apiHelper';
import { getSFAccessToken } from '../utils/sfJwtAuth';
import { evaluateAndPrintPerson, printSummary, ResultRow } from '../utils/LicenseManagementHelpers/Licensereportprinter';
import { writeExcelReport } from '../utils/LicenseManagementHelpers/Excelreportwriter';

// -----------------------------------------------------------------------
// These fields currently live on Contact. When they get refactored onto
// Person Account (Account), only this interface + the query below need to
// change — everything downstream works off the normalized shape produced
// in the .map() step, so the matching/reporting logic won't need touching.
// -----------------------------------------------------------------------
interface PersonRecord {
  Id: string; // Contact Id today; will be the Account Id once migrated to Person Account
  zBU_BUID__c: string | null;
  hed__Chosen_Full_Name__c: string | null;
  zBU_Billing_Career__c: string | null;
  zBU_Academic_Plan_Audience__c: string | null;
  zBU_SchoolCollegeAudience__c: string | null;
  // Child subquery result: the related User row(s) via User.ContactId.
  // Salesforce returns this as { totalSize, done, records: [...] } or
  // null/undefined if there are no related Users at all.
  Users: { records: Array<{ Profile: { Name: string } | null }> } | null;
}

test('Validate Person Account license assignments against metadata rules', async () => {
  const accessToken = await getSFAccessToken();

  // -------------------------------------------------------------------
  // CURRENT SOURCE: Contact (these fields haven't been moved to Person
  // Account yet). When that refactor happens, change FROM Contact to
  // FROM Account, drop the "Account.IsPersonAccount = true" join filter
  // (replace with "WHERE IsPersonAccount = true" directly), and update
  // the PersonRecord interface above to match wherever the fields land.
  //
  // Single query instead of two: the (SELECT Profile.Name FROM Users...)
  // subquery pulls the Profile directly onto each Contact row via the
  // standard User.ContactId reverse relationship, named "Users". This
  // avoids building a separate ContactId -> Profile map and the 15-char
  // vs 18-char Id mismatch risk that came with it, since the Profile now
  // arrives on the exact same row as the Contact - no correlation step.
  //
  // Query-level filters (only pull records we actually care about):
  //   - zBU_BUID__c != null            -> BUID is mandatory
  //   - zBU_Billing_Career__c != null  -> Billing Career is mandatory
  //   - Id IN (subquery on User)       -> must have a related User with
  //     an assigned Profile (Profile is always non-null on a real User,
  //     so this is effectively "has an assigned Profile").
  //
  // NOTE: verify "Users" is the correct child relationship name for
  // User.ContactId in your org - if Salesforce errors with something like
  // "No such relationship 'Users' on entity Contact", check the field's
  // relationship name in Setup and swap it in both places below.
  // -------------------------------------------------------------------
  const personQuery = `
    SELECT Id, zBU_BUID__c, hed__Chosen_Full_Name__c, zBU_Billing_Career__c,
           zBU_Academic_Plan_Audience__c, zBU_SchoolCollegeAudience__c,
           (SELECT Profile.Name FROM Users WHERE Profile.Name != null LIMIT 1)
    FROM Contact
    WHERE AccountId != null and zBU_Active_User__c =true
      AND zBU_BUID__c != null
      AND zBU_Billing_Career__c != null
      AND Id IN (SELECT ContactId FROM User WHERE ContactId != null AND Profile.Name != null)
  `;

  // NOTE: confirm runSOQL follows Salesforce's nextRecordsUrl pagination
  // internally if this can still return more than 2000 rows after the
  // filters above - otherwise results beyond the first batch will
  // silently be missing. Worth a quick check against apiHelper.ts.
  const people = (await runSOQL(personQuery, accessToken)) as PersonRecord[];
  console.log('Sample Users shape:', JSON.stringify(people[0]?.Users, null, 2));

  console.log(`Fetched ${people.length} Person records.`);

  const results: ResultRow[] = people.map((person) => {
    const actualProfile = person.Users?.records?.[0]?.Profile?.Name ?? null;
    return evaluateAndPrintPerson({
      id: person.Id,
      buid: person.zBU_BUID__c ?? '—',
      name: person.hed__Chosen_Full_Name__c ?? '—',
      billingCareer: person.zBU_Billing_Career__c ?? '',
      schoolCollege: person.zBU_SchoolCollegeAudience__c ?? '',
      academicPlan: person.zBU_Academic_Plan_Audience__c ?? '',
      actualProfile,
    });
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