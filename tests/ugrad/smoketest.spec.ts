import { test } from '@playwright/test';
import { loginSF } from '../../utils/auth';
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
} from '../../utils/UgradHelpers/contactCreationHelper';

// Data-driven UGRAD Contact Creation smoke scenario: fills the Recruitment
// Manager "Data Entry Form" wizard from data/ugrad_test_data.xlsx, verifies
// the resulting Contact (UI confirmation, backend SOQL, record field
// values), then walks every related-list quick link (Inquiries, Contact
// Lifecycles, Affiliated Accounts, AI Engagement Profiles, Opportunities,
// Interactions, Enrollment History) confirming each opens the right record.
// Ends on page.pause() so further steps can be recorded in the Inspector.
for (const row of getContactCreationRows()) {
  test(`${row.TestCaseId}: Open Salesforce for manual recording`, async ({ page }) => {
    test.setTimeout(0); // no timeout — stays open until you close the Inspector

    await loginSF(page);

    const form = await navigateToDataEntryForm(page);
    const identity = await fillContactCreationForm(page, form, row);

    await verifyContactCreatedSuccessMessage(form);
    await verifyContactPersistedInSalesforce(row, identity);

    const { contactsPage, contactRecord } = await openContactRecordFromConfirmation(page, form, identity);
    await verifyContactFields(contactRecord, row, identity);
    await verifyInquiryRecord(contactsPage, contactRecord, row, identity);
    await verifyRelatedListQuickLinks(contactRecord, row, identity);

    await page.pause();
  });
}
