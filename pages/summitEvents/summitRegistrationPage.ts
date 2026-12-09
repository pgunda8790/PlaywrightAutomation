import {Page,Locator} from '@playwright/test';


export class summitRegistrationPage
{

  loginLink:Locator;
  eventCard:Locator;
  registerButton:Locator;
  moreInfoLink:Locator;
  detailPageRegisterButton:Locator;
  detailLocationType:Locator;
  detailLocationRow:Locator;
  detailGetDirectionsLink:Locator;
  detailCategoryTag:Locator;
  detailAboutSection:Locator;
  eventMonth:Locator;
  eventDate:Locator;
  eventYear:Locator;
  firstName:Locator;
  lastName:Locator;
  email:Locator;
  phone:Locator;
  yourInformationStepActive:Locator;
  ticketsStepActive:Locator;
  completeRegistrationButton:Locator;
  dropdownButton:Locator;
  groupDiscussion:Locator;
  nextButton:Locator;
  backButton:Locator;
  backToEditButton:Locator;
  eventConfirmationMessage:Locator;
  appointmentStep:Locator;
  noOfGuests:Locator;
  guestStep:Locator;
  totalGuests:Locator;
  addGuestButton:Locator;
  eventCost: Locator;
  additionalFee: Locator;
  eventCostValue: Locator;
  additionalFeeCost: Locator;
  donationCommunity:Locator
  donationDropdown: Locator;
  donationFundLabel: Locator;
  fundCampaign:Locator;
  childSupportAllocation:Locator;
  donationAmount: Locator;
  paymentStep: Locator;
  paymentDue: Locator;
  paymentEventFee: Locator;
  paymentAdditionalEventFee: Locator;
  paymentoptionalDonation: Locator;
  paymenttotal: Locator;
  cardNumber: Locator;
  payButton: Locator;
  cashAppPayTab: Locator;
  expiryDate: Locator;
  cvc: Locator;
  billingCountry: Locator;
  postalCode: Locator;
  appointmentStepNonActive:Locator;
  firstNameError: Locator;
  lastNameError: Locator;
  emailError: Locator;
  otherDonation: Locator;
  customDonationInput: Locator;
  donationStepActive: Locator;
  cardNumberError: Locator;
  expiryDateError: Locator;
  cvcError: Locator;
  fieldValidationError: Locator;
  registrationExsistsError:Locator;
  paymentDeclinedError:Locator;
  cardExpiredBannerError:Locator;
  previousMonthButton:Locator;
  nextMonthButton:Locator;
  monthYearHeading:Locator;
  description:Locator;

  // Home Page (Event Home Page) level elements — distinct from the per-event
  // card's own `description` above. Confirmed live 2026-11-12 via the real
  // rendered markup. [HOME-003][HOME-004][SYNC-005]
  heroBannerImage:Locator;
  homeDescriptionParagraph:Locator;
  terrierDispatchLink:Locator;
  signatureEventsHeading:Locator;
  signatureEventsLinks:Locator;
  // Confirmation page's "Add to Calendar" panel (c-summit-events-add-to-
  // calendar) — confirmed live 2026-11-12. [POSTREG-001]
  addToCalendarPanel:Locator;
  addToCalendarButtons:Locator;
  addToCalendarGoogleButton:Locator;

  // Step-indicator locators (generic — not tied to one named step like
  // ticketsStepActive/donationStepActive/etc. above). activeStepLabel reads
  // whichever step is currently active (UEP-SUMMIT-90); stepLabels lists
  // every step currently rendered in the breadcrumb, letting a test confirm
  // which named steps are present/absent for a given event config
  // (UEP-SUMMIT-91/95).
  activeStepLabel:Locator;
  stepLabels:Locator;

  //Filter bar Locators
  alumniFilterPill:Locator;
  applyFilterButton:Locator;
  clearFilterButton:Locator;
  // Confirmed live 2026-11-03 (UEP-SUMMIT-74).
  keywordFilterInput:Locator;
  // Confirmed live 2026-11-03 via screenshot (UEP-SUMMIT-71/74) — shared
  // empty-state shown whether a month has no events or a filter/keyword
  // matches nothing. Matched on the stable "No events found" prefix; the
  // calendar's variant appends "for <Month Year>", the filter/keyword variant
  // doesn't.
  noEventsFoundMessage:Locator;

