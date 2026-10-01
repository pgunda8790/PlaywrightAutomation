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

  //Filter bar Locators
  alumniFilterPill:Locator;
  applyFilterButton:Locator;
  clearFilterButton:Locator;

  //Filter bar Locators - Group dropdown (new UI: ueptest/uepdevsum) — filters
  //live under a "Group" dropdown and apply immediately on click, no Apply button
  categoryFilterButton:Locator;


 
  constructor(private page: Page,registerData:any) {

    const frame = page.frameLocator("//iframe[@title='Secure payment input frame']");

    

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
    // Card's CTA now reads "More Info" and lands on /alumni/event-detail,
    // which has its own separate "Register" button (below) that leads to the
    // actual registration form (/alumni/event-registration). Matched by class,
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
    this.dropdownButton=page.locator("//label[text()='What is your preferred networking format?']/parent::span//following-sibling::div//button");
    this.groupDiscussion=page.locator("//span[normalize-space(text())='Group Discussions']");
    this.nextButton=page.locator("//button[text()='Next']");
    this.backButton=page.locator("//Button[normalize-space()='Back']");
    this.eventConfirmationMessage=page.locator("//h1[text()='BU Event Confirmation']");
    this.firstNameError = page.locator("//div[span[text()='First Name'] and normalize-space(text())='Complete this field.']")
    this.lastNameError = page.locator("//div[span[text()='Last Name'] and normalize-space(text())='Complete this field.']")
    this.emailError = page.locator("//div[span[text()='Email'] and normalize-space(text())='Complete this field.']")
    this.registrationExsistsError=page.locator(`//p[contains(normalize-space(),"It appears you've already registered for this event")]`);
    this.paymentDeclinedError=page.locator("//*[normalize-space(text())='Your card has been declined.']");
    this.cardExpiredBannerError=page.locator("//*[@role='alert']//p[contains(normalize-space(),'expiration') and contains(normalize-space(),'past')]");
    this.previousMonthButton=page.locator("//button[@aria-label='Previous month']");
    this.nextMonthButton=page.locator("//button[@aria-label='Next month']");
    this.monthYearHeading=page.locator("//h2[@class='se-month-title']");

    //Filter bar Locators
    this.alumniFilterPill=page.locator("//span[normalize-space()='Alumni']");
    this.applyFilterButton=page.locator("//button[normalize-space()='Apply']");
    this.clearFilterButton=page.locator("//button[normalize-space()='Clear']");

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
    this.donationCommunity = page.locator("//p[contains(normalize-space(),'Donation for Community')]");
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

   //Payment Locators
    this.paymentStep=page.locator("//span[text()='Payment']/ancestor::li[@class='se-step se-step_active']");
    this.paymentDue=page.locator("//h2[normalize-space()='Payment Due']");
    this.paymentEventFee=page.locator("//span[text()='Event Fee']/following-sibling::span");
    this.paymentAdditionalEventFee=page.locator("//span[text()='Additional Event Fee']/following-sibling::span");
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
    this.paymentDeclinedError=page.locator("//p[contains(normalize-space(),'Your card has been declined.')]");







}

  // Category checklist option by its exact visible label — e.g. "Young Alumni",
  // "Educational", "Social". Parameterized rather than a fixed per-category
  // locator since UEP-SUMMIT-34 now checks multiple categories, not just one.
  categoryOption(label: string): Locator {
    return this.page.locator(`//span[normalize-space()='${label}']`);
  }
}