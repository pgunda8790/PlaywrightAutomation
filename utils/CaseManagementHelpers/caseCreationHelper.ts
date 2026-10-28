import { Page, expect, test } from '@playwright/test';
import { NewCasePage } from '../../pages/caseManagement/newCasePage';
import { createFlowState } from '../flowStateManager';
import { getSFAccessToken } from '../sfJwtAuth';
import { runSOQL } from '../apiHelper';
import { changeCasePriority } from './caseEditHelper';

// One row of the New Case form: which Record Type to pick on the initial
// picker screen, then the Type/Case Reason/Origin values to fill in on the
// form behind it.
export interface CaseCombination {
  recordType: string;
  type: string;
  caseReason: string;
  origin: string;
  // Account Name (a Person Account lookup) the case links to - read from the
  // data sheet's "user" column rather than hardcoded, so different rows can
  // use different test Person Accounts.
  accountName: string;
  // The Case Owner (Queue or integration User) the org's assignment rule is
  // expected to set, read straight from the data sheet's "expectedOwner"
  // column - see that workbook's "Notes" sheet for how each row's value was
  // derived, rather than recomputed from Origin/Record Type here.
  expectedOwner: string;
  // Only Student Services cases carry a Reason for Request (its "Student
  // Services Details" section); other record types (e.g. Financial Aid)
  // don't show that field at all, so it's left undefined for them.
  reasonForRequest?: string;
  // Priority isn't a field on the New Case form itself - every new Case
  // starts at the org's own default ("Medium", confirmed live) and can only
  // be changed afterward via the Case Details panel's inline edit (see
  // changeCasePriority in caseEditHelper.ts). Optional so combos that build
  // their own hardcoded CaseCombination (e.g. newCaseCreation_ChangePriority
  // .spec.ts, which starts at the default on purpose to then change it) can
  // leave it unset and get that default rather than an extra UI step.
  priority?: string;
}

// A CaseCombination plus the Case Number/URL Salesforce assigned once it was
// saved - what gets written to flowState so a created Case can be traced
// back to the combination that produced it.
export interface CreatedCaseRecord extends CaseCombination {
  caseNumber: string;
  url: string;
}

// Effective Semester/Year only makes sense for a Type that's starting a leave;
// Return Semester/Year only for a Type that's ending one. Every other Type
// leaves both pairs blank.
const EFFECTIVE_TERM_TYPES = new Set(['Leave of Absence (LoA)', 'Extension of Leave of Absence']);
const RETURN_TERM_TYPES = new Set(['Return from Leave of Absence']);

// Picks the next academic term that hasn't started yet, relative to the given
// date (defaults to now), so the Semester/Year picklists always get a value
// that's actually upcoming rather than a hardcoded one that goes stale. Terms
// run Spring (Jan-Apr) -> Summer (May-Aug) -> Fall (Sep-Dec) -> Spring (next
// year), matching the three values on the live Semester picklists (Fall,
// Spring, Summer) confirmed via describeObject('Case', ...).
function getUpcomingTerm(referenceDate: Date = new Date()): { semester: string; year: string } {
  const month = referenceDate.getMonth() + 1;
  const year = referenceDate.getFullYear();

  if (month < 5) return { semester: 'Summer', year: String(year) };
  if (month < 9) return { semester: 'Fall', year: String(year) };
  return { semester: 'Spring', year: String(year + 1) };
}

// Builds a Subject that encodes the combination used, so a Case can be
// identified by eye in Salesforce without cross-referencing flowState.
function buildSubject(combo: CaseCombination): string {
  const parts = [combo.type, combo.caseReason];
  if (combo.reasonForRequest) parts.push(combo.reasonForRequest);
  return `Automation: ${parts.join(' | ')}`;
}

const casesFlow = createFlowState('caseManagementFlowState.json');