  //Filter bar Locators - Group dropdown (new UI: ueptest/uepdevsum) — filters
  //live under a "Group" dropdown and apply immediately on click, no Apply button
  categoryFilterButton:Locator;
  categoryFilterButtonElement:Locator;
  categoryFilterBadge:Locator;

  // Filter bar Locators - Region, School/College/Unit (new UI only). Confirmed
  // live 2026-11-12 via each button's own data-field attribute: Region ->
  // Region__c, School/College/Unit -> College__c. Region is single-select
  // (radio-like) — its own button TEXT changes ("REGION: ALL" <->
  // "REGION: NEW ENGLAND") instead of gaining a count badge, and the dropdown
  // auto-closes after any selection. School/College/Unit is a real multi-select
  // checklist (actual <input type="checkbox"> options) like Category, with the
  // same se-fdrop-badge count-badge pattern and a panel that stays open after
  // a click.
  regionFilterButtonElement:Locator;
  schoolCollegeFilterButtonElement:Locator;
  schoolCollegeFilterBadge:Locator;

  // Event Format filter (new UI only) — data-field="Location_Type__c" per
  // FILTER-006's own confirmed mapping ("Event Format -> Location_Type__c"),
  // but no locator for it existed anywhere in this suite before [FILTER-016]
  // (UEP-2730) needed one. Whether it renders as a single-select button list
  // (like Region) or a multi-select checkbox checklist (like Category/School)
  // hasn't been confirmed live yet — eventFormatOption() below matches either
  // markup so this works regardless of which the org actually uses.
  eventFormatFilterButtonElement:Locator;

  // Unscoped — every event card currently rendered in the list, regardless of
  // name. Used to assert narrowing/resetting counts rather than one specific
  // event's visibility.
  allEventCards:Locator;

