import { test } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { loginSF } from '../../../utils/auth';
import {
  navigateToDataEntryForm,
  verifyContactCreatedSuccessMessage,
  verifyContactPersistedInSalesforce,
  openContactRecordFromConfirmation,
} from '../../../utils/UgradHelpers/contactCreationHelper';
import {
  getCounselorCreationRows,
  fillCounselorCreationForm,
  verifyCounselorContactFields,
  verifyCounselorAffiliatedAccountRecord,
  verifyCounselorAIEngagementProfile,
  verifyCounselorHasNoEnsaOnlyRecords,
} from '../../../utils/UgradHelpers/counselorCreationHelper';

// Data-driven UGRAD Counselor Contact Creation scenario: fills the
// Recruitment Manager "Data Entry Form" wizard (Type of Contact =
// "Counselor") from data/ugrad_test_data.xlsx, verifies the resulting
// Contact (UI confirmation, backend SOQL, record field values), then checks
// its Affiliated Account (the organization selected during creation) and AI
// Engagement Profile related-list quick links — plus confirms every
// ENSA-only related record (Inquiries, Contact Lifecycles, Opportunities,
// Interactions, Enrollment History, Relationships) stays empty. Validation
// points mirror the ENSA Prospect spec wherever the Counselor flow collects
// the same data.
test.describe('UGRAD Counselor Contact Creation', () => {
  for (const row of getCounselorCreationRows()) {
    test(`${row.TestCaseId}: Counselor contact is created and every related record is populated correctly`, async ({ page }) => {
      test.setTimeout(180_000);
      await loginSF(page);

      const form = await navigateToDataEntryForm(page);
      const identity = await fillCounselorCreationForm(page, form, row);

      await verifyContactCreatedSuccessMessage(form);
      await verifyContactPersistedInSalesforce(identity);

      const { contactRecord } = await openContactRecordFromConfirmation(page, form, identity);
      await verifyCounselorContactFields(contactRecord, row, identity);
      await verifyCounselorAffiliatedAccountRecord(contactRecord, row, identity);
      await verifyCounselorAIEngagementProfile(contactRecord, identity);
      await verifyCounselorHasNoEnsaOnlyRecords(contactRecord);
    });
  }
});
