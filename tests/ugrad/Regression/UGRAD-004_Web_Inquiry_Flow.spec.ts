import { test, expect } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { WebInquiryFormPage } from '../../../pages/ugrad/webInquiryFormPage';
import {
  getWebInquiryRows,
  fillWebInquiryForm,
  verifyWebInquiryConfirmation,
  openContactRecordById,
  verifyWebInquiryContactFields,
  verifyWebInquiryInquiryRecord,
  verifyWebInquiryContactLifecycleMirrorsOpportunity,
  verifyWebInquiryInteractionRecord,
  verifyWebInquiryEnrollmentHistoryRecord,
  verifyWebInquiryAffiliatedAccountRecord,
  verifyWebInquiryAIEngagementProfile,
  verifyWebInquiryParentLinkedToStudent,
} from '../../../utils/UgradHelpers/webInquiryHelper';
import { verifyContactPersistedInSalesforce } from '../../../utils/UgradHelpers/contactCreationHelper';

// Data-driven UGRAD Web Inquiry Flow scenario: fills the public,
// unauthenticated "Inquire" form (Experience Cloud site, source=wif) from
// data/ugrad_test_data.xlsx's "Web Inquiry Creation" sheet, verifies the
// public confirmation message, then confirms the resulting Contact (backend
// SOQL, record field values) and every related record it produces —
// Inquiry, Contact Lifecycle/Opportunity, Interaction, Enrollment History,
// Affiliated Account, AI Engagement Profile, and (since this row provides
// Parent/Guardian info) the separate Parent Contact's Relationship back to
// it — mirroring UGRAD-001's depth with this flow's own confirmed-live
// field values. Unlike UGRAD-001/002/003 (the Recruitment Manager "Data
// Entry Form" wizard), there's no Salesforce login involved in reaching the
// form, and no "View Contacts" link on its confirmation screen — the
// Contact is reached afterward by logging into Salesforce separately and
// navigating straight to its record URL.
test.describe('UGRAD Web Inquiry Flow', () => {
  for (const row of getWebInquiryRows()) {
    test(`${row.TestCaseId}: Web Inquiry form submission creates a Contact and every related record in Salesforce`, async ({ page }) => {
      test.setTimeout(180_000);

      await test.step('Browser lands on the Web Inquiry form', async () => {
        await page.goto(process.env.ugradInquiryUrl!);
        await page.waitForLoadState('domcontentloaded');
        await expect(page).toHaveURL(process.env.ugradInquiryUrl!);
      });

      const form = new WebInquiryFormPage(page);
      const { identity, parentIdentity } = await fillWebInquiryForm(page, form, row);

      await verifyWebInquiryConfirmation(form);
      const contact = await verifyContactPersistedInSalesforce(identity);

      const contactRecord = await openContactRecordById(page, contact.Id, identity.fullName);
      await verifyWebInquiryContactFields(contactRecord, row, identity);
      await verifyWebInquiryInquiryRecord(contactRecord, row, identity);
      await verifyWebInquiryContactLifecycleMirrorsOpportunity(contactRecord, row, identity);
      await verifyWebInquiryInteractionRecord(contactRecord, row, identity);
      await verifyWebInquiryEnrollmentHistoryRecord(contactRecord, row, identity);
      await verifyWebInquiryAffiliatedAccountRecord(contactRecord, row, identity);
      await verifyWebInquiryAIEngagementProfile(contactRecord, identity);

      if (parentIdentity) {
        await verifyWebInquiryParentLinkedToStudent(contactRecord, parentIdentity, identity);
      }
    });
  }
});
