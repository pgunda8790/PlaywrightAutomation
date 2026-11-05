import {Page,Locator} from '@playwright/test';


export class summitRegistrationPage
{

  loginLink:Locator;
  eventCard:Locator;
  registerButton:Locator;
  moreInfoLink:Locator;
  detailPageRegisterButton:Locator;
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
    this.eventMonth=this.eventCard.locator("//span[@class='summit-events-date-month']");
    this.eventDate=this.eventCard.locator("//span[@class='summit-events-date-day']");
    this.eventYear=this.eventCard.locator("//span[@class='summit-events-date-year']");
    this.description=this.eventCard.locator("//p[@class='summit-events-event-description']"); 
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
    this.payButton=page.locator("//button[contains(normalize-space(),'Pay $')]");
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

  // Category checklist option by its exact visible label — e.g. "Young Alumni",
  // "Educational", "Social". Parameterized rather than a fixed per-category
  // locator since UEP-SUMMIT-34 now checks multiple categories, not just one.
  categoryOption(label: string): Locator {
    return this.page.locator(`//span[normalize-space()='${label}']`);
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
}