  // Multi-Level Event Registration locators. Confirmed live 2026-10-28: a
  // Multi-Level event's card shows "Register" directly (no "More Info" ->
  // detail page hop — see registerButton above, reused here) and its href
  // goes straight to a dedicated page (Multi_Level_Registration_URL__c +
  // "?eventId=..." — see summitEventSetupHelper.ts) that folds instance
  // selection into the "Your Information" step itself: a real
  // getByRole('checkbox', ...) per instance (accessible name is the full
  // "<Instance_Title__c>, <date>, <time+tz>, <fee>" string — substring match
  // on just the title is enough and survives the dynamic date), its own
  // First/Last/Email textboxes (different markup from the single-instance
  // firstName/lastName/email above — real <label>/textbox role pairing, not
  // the label-sibling-div XPath), and a dynamic submit button whose label is
  // literally "Register for N Events" (N = number of instances checked).
  multiLevelFirstName: Locator;
  multiLevelLastName: Locator;
  multiLevelEmail: Locator;
  multiLevelContinueButton: Locator;
  multiLevelSelectEventsHeading: Locator;
  // [REG-022] The Multi-Level "Select Events to Attend" screen renders the
  // event's own Event_description__c directly under its <h1> heading —
  // confirmed live 2026-12-08 via a full body-HTML dump: a single, unique
  // `<div class="se-event-desc"><lightning-formatted-rich-text>...` block
  // (a different container from the single-level Details page's
  // detailAboutSection/section.se-details-body above).
  multiLevelEventDescription: Locator;


 
  constructor(private page: Page,registerData:any) {

    // Stripe's Payment Element can mount a second iframe sharing this exact
    // title — an aria-hidden ACH bank-search-results frame — alongside the
    // real, visible card-entry frame. Both match the bare title, so excluding
    // the hidden one keeps this a single-element locator (confirmed live
    // 2026-10-17: a bare title match intermittently resolved to 2 elements,
    // breaking cardNumber/expiryDate/cvc with a strict-mode violation).
    const frame = page.frameLocator("//iframe[@title='Secure payment input frame' and not(@aria-hidden='true')]");

    

    this.loginLink= page.locator("//span[contains(normalize-space(),'Login')]");
    // The events card list (as of the 2026-09 /s/eventshome redesign) renders
    // only the instance title on the card, not "EventName - InstanceTitle"
    // like the old /alumni page — and every instance's title is now set to
    // its parent event's own Name (see FIXED_INSTANCE_FIELDS in
    // summitEventSetupHelper.ts), so matching on EventName is what actually
    // identifies the right card now. eventDisplayName is stale/unused here.
    this.eventCard=page.locator(`//h3[normalize-space()='${registerData.EventName}']/ancestor::div[@class='summit-events-event-card']`)
    // Kept as-is (unused by summit_1's flow now) for the other specs still on
    // the old one-click assumption — see moreInfoLink/detailPageRegisterButton
    // below for the new 2-click path (card -> "More Info" -> detail page ->
    // "Register") the 2026-09 /s/eventshome redesign now requires.
    this.registerButton =this.eventCard.locator("//a[contains(text(),'Register')]");
    // Card's CTA now reads "More Info" and lands on /engage/events/detail,
    // which has its own separate "Register" button (below) that leads to the
    // actual registration form (/engage/events/register). Matched by class,
    // not the button's text, since the class name is the stable part here.
    this.moreInfoLink=this.eventCard.locator("//a[@class='summit-events-register-btn']");
    this.detailPageRegisterButton=page.locator("//a[normalize-space()='Register']");
    // Event Details page (/engage/events/detail) locators — DETAIL-001..005.
    // Confirmed live 2026-11-12 via the real rendered markup (c-summit-events
    // -event-details): each meta row is a <dt> (icon + visually-hidden label)
    // / <dd> (value) pair inside a shared <dl class="se-details-meta"> — the
    // label text only exists as assistive text on the icon, so that's what
    // identifies which row's <dd> is which.
    // "Location type" shows the raw Location_Type__c picklist value
    // ("Online"/"On-Site"/"Off-Campus"), NOT the "Virtual"/"In Person"
    // mapping UEP-185's own AC requires.
    this.detailLocationType=page.locator("//dt[.//span[@class='slds-assistive-text' and normalize-space()='Location type']]/following-sibling::dd[1]");
    // The whole "Location" row's <dd> (location title + address + Get
    // Directions link together) — distinct from "Location type" above.
    // UEP-198's AC says this entire row should not render at all when
    // Location_Type__c = 'Online'.
    this.detailLocationRow=page.locator("//dt[.//span[@class='slds-assistive-text' and normalize-space()='Location']]/following-sibling::dd[1]");
    this.detailGetDirectionsLink=page.locator("a.se-details-link", { hasText: 'Get directions' });
    this.detailCategoryTag=page.locator("section.se-details-tags .se-details-chip");
    this.detailAboutSection=page.locator("section.se-details-body");
    this.eventMonth=this.eventCard.locator("//span[@class='summit-events-date-month']");
    this.eventDate=this.eventCard.locator("//span[@class='summit-events-date-day']");
    this.eventYear=this.eventCard.locator("//span[@class='summit-events-date-year']");
    this.description=this.eventCard.locator("//p[@class='summit-events-event-description']");
    // Home Page level — confirmed live 2026-11-12. [HOME-003][HOME-004][SYNC-005]
    this.heroBannerImage=page.locator("img.hero-banner-image");
    this.homeDescriptionParagraph=page.locator("text=Welcome back, Terriers").first();
    this.terrierDispatchLink=page.getByRole('link', { name: /Terrier Dispatch/i });
    this.signatureEventsHeading=page.getByRole('heading', { name: 'Signature Events', exact: true });
    this.signatureEventsLinks=page.locator("a.signature-events-link");
    this.addToCalendarPanel=page.locator("div.se-add-to-calendar");
    this.addToCalendarButtons=page.locator("a.se-cal-btn");
    this.addToCalendarGoogleButton=page.locator("a.se-cal-btn_google");
    this.firstName=page.locator("//label[text()='First Name']/following-sibling::div//input");
    this.lastName=page.locator("//label[text()='Last Name']/following-sibling::div//input");
    this.email=page.locator("//label[text()='Email']/following-sibling::div//input");
    // As of the 2026-10 wizard redesign, "Your Information" requires a phone
    // number to advance. The input has no stable name/label/placeholder/
    // aria-label attribute — type='tel' is the only thing that uniquely
    // identifies it (confirmed live: exactly 1 per registration form).
    this.phone=page.locator("input[type='tel']");
    // Same se-step/se-step_active/se-step-label pattern as appointmentStep/
    // guestStep below. "Your Information" is always the first step, which
    // carries an extra se-step_first class alongside se-step_active
    // (confirmed live) — contains() rather than an exact class match handles
    // that. Used to confirm we've actually left "Your Information" before
    // acting on whatever step comes next, since that varies by event type.
    this.yourInformationStepActive=page.locator("//span[@class='se-step-label' and text()='Your Information']/ancestor::li[contains(@class,'se-step_active')]");
    // Same pattern — used to confirm we're actually on the new standalone
    // "Tickets" step before clicking through it. Where Tickets falls varies
    // by event type (confirmed live: right after "Your Information" for a
    // plain event, but after "Guests" for a guest-enabled event), so this is
    // checked explicitly rather than assumed to always be step 2.
    this.ticketsStepActive=page.locator("//span[@class='se-step-label' and text()='Tickets']/ancestor::li[contains(@class,'se-step_active')]");
    // Review step's final submit button reads "Complete registration", not
    // "Next" — nextButton (text='Next') doesn't match it.
    this.completeRegistrationButton=page.locator("//button[normalize-space()='Complete registration']");
    this.dropdownButton=page.locator("//label[text()='What is your preferred networking format?']/parent::span//following-sibling::div//button");
    this.groupDiscussion=page.locator("//span[normalize-space(text())='Group Discussions']");
    this.nextButton=page.locator("//button[text()='Next']");
    this.backButton=page.locator("//Button[normalize-space()='Back']");
    // The Review step's single generic back control (confirmed live
    // 2026-11-12, REG-012) — NOT one Edit link per section. UEP-1432's real
    // shipped AC only ever promised "a back arrow returns the constituent to
    // the previous page" (singular); the tracker/skip-reason text describing
    // "every review-screen section has a working Edit link" doesn't match
    // what was actually built.
    this.backToEditButton=page.locator("//button[normalize-space()='← Back to edit']");
    this.eventConfirmationMessage=page.locator("//h1[text()='BU Event Confirmation']");
    this.firstNameError = page.locator("//div[span[text()='First Name'] and normalize-space(text())='Complete this field.']")
    this.lastNameError = page.locator("//div[span[text()='Last Name'] and normalize-space(text())='Complete this field.']")
    this.emailError = page.locator("//div[span[text()='Email'] and normalize-space(text())='Complete this field.']")
    this.registrationExsistsError=page.locator(`//p[contains(normalize-space(),"It appears you've already registered for this event")]`);
    this.cardExpiredBannerError=page.locator("//*[@role='alert']//p[contains(normalize-space(),'expiration') and contains(normalize-space(),'past')]");
    this.previousMonthButton=page.locator("//button[@aria-label='Previous month']");
    this.nextMonthButton=page.locator("//button[@aria-label='Next month']");
    this.monthYearHeading=page.locator("//h2[@class='se-month-title']");
    this.activeStepLabel=page.locator("//li[contains(@class,'se-step_active')]//span[@class='se-step-label']");
    this.stepLabels=page.locator("//span[@class='se-step-label']");

    //Filter bar Locators
    this.alumniFilterPill=page.locator("//span[normalize-space()='Alumni']");
    this.applyFilterButton=page.locator("//button[normalize-space()='Apply']");
    this.clearFilterButton=page.locator("//button[normalize-space()='Clear']");
    this.keywordFilterInput=page.locator("//input[@aria-label='Filter by keyword']");
    this.noEventsFoundMessage=page.getByText(/No events found/i);

    //Multi-Level Event Registration locators — see field declarations above.
    this.multiLevelFirstName=page.getByRole('textbox', { name: 'First Name' });
    this.multiLevelLastName=page.getByRole('textbox', { name: 'Last Name' });
    this.multiLevelEmail=page.getByRole('textbox', { name: 'Email Address' });
    this.multiLevelContinueButton=page.getByRole('button', { name: /^Register for \d+ Events?$/ });
    this.multiLevelSelectEventsHeading=page.getByRole('heading', { name: 'Select Events to Attend' });
    this.multiLevelEventDescription=page.locator('div.se-event-desc');

    //Filter bar Locators - Category dropdown (new UI: ueptest/uepdevsum).
    //This checklist's options aren't exactly Filter_Category__c's active
    //picklist values — it's a larger, differently-worded taxonomy (confirmed
    //live: values like "Affinity/Shared Interest", "Parent", "Stewardship"
    //appear here but aren't in Filter_Category__c's describe result at all).
    //"All-Alumni" — the value the "Alumni Event" test row used to carry —
    //isn't a checkbox here either; it was a stale Filter_Category__c value
    //no longer active in ueptest. "Public" is NOT one of these options and
    //never shows as a checkbox anymore.
    this.categoryFilterButton=page.locator("//span[normalize-space()='Category']");
    // Confirmed live 2026-11-04 via DevTools: the actual <button> (not the
    // inner label span categoryFilterButton targets) gains class
    // "se-fdrop-btn_active" once 1+ options are checked, and carries a
    // "<span class='se-fdrop-badge'>N</span>" showing the selected count.
    this.categoryFilterButtonElement=page.locator("//button[@title='Category']");
    this.categoryFilterBadge=this.categoryFilterButtonElement.locator(".se-fdrop-badge");

    // Region / School-College-Unit (new UI only) — see field-declaration
    // comments above for the confirmed data-field mapping and behavior
    // differences (single-select vs multi-select).
    this.regionFilterButtonElement=page.locator("//button[@title='Region']");
    this.schoolCollegeFilterButtonElement=page.locator("//button[@title='School / College / Unit']");
    this.schoolCollegeFilterBadge=this.schoolCollegeFilterButtonElement.locator(".se-fdrop-badge");
    this.eventFormatFilterButtonElement=page.locator("//button[@title='Event Format']");

    this.allEventCards=page.locator("div.summit-events-event-card");

    //Appointment Locators

    // Same registration step, labeled "Appointments" on sptest/uepdevint but
    // "Sessions" on ueptest — matches either so this locator works across envs.
    this.appointmentStep=page.locator("//span[text()='Appointments' or text()='Sessions']/ancestor::li[@class='se-step se-step_active']");
    this.appointmentStepNonActive=page.locator("//span[@class='se-step-label' and (text()='Appointments' or text()='Sessions')]");

    //Guest locators
    this.guestStep=page.locator("//span[text()='Guests']/ancestor::li[@class='se-step se-step_active']")
    this.noOfGuests=page.locator("//button[@aria-label='Number of Guests']");
    this.totalGuests=page.locator(`//*[normalize-space(text())='Number of Guests']/ancestor::lightning-combobox//lightning-base-combobox-item[@data-value='${registerData.GuestCount}']`);
    // [Guest+Email scenario] Some guest-enabled events (e.g. "Guest Registration
    // Event") use a "+ Add Guest" button that appends one guest card per click,
    // instead of the "Number of Guests" preset-count combobox above.
    this.addGuestButton=page.locator("//button[contains(text(),'Add Guest')]");
    this.fieldValidationError=page.locator("(//div[normalize-space(text())='Complete this field.'])[1]");

    //Donation Locators

    this.eventCost = page.locator("//span[normalize-space()='Event Cost']");
    this.additionalFee=page.locator("//span[normalize-space()='Additional Fee']");
    this.eventCostValue =page.locator("//span[normalize-space()='Event Cost']/following-sibling::span[@class='se-fee-amount']");
    this.additionalFeeCost=page.locator("//span[normalize-space()='Additional Fee']/following-sibling::span[@class='se-fee-amount']");
    // As of the 2026-10 wizard redesign, Donation is its own standalone step
    // (see donationStepActive below) instead of living inline on the
    // attendee-info page. The collapsed step shows only a "No thank you"
    // button — clicking it is what reveals the "Donation for Community
    // Support Initiatives" card with the $0/$10/$20/$30/Other amount buttons
    // (confirmed live on ueptest 2026-10-14). Kept as donationCommunity
    // (rather than renamed) since every other donation-enabled spec still
    // calls register.donationCommunity.click() to reveal the picker.
    this.donationCommunity = page.locator("//button[normalize-space()='No thank you']");
    this.donationDropdown= page.getByRole('combobox', { name: 'Donation Fund' });
    // "Donation Fund" only renders as an interactive combobox (donationDropdown
    // above) when an event has 2+ allocations to choose between (e.g. "All
    // Features Event Automation" — Child Support + Scholarship Fund). With
    // exactly 1 allocation (every other donation-enabled event), there's
    // nothing to choose, so it renders as a plain label + static bold value
    // instead — confirmed live 2026-09-30 on "Paid Event Automation". This
    // label text is present in both variants, so checking it (rather than the
    // combobox role) is the UI-variant-agnostic way to verify "Donation Fund
    // is shown" regardless of how many allocations the event has.
    this.donationFundLabel=page.getByText('Donation Fund', { exact: true });
    this.fundCampaign=page.getByText('Green Earth Campaign');
    // Matches the fund name as visible text regardless of variant — the
    // combobox's selected-value span and the single-allocation static text
    // both render "Child Support" as plain text content.
    this.childSupportAllocation=page.getByText('Child Support', { exact: true });
    this.donationAmount=page.locator(`//button[contains(@class,'se-btn se-donation-amt')and text()='$${registerData.donationFeeToAdd}']`);
    this.otherDonation=page.locator("//button[normalize-space(text())='Other']");
    this.customDonationInput=page.locator("//label[normalize-space()='Donation Amount']/following-sibling::div/input");
    // Same se-step/se-step_active pattern as ticketsStepActive/appointmentStep
    // — confirmed live 2026-10-14 that Donation is now its own standalone
    // wizard step (Your Information -> Tickets -> Donation -> Billing ->
    // Review -> Confirmation) rather than living inline on the attendee page.
    this.donationStepActive=page.locator("//span[@class='se-step-label' and text()='Donation']/ancestor::li[contains(@class,'se-step_active')]");

   //Payment Locators
    // Confirmed live 2026-10-14: the wizard step formerly labeled "Payment" is
    // now labeled "Billing" (still the same step — card entry, same
    // "Payment Due" heading/fee breakdown below). Matches either label so
    // this keeps working regardless of which the current env renders.
    // contains(@class,...) rather than an exact match for the same reason as
    // ticketsStepActive/appointmentStep — se-step_first/other modifier
    // classes can ride along on an active step's <li>.
    this.paymentStep=page.locator("//span[text()='Payment' or text()='Billing']/ancestor::li[contains(@class,'se-step_active')]");
    this.paymentDue=page.locator("//h2[normalize-space()='Payment Due']");
    // As of the 2026-10 wizard redesign, each fee line now reads
    // "Event Fee — <Registrant Name>" / "Additional Event Fee — <Registrant
    // Name>" instead of the bare label — starts-with (rather than an exact
    // match) absorbs that suffix while still telling the two labels apart
    // from each other (an "Additional Event Fee" line also contains the
    // substring "Event Fee", so a plain contains() would wrongly match both).
    // .first(): for a paid event with guests, the Payment Due breakdown lists
    // one "Event Fee"/"Additional Event Fee" row PER PERSON — "Event Fee —
    // <Registrant>" first, then "Event Fee — Guest: <Name>" for each guest
    // (confirmed live on "All Features Event Automation") — so the unscoped
    // starts-with match resolves to multiple elements once guests are
    // involved. The main registrant's own row is always listed first; .first()
    // is a no-op for the single-registrant, no-guest events every other
    // caller of this locator uses, where there's only ever one match anyway.
    this.paymentEventFee=page.locator("//span[starts-with(normalize-space(text()),'Event Fee')]/following-sibling::span").first();
    this.paymentAdditionalEventFee=page.locator("//span[starts-with(normalize-space(text()),'Additional Event Fee')]/following-sibling::span").first();
    this.paymentoptionalDonation=page.locator("//span[text()='Optional Donation']/following-sibling::span");
    this.paymenttotal=page.locator("//span[contains(text(),'Total')]/following-sibling::span");
    this.cardNumber=frame.locator("//input[@id='payment-numberInput']");
    this.expiryDate=frame.locator("//input[@id='payment-expiryInput']");
    this.cvc=frame.locator("//input[@id='payment-cvcInput']");
    this.billingCountry=frame.locator("//select[@id='payment-countryInput']");
    this.postalCode=frame.locator("//input[@id='payment-postalCodeInput']");
    // Was hardcoded to literal "Pay $" — broke the moment a non-USD event
    // (confirmed live 2026-11-12: a EUR event renders "Pay €...") needed this
    // same button. starts-with(...,'Pay ') matches every currency's own
    // symbol without needing one pattern per currency, and still matches
    // every existing USD case exactly as before ("Pay $120.00" starts with
    // "Pay " too).
    this.payButton=page.locator("//button[starts-with(normalize-space(),'Pay ')]");
    // Stripe's unified Payment Element accordion — "Card" and "Cash App Pay"
    // are the only two tabs configured in this org (confirmed live
    // 2026-11-12: Amazon Pay/Crypto are not offered at all). Text-matched
    // rather than a stable id/data-value — Stripe's own accordion tab markup
    // doesn't expose one, same constraint as the card fields' iframe-only ids.
    this.cashAppPayTab=frame.getByText('Cash App Pay', { exact: true });
    this.cardNumberError=frame.locator("//label[contains(text(),'Card number')]/parent::div//p[@id='Field-numberError']");
    this.expiryDateError=frame.locator("//label[contains(text(),'Expiration')]/parent::div//p[@id='Field-expiryError']");
    this.cvcError=frame.locator("//label[contains(text(),'Security code')]/parent::div//p[@id='Field-cvcError']");
    // Confirmed live 2026-10-17: the exact sentence this used to match no
    // longer renders (likely changed by the same Billing/Review redesign as
    // "Continue to Review" — see clickPayButtonWithRetry's own comment) — the
    // user watched a real decline show a banner at the top of the page.
    // Scoped to the same role="alert" container as cardExpiredBannerError
    // (Stripe's shared error-banner pattern) and matched case-insensitively on
    // "declin" so wording drift (declined/decline/Declined) doesn't break it
    // again.
    this.paymentDeclinedError=page.locator("//*[@role='alert']//p[contains(translate(normalize-space(),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'declin')]");







}