// Drives everything up to (but not including) filling out the New Case
// form itself: opens the Service Console app, opens the Cases tab, clicks
// New, and picks the combination's Record Type on the picker screen that
// appears first. Returns the page object so the caller can keep using it.
export async function navigateToNewCaseForm(page: Page, combo: CaseCombination): Promise<NewCasePage> {
  const casePage = new NewCasePage(page);

  await test.step('Open the Service Console app via App Launcher', async () => {
    await expect(async () => {
      await casePage.appLauncher.click();
      await expect(casePage.appSearch).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 15000 });

    await casePage.appSearch.fill('Service Console');
    await page.waitForTimeout(2000);
    await casePage.serviceConsoleAppLink.first().click();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(4000);
    console.log('Opened the Service Console app.');
  });

  await test.step('Open the Cases tab and start a New Case', async () => {
    await casePage.openCasesTab();
    await page.waitForTimeout(1000);
    await casePage.newButton.click();
    await page.waitForTimeout(2000);
    console.log('Started a New Case.');
  });

  await test.step(`Select Case Record Type="${combo.recordType}"`, async () => {
    await casePage.selectRecordType(combo.recordType);
    await page.waitForTimeout(2000);
    console.log(`Selected Record Type: "${combo.recordType}".`);
  });

  return casePage;
}

// Everything createCase actually set/derived on the form, handed back so
// the verification steps know what to check for without recomputing it.
export interface CreateCaseResult {
  caseNumber: string;
  url: string;
  subject: string;
  accountName: string;
  effectiveSemester?: string;
  effectiveYear?: string;
  returnSemester?: string;
  returnYear?: string;
}

