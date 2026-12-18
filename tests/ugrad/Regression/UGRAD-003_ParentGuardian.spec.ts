import { test } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { loginSF } from '../../../utils/auth';
import {
  getContactCreationRows,
  navigateToDataEntryForm,
  fillContactCreationForm,
  verifyContactCreatedSuccessMessage,
  verifyContactPersistedInSalesforce,
  openContactRecordFromConfirmation,
} from '../../../utils/UgradHelpers/contactCreationHelper';
import {
  getParentGuardianCreationRows,
  fillParentGuardianCreationForm,
  verifyParentGuardianContactFields,
  verifyParentGuardianAIEngagementProfile,
  verifyParentGuardianLinkedToStudent,
  verifyParentGuardianHasNoEnsaOnlyRecords,
} from '../../../utils/UgradHelpers/parentGuardianCreationHelper';

// Data-driven UGRAD Parent/Guardian Contact Creation scenario: a
// Parent/Guardian Contact only means something once it's linked to a
// Student, so this spec first creates a fresh ENSA Prospect Student (reusing
// the exact same ENSA Prospect Creation row/helpers as UGRAD-001, for the same
// org) to guarantee a Student Contact exists to link against — the wizard's
// "Student Email" step only narrows to a single selectable match when given
// a real Contact's email. It then fills the Data Entry Form wizard (Type of
// Contact = "Parent/Guardian") for data/ugrad_test_data.xlsx's own row,
// links it to that Student, and verifies the resulting Contact (UI
// confirmation, backend SOQL, record field values) plus its AI Engagement
// Profile and Relationship-to-Student related-list quick links — and
// confirms every ENSA-only related record (Inquiries, Contact Lifecycles,
// Opportunities, Interactions, Enrollment History, Affiliated Accounts)
// stays empty. Validation points mirror the ENSA Prospect spec wherever the
// Parent/Guardian flow collects the same data.
test.describe('UGRAD Parent/Guardian Contact Creation', () => {
  for (const row of getParentGuardianCreationRows()) {
    test(`${row.TestCaseId}: Parent/Guardian contact is created and linked to a Student`, async ({ page }) => {
      test.setTimeout(0);
      await loginSF(page);

      await page.pause();

      const studentRow = getContactCreationRows().find(r => r.Org === row.Org);
      if (!studentRow) {
        throw new Error(`No "ENSA Prospect Creation" row found for Org="${row.Org}" to create the Student this Parent/Guardian links to`);
      }

      const form = await navigateToDataEntryForm(page);

      const studentIdentity = await fillContactCreationForm(page, form, studentRow);
      await verifyContactCreatedSuccessMessage(form);
      await verifyContactPersistedInSalesforce(studentIdentity);
      await form.finishButton.click();

      const identity = await fillParentGuardianCreationForm(page, form, row, studentIdentity.uniqueEmail, studentIdentity.fullName);
      await verifyContactCreatedSuccessMessage(form);
      await verifyContactPersistedInSalesforce(identity);

      const { contactRecord } = await openContactRecordFromConfirmation(page, form, identity);
      await verifyParentGuardianContactFields(contactRecord, identity);
      await verifyParentGuardianAIEngagementProfile(contactRecord, identity);
      await verifyParentGuardianLinkedToStudent(contactRecord, identity, studentIdentity.fullName);
      await verifyParentGuardianHasNoEnsaOnlyRecords(contactRecord);
    });
  }
});