  // Category checklist option by its exact value — e.g. "Young Alumni",
  // "Educational", "Social". Parameterized rather than a fixed per-category
  // locator since UEP-SUMMIT-34 now checks multiple categories, not just one.
  //
  // IMPORTANT, confirmed live 2026-11-12: each option is really
  // <label class="se-fdrop-option"><input type="checkbox" value="...">
  // <span>...</span></label>. Clicking the visible <span> text does NOT
  // toggle the checkbox (no badge, no active class, no narrowing) despite
  // being inside the same <label> — only clicking the <input> itself
  // registers. This was the root cause of a previously-filed "known live
  // bug" (category selection doesn't register at all) that turned out to be
  // a test-locator defect, not a product defect — retracted once this fix
  // landed. Targets the checkbox directly rather than the label/span to
  // avoid repeating that mistake.
  categoryOption(label: string): Locator {
    return this.page.locator(`input[type="checkbox"][data-field="Filter_Category__c"][value="${label}"]`);
  }

  // Region option by its exact visible label (e.g. "All", "New England").
  // Confirmed live 2026-11-12: unlike categoryOption/schoolCollegeOption,
  // Region's options are NOT checkboxes — they're real
  // <button data-field="Region__c" data-value="..." class="se-fdrop-option">
  // elements, matching this filter's single-select (radio-like) behavior.
  // The "All" option's own data-value is "" (empty string), not the literal
  // text "All" — confirmed live via a full dump of every option's attribute
  // (the trigger button itself also matches data-field="Region__c" but has
  // no data-value attribute at all, so it's never mistaken for this one).
  regionOption(label: string): Locator {
    const value = label === 'All' ? '' : label;
    return this.page.locator(`//button[@data-field='Region__c' and @data-value='${value}']`);
  }