// Fills in the New Case form (the fields behind the Record Type picker
// navigateToNewCaseForm already got past) and saves it. Assumes the picker
// step has already run for this `combo`.
export async function createCase(page: Page, combo: CaseCombination): Promise<CreateCaseResult> {
  const casePage = new NewCasePage(page);
  const subject = buildSubject(combo);

  await test.step(`Fill Subject="${subject}"`, async () => {
    await casePage.subjectInput.fill(subject);
    console.log(`Filled Subject: "${subject}".`);
  });

  await test.step(`Select Account Name="${combo.accountName}"`, async () => {
    await casePage.selectLookup('Account Name', combo.accountName, combo.accountName);
    console.log(`Selected Account Name: "${combo.accountName}".`);
  });

  const reasonForRequestLabel = combo.reasonForRequest ? `, Reason for Request="${combo.reasonForRequest}"` : '';
  await test.step(`Fill Type="${combo.type}", Case Reason="${combo.caseReason}"${reasonForRequestLabel}`, async () => {
    if (combo.reasonForRequest) {
      await casePage.selectPicklist('Reason for Request', combo.reasonForRequest);
      console.log(`Selected Reason for Request: "${combo.reasonForRequest}".`);
    }
    await casePage.selectPicklist('Case Origin', combo.origin);
    console.log(`Selected Case Origin: "${combo.origin}".`);

    // Case Reason is a Type-dependent picklist, and the org intermittently
    // renders it with zero options right after Type is set (a live
    // rendering bug reproduced repeatedly against ueptest, not a locator
    // issue - see memory on the Financial Aid Inquiry Case Reason flake).
    // selectPicklist itself now retries internally (closing and reopening,
    // and verifying the selection actually registered) for both that and a
    // separate click-doesn't-register flake confirmed live on Type - no
    // extra orchestration needed here on top of that.
    await casePage.selectPicklist('Type', combo.type);
    await casePage.selectPicklist('Case Reason', combo.caseReason);
    console.log(`Selected Type: "${combo.type}", Case Reason: "${combo.caseReason}".`);
  });

  // Only Student Services Types that start or end a leave show a
  // Semester/Year pair; every other Type (including every non-Student
  // Services record type) leaves termLabel null and this whole block is
  // skipped.
  const termLabel = EFFECTIVE_TERM_TYPES.has(combo.type) ? 'Effective' : RETURN_TERM_TYPES.has(combo.type) ? 'Return' : null;
  let effectiveSemester: string | undefined;
  let effectiveYear: string | undefined;
  let returnSemester: string | undefined;
  let returnYear: string | undefined;

  if (termLabel) {
    const { semester, year } = getUpcomingTerm();
    await test.step(`Select ${termLabel} Semester="${semester}", ${termLabel} Year="${year}"`, async () => {
      await casePage.selectPicklist(`${termLabel} Semester`, semester);
      await casePage.selectPicklist(`${termLabel} Year`, year);
      console.log(`Selected ${termLabel} Semester="${semester}", ${termLabel} Year="${year}".`);
    });

    if (termLabel === 'Effective') {
      effectiveSemester = semester;
      effectiveYear = year;
    } else {
      returnSemester = semester;
      returnYear = year;
    }
  }

  let caseNumber = '';

  await test.step('Save the case and read back the Case Number', async () => {
    await casePage.saveButton.click();
    await expect(casePage.toast).toBeVisible({ timeout: 15000 });

    const toastText = (await casePage.toast.allTextContents()).join(' ');
    const match = toastText.match(/Case "(\d+)" was created/);
    if (!match) {
      throw new Error(`Could not read a Case Number from the save confirmation. Toast said: "${toastText}"`);
    }
    caseNumber = match[1];

    // The console switches the active workspace tab to the new record
    // asynchronously after the toast appears; reading page.url() before that
    // finishes can capture the stale "New Case" form URL instead.
    await expect.poll(() => page.url(), { timeout: 10000 }).toMatch(/\/lightning\/r\/Case\//);
    console.log(`Case created successfully. Case Number: ${caseNumber}.`);
  });

  // Driven from the data sheet's "priority" column rather than left at the
  // org's own default, so changing that column is enough to change what gets
  // created - no code change needed. Skipped entirely when combo.priority
  // isn't set (see the field's own doc comment above).
  if (combo.priority) {
    await changeCasePriority(page, combo.priority);
  }

  return {
    caseNumber,
    url: page.url(),
    subject,
    accountName: combo.accountName,
    effectiveSemester,
    effectiveYear,
    returnSemester,
    returnYear,
  };
}

// UI-level check: confirms the Case Owner shown on the record page (still
// open from createCase's save) matches the queue the assignment rule is
// expected to route it to. Deliberately UI-only - unlike
// verifyCaseInSalesforce, this doesn't cross-check Owner via API.
export async function verifyCaseOwnerInUI(page: Page, expectedOwner: string) {
  await test.step(`Verify Case Owner="${expectedOwner}" in the UI`, async () => {
    const casePage = new NewCasePage(page);
    await expect(casePage.caseOwnerValue).toContainText(expectedOwner, { timeout: 15000 });
    console.log(`Case Owner is verified as "${expectedOwner}".`);
  });
}

// UI-level check: confirms the saved Case shows up when searching for its
// Case Number in the Cases list view.
export async function verifyCaseAppearsInList(page: Page, caseNumber: string) {
  await test.step(`Verify Case ${caseNumber} is visible under Cases`, async () => {
    // page.goto('/lightning/o/Case/home') gets absorbed into the Service
    // Console shell and lands on the sidebar "Recently Viewed" quick-panel
    // (whose rows are one composite link with Subject+Status+Date all
    // concatenated into the accessible name) rather than the real Cases list
    // view datatable (whose Case Number column is its own plain-text link) -
    // clicking the "Cases" nav link, same as reaching the list to begin with,
    // reliably lands on the real datatable instead.
    const casePage = new NewCasePage(page);
    await casePage.openCasesTab();
    await page.waitForLoadState('domcontentloaded');
    await page.getByPlaceholder('Search this list...').first().fill(caseNumber);
    await expect(page.getByRole('link', { name: caseNumber, exact: true })).toBeVisible({ timeout: 15000 });
    console.log(`Case ${caseNumber} is visible in the Cases list view.`);
  });
}

// Queries the Case record back out of Salesforce via REST API (independent of
// the browser session) and asserts every field we set through the UI landed
// correctly - the UI toast only proves a case was created, not that it was
// created with the right data.
export async function verifyCaseInSalesforce(combo: CaseCombination, result: CreateCaseResult) {
  await test.step(`Verify Case ${result.caseNumber} in Salesforce via API`, async () => {
    const accessToken = await getSFAccessToken();
    const query = `
      SELECT Id, CaseNumber, Subject, Origin, Type, Reason, Priority, Account.Name, RecordType.Name,
             zBU_Reason_for_Request__c, zBU_Effective_Semester__c, zBU_Effective_Year__c,
             zBU_Return_Semester__c, zBU_Return_Year__c
      FROM Case
      WHERE CaseNumber = '${result.caseNumber}'
    `;
    const records = await runSOQL(query, accessToken);
    expect(records.length, `No Case found in Salesforce with Case Number ${result.caseNumber}`).toBe(1);
    const record = records[0];

    expect(record.Subject, 'Subject').toBe(result.subject);
    expect(record.Account?.Name, 'Account Name').toBe(result.accountName);
    expect(record.RecordType?.Name, 'Case Record Type').toBe(combo.recordType);
    expect(record.Origin, 'Case Origin').toBe(combo.origin);
    expect(record.Type, 'Type').toBe(combo.type);
    expect(record.Reason, 'Case Reason').toBe(combo.caseReason);
    if (combo.reasonForRequest) {
      expect(record.zBU_Reason_for_Request__c, 'Reason for Request').toBe(combo.reasonForRequest);
    }
    if (combo.priority) {
      expect(record.Priority, 'Priority').toBe(combo.priority);
    }

    if (result.effectiveSemester) {
      expect(record.zBU_Effective_Semester__c, 'Effective Semester').toBe(result.effectiveSemester);
      expect(record.zBU_Effective_Year__c, 'Effective Year').toBe(result.effectiveYear);
    }
    if (result.returnSemester) {
      expect(record.zBU_Return_Semester__c, 'Return Semester').toBe(result.returnSemester);
      expect(record.zBU_Return_Year__c, 'Return Year').toBe(result.returnYear);
    }

    console.log(`Case ${result.caseNumber} is verified successfully in Salesforce via API.`);
  });
}

// Several stages trigger an "Edit Dependencies" quick-action modal that
// won't commit until a specific dependent field is filled in, enforced by
// validation rules on the org's Case object (e.g. "Sub-Status is required
// when Status is set to On Hold."). Closed requires a Closure Reason
// instead; every other stage that needs anything needs a Sub-Status, and
// "Pending Approval" is always a valid choice for it regardless of stage.
const STAGE_REQUIRED_FIELDS: Record<string, { label: string; optionText: string }> = {
  'In Progress': { label: 'Sub-Status', optionText: 'Pending Approval' },
  'On Hold': { label: 'Sub-Status', optionText: 'Pending Approval' },
  'Pending Resolution': { label: 'Sub-Status', optionText: 'Pending Approval' },
  Closed: { label: 'Closure Reason', optionText: 'Approved' },
};

// Drives the Status path stage-by-stage through to the end (In Progress ->
// On Hold -> Pending Resolution -> Closed, or whatever stages the org's path
// actually defines - see NewCasePage.pathStageLinks), confirming each
// transition in the UI before moving to the next one. Runs directly on the
// record page createCase already left open - no need to go back out through
// the list and reopen it.
export async function advanceCaseThroughStatusPath(
  page: Page,
  caseNumber: string,
  // Invoked right after each stage's status change is confirmed in the UI
  // (before moving on to the next stage) - lets a caller (e.g. the Feed
  // logging spec) check something stage-by-stage without duplicating this
  // whole stage-advance/dialog-handling loop itself.
  onStageConfirmed?: (stageName: string) => Promise<void>
) {
  const casePage = new NewCasePage(page);

  await expect(casePage.caseDetailsStatusValue).toBeVisible({ timeout: 15000 });

  await test.step(`Advance Case ${caseNumber} through its Status path to Closed`, async () => {
    // Stage 0 is always "New" - every case is created with it, so advancing
    // starts at stage 1 and runs through whatever the last stage is.
    const stageCount = await casePage.pathStageLinks.count();

    for (let i = 1; i < stageCount; i++) {
      const stageLink = casePage.pathStageLinks.nth(i);
      const stageName = ((await stageLink.getAttribute('title')) || (await stageLink.innerText())).trim();

      await test.step(`Move Status to "${stageName}"`, async () => {
        // Deliberately not clicking the stage bubble itself - the action
        // button's default target (with no stage explicitly selected) is
        // always the very next stage in sequence, so clicking it directly
        // advances one stage at a time just as well, with one fewer click
        // to flake on.
        const dialog = page.getByRole('dialog');

        await expect(async () => {
          // A previous attempt in this retry loop may have left the dialog
          // open (e.g. a selection didn't register in time) - cancel out of
          // it first so this attempt starts from a clean, unblocked page
          // instead of fighting a modal that's still covering the button.
          if (await dialog.isVisible()) {
            await dialog.getByRole('button', { name: 'Cancel' }).click();
          }

          await casePage.pathActionButton.click();
          console.log(`Clicked "Mark Status as Complete" to move the status to "${stageName}".`);

          const dialogAppeared = await dialog
            .waitFor({ state: 'visible', timeout: 3000 })
            .then(() => true)
            .catch(() => false);

          if (dialogAppeared) {
            const requiredField = STAGE_REQUIRED_FIELDS[stageName];
            if (requiredField) {
              const combobox = dialog.getByRole('combobox', { name: requiredField.label, exact: true });
              await combobox.click();
              // The dropdown's options render asynchronously after the
              // click (a Lightning open animation) - a hard pause here,
              // not just an actionability wait on the option itself, is
              // what it actually takes for the click right after to land on
              // the real option instead of firing too early.
              await page.waitForTimeout(1500);
              const option = dialog.getByText(requiredField.optionText, { exact: true });
              await option.waitFor({ state: 'visible', timeout: 10000 });
              await option.click();
              // Give the selection a moment to actually register on the
              // field before confirming - otherwise Done can fire while the
              // combobox still reports empty, reproducing the same
              // "required" validation error the selection was meant to fix.
              await expect(combobox).not.toHaveText('--None--', { timeout: 5000 });
              console.log(`Selected ${requiredField.label}="${requiredField.optionText}" in the "Edit Dependencies" dialog.`);
            }
            await dialog.getByRole('button', { name: /^(Save|Done)$/ }).click();
            console.log(`Confirmed the dialog - saving the status change to "${stageName}".`);
          }

          // The Case Details panel's Status field updates reactively once the
          // transition commits - the quickest, most direct on-page
          // confirmation that it actually landed, matching what a user
          // looking at the record would call "the case status". Closing a
          // Case in particular can trigger extra backend processing (e.g.
          // workflow rules), so the path itself showing the new stage as
          // selected can lag noticeably behind this field actually updating.
          // This is the only log in this block that confirms the status
          // change actually landed - everything logged above it just
          // describes an action taken, not a confirmed outcome.
          await expect(casePage.caseDetailsStatusValue).toContainText(stageName, { timeout: 15000 });
          console.log(`Case status is updated to "${stageName}" as expected.`);
        }).toPass({ timeout: 45000 });
      });

      if (onStageConfirmed) {
        await onStageConfirmed(stageName);
      }
    }
  });
}

// Persists every case this suite creates (Case Number, Id-bearing URL, and the
// field combination used) so the whole batch can be found and bulk-deleted
// later without having to re-derive which records were test data.
export function trackCreatedCase(record: CreatedCaseRecord) {
  // updateValue (not getValue+setValue) — those two calls aren't atomic, and
  // with several parallel workers each creating and tracking their own Case
  // around the same moment, two reading the same "before" array and writing
  // back their own "after" array would silently drop whichever wrote first.
  casesFlow.updateValue('createdCases', (existing: CreatedCaseRecord[] = []) => [...existing, record]);
  console.log(`Case ${record.caseNumber} recorded in caseManagementFlowState.json.`);
}
