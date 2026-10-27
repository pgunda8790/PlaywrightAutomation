import { test, expect, Page } from '@playwright/test';
import '../../../utils/Screenshothooks';
import { loginSF } from '../../../utils/auth';
import { summitEventSF } from '../../../pages/summitEvents/summitEventPage';

// ============================================================================
// REFERENCE DATA — captured read-only (SOQL "SELECT FIELDS(ALL) ..." via JWT,
// no record created/updated) from the live "Discover Careers in Higher
// Education" Summit Event in ueptest on 2026-10-16. Kept here as the
// authoritative field-by-field record of a real, already-published event so a
// future "create a new event like this one" task has an exact template
// instead of guessing values. This event turned out to be the simplest
// category Summit Events supports — an EXTERNAL event that only publishes a
// listing and hands registration off to an outside URL — so most of the
// internal-registration-flow fields (guest, donation, additional questions,
// fee) are genuinely blank on this record, not omissions.
//
// Summit_Events__c | Id: a3WVZ000001SRBZ2A4
// ----------------------------------------------------------------------------
// Basic Info
//   Name (= "Event Label" field)        : FY27 | Discover Careers in Higher Education | AE
//   Event_Name__c (= "Event Name" field): Discover Careers in Higher Education
//   Event_Status__c                     : Active
//   Event_Type__c                       : (blank)
//   Template__c                         : GeneralSLDS
//   Audience__c                         : General Public
//   Filter_Category__c                  : Career & Professional
//   Event_Sponsor__c                    : (blank)
//   Start_Date__c / End_Date__c         : 2026-10-06 / 2026-10-06 (single-day event)
//
// Location
//   Location_Type__c                    : Online
//   Location_Title__c                   : Online Webinar
//   Location_Address__c / Building__c   : (blank) — no physical address for an online event
//
// Description / Display Text
//   Event_description__c                : (blank) — NOT every event fills this
//   Event_Short_Listing_Description__c  : "Explore career paths across higher education, from student
//                                          affairs and administration to leadership and human resources.
//                                          Hear professionals discuss their journeys and the issues
//                                          shaping the field, then ask questions and connect directly
//                                          with panelists."
//   Event_Footer__c                     : (blank)
//   Event_Full_Text__c (Closed Display) : (blank)
//   Event_Home_Link_Title__c            : Event Home
//   Feed_Registration_Button_Text__c    : Register
//
// Registrant "Ask ..." questions — every one of them is "Do not ask":
//   Phone, Preferred First Name, Gender, Title, Company/Organization,
//   Date Of Birth, Dietary Restrictions, Accessibility Needs, Applicant Type,
//   Last Name As Student, Mailing Address, Preferred Class Year, Pronoun,
//   Registrant Program Of Interest, Relationship To Institution.
//   Ask_If_Parent__c = false. Ask_Third_Party_Registrant__c = (blank).
//
// Additional Info Questions 1-5         : all 5 slots (Type/Text/Pick List) blank — none configured.
//
// Guest Registration
//   Display_Guest_Registration__c       : false — entire Guest section is blank/unused.
//
// Confirmation / Cancel / Submit titles : all blank — left on system defaults.
//
// Contact Matching
//   Contact_Creation__c (summary field) : Full matching contact creation with duplicate management
//   Contact_Matching_Rules__c           : (blank)
//   Contact_Creation_Duplicate_Rule__c  : (blank)
//   Custom_Metadata_Contact_Matching_Method__c : Admissions
//   Contact_Matching_No_Match_Behavior__c      : Create Contact
//   Contact_Matching_Multiple_Match_Behavior__c: Match with most recently modified
//   Lead_matching_rules__c              : (blank)
//   NOTE: unlike every internally-registered event (see FIXED_SUMMIT_EVENT_FIELDS
//   in summitEventSetupHelper.ts), Contact_Matching_Rules__c is blank here. That's
//   consistent with this being an External event — BU's own registration page
//   (trusted.bu.edu) handles the registrant entirely outside this org's Summit
//   Events wizard, so this org never runs its own contact-matching logic for it.
//
// Fee / Payment
//   Event_Fee__c / Event_Fee_Additional__c : (blank) — free listing
//   Payment_Gateway__c                      : No Gateway
//   zBU_Cost_Center_Code__c                 : (blank) — only required once Event Fee > 0
//
// Donation
//   Display_Optional_Donation__c        : false — entire Donation section is blank/unused.
//
// External Event (the defining feature of this record)
//   zBU_External_Event__c                    : true
//   zBU_External_Event_Registration_Link__c  : https://trusted.bu.edu/?sid=1759&gid=2&pgid=20078&cid=35431&ecid=35431&crid=0&calpgid=20064&calcid=35418
//   Alternate_Registration_URL__c            : (blank)
//   Multi_Level_Event__c                     : false
//
// Org / classification metadata
//   zBU_Responsible_Department__c       : Alumni Engagement
//   Area__c / Region__c                 : Other / Other
//   Publication_Style__c                : Public
//   Registration_Email_Restriction__c   : No limit
//   Keep_Registration_Open_During_Event__c : false
//   Close_Event_Days_Before__c          : 0
//   Show_Spots_Remaining__c             : false (Spots_Remaining_Threshold__c: 5, unused while off)
//   Ticketing_Enabled__c                : false
//   Suppress_Verification_Email__c      : false
//   Prevent_Session_Time_Overlaps__c    : true
//   Allow_Other_Attendees__c            : false
//   Hand_Raise_Action__c                : Touchpoint
//   Private_Event__c / zBU_Private_Event__c : false / false
//   zBU_Currency__c                     : USD
//
// Summit_Events_Instance__c | Id: a3RVZ000000TFs12AG (auto-number Name: S-000118)
// ----------------------------------------------------------------------------
//   Instance_Title__c                   : Discover Careers in Higher Education
//   Instance_Short_Description__c       : (same text as Event_Short_Listing_Description__c above)
//   Instance_Start_Date__c / End_Date__c: 2026-10-06 / 2026-10-06
//   Instance_Start_Time__c / End_Time__c: 18:00:00.000Z / 19:30:00.000Z  (2:00-3:30 PM Eastern)
//   Instance_Time_Zone__c               : Eastern Daylight Time (America/New_York)
//   Active_Status__c                    : Active
//   Capacity_Control__c                 : Registrants plus Guests
//   Capacity__c                         : 10
//   Audience__c (instance-level)        : Online — a separate field from the Event's own Audience;
//                                          reads as the instance's delivery mode, not its target audience.
//   Attendee_List__c / Private_Instance__c : false / false
//   Open_Registration__c                : false
//   Registration_Close_Date__c / Time__c: 2026-10-06 / 18:00:00.000Z (closes exactly when the event starts)
//   Reminder_Date__c                    : 2026-10-05 (1 day before)
//   Suppress_Verification_Email__c      : false
//   Virtual_Meeting_Link__c / Virtual_Appointment_Link__c : (blank) — even though Location_Type is
//                                          Online, joining/registering happens entirely on the external
//                                          trusted.bu.edu link above, not an embedded virtual link.
//   All *_Override__c fields (Location/Building/Fee/Filter Category/Region/Area/Cost Center) : (blank)
//                                          — the instance inherits everything from the parent event.
//
// Summit_Events_Question__c            : 0 records — no additional registrant questions on this event.
// Summit_Events_Appointment_Type__c    : 0 records — no appointments configured.
// Donation Allocations (Summit_Events_Fee_Allocation__c) : none — Donation_Allocation_1-5__c all blank.
//
// Fields captured above but NOT automated below — their live Lightning label on
// the "New Summit Events" form hasn't been confirmed by any existing spec yet
// (unlike Event Label/Name/Status/Audience/Location/Payment Gateway, which
// summit_10_CreateEventViaUI.spec.ts already confirmed live and this spec
// reuses). Verify each via codegen against the live form before wiring up:
// Filter Category, External Event (checkbox) + External Event Registration
// Link, Template, Event Type, Responsible Department, Area, Region,
// Registration Email Restriction, Close Event Days Before, Keep Registration
// Open During Event, Show Spots Remaining (+ Threshold), Publication Style,
// Hand Raise Action, Prevent Session Time Overlaps, Allow Other Attendees.
// Likewise, the Instance fields above are reference-only: a Summit Events
// Instance is created from a "New" action on the parent event's own record
// page (see summitEventPage.ts -> summitEventsInstancesPanel), which needs a
// saved parent event Id — out of scope while this spec deliberately never
// saves (see page.pause() below).
// ============================================================================