  // School/College/Unit checklist option by its exact value. Same
  // label-wraps-checkbox structure and same span-click-doesn't-toggle-it
  // quirk as categoryOption above (data-field="College__c") — targets the
  // checkbox directly for the same reason.
  schoolCollegeOption(label: string): Locator {
    return this.page.locator(`input[type="checkbox"][data-field="College__c"][value="${label}"]`);
  }

  // Event Format checklist option by its exact Location_Type__c value (e.g.
  // "In Person", "Hybrid", "Online"). [FILTER-016] Matches BOTH the
  // multi-select checkbox markup (data-field="Location_Type__c") and the
  // single-select button markup (data-field="Location_Type__c"
  // data-value="...") — this filter's real rendering wasn't confirmed live
  // before this was needed (see eventFormatFilterButtonElement's own
  // comment), so this covers either without guessing wrong.
  eventFormatOption(label: string): Locator {
    return this.page
      .locator(`input[type="checkbox"][data-field="Location_Type__c"][value="${label}"]`)
      .or(this.page.locator(`//button[@data-field='Location_Type__c' and @data-value='${label}']`));
  }

  // One checkbox per Summit_Events_Instance__c on a Multi-Level event's
  // registration page. Accessible name is the full "<title>, <date>,
  // <time+tz>, <fee>" string (confirmed live 2026-10-28) — getByRole's
  // default substring match on just the title is deliberate: the date/time
  // portion is dynamic (computed off "today" at setup time), so matching
  // the whole string would break the moment the instance's date rolls.
  multiLevelInstanceCheckbox(instanceTitle: string): Locator {
    return this.page.getByRole('checkbox', { name: instanceTitle });
  }

