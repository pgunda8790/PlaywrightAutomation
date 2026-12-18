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
  verifyContactFields,
  verifyInquiryRecord,
  verifyRelatedListQuickLinks,
  verifyEnrollmentHistoryRecord,
  verifyInteractionRecord,
  verifyContactLifecycleMirrorsOpportunity,
  verifyAffiliatedAccountRecord,
} from '../../../utils/UgradHelpers/contactCreationHelper';

// Data-driven UGRAD ENSA Prospect Contact Creation scenario: fills the
// Recruitment Manager "Data Entry Form" wizard (Type of Contact = "ENSA
// Prospect") from data/ugrad_test_data.xlsx, verifies the resulting Contact
// (UI confirmation, backend SOQL, record field values), then walks every
// related-list quick link (Inquiries, Contact Lifecycles, Affiliated
// Accounts, AI Engagement Profiles, Opportunities, Interactions, Enrollment
// History) confirming each opens the right record.
test.describe('UGRAD ENSA Prospect Contact Creation', () => {
  for (const row of getContactCreationRows()) {
    test(`${row.TestCaseId}: ENSA Prospect contact is created and every related record is populated correctly`, async ({ page }) => {
      test.setTimeout(300_000);
      await loginSF(page);
      
      const form = await navigateToDataEntryForm(page);
      const identity = await fillContactCreationForm(page, form, row);

      await verifyContactCreatedSuccessMessage(form);
      
      await verifyContactPersistedInSalesforce(identity);

      const { contactsPage, contactRecord } = await openContactRecordFromConfirmation(page, form, identity);
      await verifyContactFields(contactRecord, row, identity);
      await verifyInquiryRecord(contactsPage, contactRecord, row, identity);
      await verifyRelatedListQuickLinks(contactRecord, row, identity);
      await verifyContactLifecycleMirrorsOpportunity(contactRecord, row, identity);
      await verifyAffiliatedAccountRecord(contactRecord, row, identity);
      await verifyInteractionRecord(contactRecord, row, identity);
      await verifyEnrollmentHistoryRecord(contactRecord, row, identity);
    });
  }
});