test.describe('Summit Event Setup', () => {

  test('Valid event creation', async ({ page }) => {
    test.setTimeout(0); // no timeout — stays open at the end for manual review

    const summitSF = new summitEventSF(page, {});

    // Same navigation path as summit_10_CreateEventViaUI.spec.ts — see that
    // file's comment for why this goes through the App Launcher rather than a
    // direct nav-bar link click.
    await test.step('Login to SalesForce and open the Summit Events list', async () => {
      await loginSF(page);
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(5000);
      await summitSF.appLauncher.click();
      await summitSF.appSearch.fill('Summit');
      await summitSF.summitEvents.first().click();
      await summitSF.summitEventsTab.waitFor({ state: 'visible', timeout: 30000 });
      await summitSF.summitEventsTab.click();
      await page.waitForTimeout(3000);
      await summitSF.recentView.waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(1000);
      await summitSF.recentView.click();
      await page.waitForLoadState('domcontentloaded');
      await summitSF.all.click();
      await summitSF.summitEventsAllHeading.waitFor({ state: 'visible', timeout: 10000 });
      await page.getByRole('button', { name: 'New' }).click();
    });

    await test.step('Fill basic event details (from the live "Discover Careers in Higher Education" record)', async () => {
      await page.getByRole('textbox', { name: 'Event Label' }).fill('FY27 | Discover Careers in Higher Education | AE');
      await page.getByRole('textbox', { name: 'Event Name' }).fill('Discover Careers in Higher Education');
      await page.getByRole('combobox', { name: 'Event Status' }).click();
      await page.getByRole('option', { name: 'Active', exact: true }).click();

      // Source record is a single-day event (Start_Date__c = End_Date__c =
      // 2026-10-06), but that date is already in the past by the time this
      // spec was written (today is 2026-10-16) and Salesforce rejects a Start
      // Date prior to today — pick any upcoming same-day date instead of
      // literally 2026-10-06. Replace the day below with a real future date
      // before running.
      await page.getByRole('textbox', { name: 'Start Date', exact: true }).click();
      await page.getByRole('gridcell', { name: '25', exact: true }).click();
      await page.getByRole('textbox', { name: 'End Date', exact: true }).click();
      await page.getByRole('gridcell', { name: '25', exact: true }).click();

      // Dual-listbox widget — same control confirmed live by summit_10 for
      // "Alumni"; "General Public" is this event's actual selected value.
      await page.getByLabel('Audience').getByRole('option', { name: 'General Public' }).click();
      await page.getByLabel('Audience').getByRole('button', { name: 'Move selection to Chosen' }).click();

      // Event_Sponsor__c is blank on the source record — left unset.
    });

    await test.step('Fill location details', async () => {
      await page.getByRole('textbox', { name: 'Location Title' }).fill('Online Webinar');
      // Location_Address__c / Building__c are blank on the source record —
      // left unset (no physical address for an online-only event).
    });

    await test.step('Fill short listing description', async () => {
      // Event_description__c is blank on the source record — unlike
      // summit_10's generic fill, this real event never set it, so it's
      // deliberately skipped here too.
      await page.getByRole('textbox', { name: 'Event Short Listing' }).fill(
        'Explore career paths across higher education, from student affairs and administration to leadership and human resources. Hear professionals discuss their journeys and the issues shaping the field, then ask questions and connect directly with panelists.'
      );
      // Event_Footer__c / Event_Full_Text__c (Closed Display Text) are blank
      // on the source record — left unset.
    });

    // Every "Ask ..." field is "Do not ask" on the source record — all left
    // at their default, nothing to configure here.

    // No Additional Info Questions configured on the source record (all 5
    // Type/Text/Pick List slots blank) — section skipped entirely.

    // Display_Guest_Registration__c is false on the source record — the
    // entire Guest Registration section is skipped (checkbox left unchecked).

    // Event_Confirmation_Title__c / Event_Cancel_Review_Title__c /
    // Event_Submit_Title__c are all blank on the source record — left on
    // their system defaults.

    // Contact_Matching_Rules__c is blank on the source record (see the
    // REFERENCE DATA note above on why — this is an External event) — left
    // unset rather than selecting "Use Salesforce Duplicate Rule (Person
    // Account)" the way summit_10's generic fill does.

    await test.step('Configure payment gateway', async () => {
      // Event_Fee__c / Event_Fee_Additional__c are blank on the source
      // record — left unset (free listing).
      await page.getByRole('combobox', { name: 'Payment Gateway' }).click();
      await page.getByText('No Gateway', { exact: true }).click();
    });

    // Display_Optional_Donation__c is false on the source record — the
    // entire Donation section is skipped (checkbox left unchecked).

    // External Event toggle + External Event Registration Link — the
    // defining fields on this record (zBU_External_Event__c = true,
    // zBU_External_Event_Registration_Link__c = the trusted.bu.edu URL in the
    // REFERENCE DATA block above) are deliberately NOT automated here: their
    // live field label on this layout hasn't been confirmed yet. Confirm via
    // codegen against the live "New Summit Events" form, then add here.

    await page.pause(); // stays open here for manual review — close the Inspector/browser to end the test
    // No Save is ever clicked in this spec — matches summit_10's convention
    // and the explicit requirement that this reference spec must not create
    // anything live.

  });

});