  // One Session card on the "Select Your Sessions" step (c-summit-events-
  // appointments), by its exact Title__c — e.g. "Required Session", "Locked
  // Session". Confirmed live 2026-11-11: each card is a
  // `div.se-appt-card[data-id]`, carrying `se-appt-card_selected`/
  // `_required`/`_locked` modifier classes and, when full, a child
  // `p.se-appt-full` ("At Capacity"). The exact-token class match (rather
  // than a plain contains()) is deliberate — a naive contains(@class,
  // 'se-appt-card') also matches the card's own inner `se-appt-card-header`
  // div, which is a closer ancestor of the title <p> and would otherwise win.
  sessionCard(title: string): Locator {
    return this.page.locator(
      `//p[@class='se-appt-title' and contains(normalize-space(),'${title}')]` +
      `/ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' se-appt-card ')]`
    );
  }

  // The clickable control inside a Session card — a real ARIA checkbox
  // (role="checkbox"), so getByRole's accessible-name match works directly;
  // accessible name is "<title>" alone when selectable, or "<title>,
  // Required"/"<title>, Locked"/"<title>, At capacity" when not (confirmed
  // live 2026-11-11) — the plain (non-exact) name match here only needs the
  // title prefix, same convention as multiLevelInstanceCheckbox above.
  sessionCheckbox(title: string): Locator {
    return this.page.getByRole('checkbox', { name: title });
  }

  // Generic by-name event card lookup, same structure as the constructor's
  // own `eventCard` (bound to registerData.EventName) but usable for any
  // event name without constructing a whole registerData row — e.g. a real
  // Encompass-routed event like "Welcome to Your Network 2026: Chicago"
  // [SYNC-002], which has no corresponding fixture row.
  eventCardByName(eventName: string): Locator {
    return this.page.locator(`//h3[normalize-space()='${eventName}']/ancestor::div[@class='summit-events-event-card']`);
  }

  // One day-group header on the Sessions step — e.g. "Friday, November 27,
  // 2026" for Sessions with a Start_Date__c, or the literal "To be scheduled"
  // fallback group for Sessions with none (confirmed live 2026-11-11).
  sessionDayGroupHeader(text: string): Locator {
    return this.page.locator('h4.se-appt-category', { hasText: text });
  }
}