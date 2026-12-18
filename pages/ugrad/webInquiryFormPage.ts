import { Page, Locator } from '@playwright/test';

// The public, unauthenticated "Web Inquiry" form
// (bu--apstage.sandbox.my.site.com/inquire/s/?source=wif) — a single long
// Flow Runtime screen, not the internal Recruitment Manager "Data Entry
// Form" wizard (see dataEntryFormPage.ts). Several sections only render
// once an earlier field is answered (confirmed live): Mobile Number appears
// once SMS opt-in is answered, Hispanic/Latinx once Citizenship = US
// Citizen/Permanent Resident, the whole High School section once Applying
// As = Freshman, and the State dropdown + Zip code only replace the plain
// State/Province text field once Country of Residence = United States. Most
// inputs on this public form render with no linked <label> or aria-label
// (confirmed via a live DOM dump), so most locators here key off the
// input's stable `name` attribute instead of role/label.
export class WebInquiryFormPage {
  firstNameTextbox: Locator;
  lastNameTextbox: Locator;
  emailTextbox: Locator;
  smsOptInSelect: Locator;
  mobileNumberTextbox: Locator;
  dateOfBirthTextbox: Locator;
  citizenshipSelect: Locator;
  hispanicOrLatinoSelect: Locator;
  applyingAsSelect: Locator;
  highSchoolCountryCombobox: Locator;
  // Same TargetX/Aura school-lookup widget as the internal Data Entry
  // Form's — the "_myinput" id suffix is the only stable part (see
  // dataEntryFormPage.ts).
  highSchoolSearchInput: Locator;
  highSchoolListbox: Locator;
  highSchoolGraduationYearSelect: Locator;
  majorOfInterestSelect: Locator;
  kilachandSelect: Locator;
  earlyDecisionSelect: Locator;
  generalStudiesSelect: Locator;
  buFacultyOrStaffCheckbox: Locator;
  parentOrSiblingAlumnusCheckbox: Locator;
  countryOfResidenceCombobox: Locator;
  streetAddressTextbox: Locator;
  cityTextbox: Locator;
  stateSelect: Locator;
  zipCodeTextbox: Locator;
  // Revealing toggle for the whole Parent/Guardian section below it.
  provideParentInfoToggle: Locator;
  parentFirstNameTextbox: Locator;
  parentLastNameTextbox: Locator;
  parentEmailTextbox: Locator;
  nextButton: Locator;
  confirmationMessage: Locator;

  constructor(private page: Page) {
    this.firstNameTextbox = page.locator('input[name="firstName"]');
    this.lastNameTextbox = page.locator('input[name="Last_Name"]');
    this.emailTextbox = page.getByRole('textbox', { name: 'Email' });
    this.smsOptInSelect = page.getByLabel('*Would you like Boston');
    this.mobileNumberTextbox = page.getByRole('textbox', { name: 'Mobile Number' });
    this.dateOfBirthTextbox = page.locator('input[name="Date_of_Birth"]');
    this.citizenshipSelect = page.getByLabel('*Citizenship');
    this.hispanicOrLatinoSelect = page.getByLabel('Are you Hispanic or Latinx?');
    this.applyingAsSelect = page.getByLabel('*Interested in Applying as ?');
    this.highSchoolCountryCombobox = page.getByRole('combobox', { name: 'High School Country' });
    this.highSchoolSearchInput = page.locator('input[id$="_myinput"]');
    this.highSchoolListbox = page.locator('ul.slds-lookup__list');
    this.highSchoolGraduationYearSelect = page.getByLabel('*High School Graduation Year');
    this.majorOfInterestSelect = page.getByLabel('*Major of Interest');
    this.kilachandSelect = page.getByLabel('Are you interested in Kilachand Honors College?');
    this.earlyDecisionSelect = page.getByLabel('Are you interested in early');
    this.generalStudiesSelect = page.getByLabel('Are you interested in the');
    this.buFacultyOrStaffCheckbox = page.locator('input[name="BU_Faculty_Staff_Top"] + label .slds-checkbox_faux');
    this.parentOrSiblingAlumnusCheckbox = page.locator('input[name="Parent_or_sibling_a_Boston_University_alumnus1"] + label .slds-checkbox_faux');
    this.countryOfResidenceCombobox = page.getByRole('combobox', { name: 'Current Country of Residence' });
    this.streetAddressTextbox = page.locator('input[name="Current_Street_address"]');
    this.cityTextbox = page.locator('input[name="City"]');
    this.stateSelect = page.getByLabel('State');
    this.zipCodeTextbox = page.locator('input[name="Zip_code"]');
    this.provideParentInfoToggle = page.locator('#toggle-description-225 > .slds-checkbox_faux');
    this.parentFirstNameTextbox = page.locator('input[name="Parent_guardian_first_name"]');
    this.parentLastNameTextbox = page.locator('input[name="Parent_guardian_last_name"]');
    this.parentEmailTextbox = page.getByRole('textbox', { name: 'Parent/guardian email address' });
    this.nextButton = page.getByRole('button', { name: 'Next' });
    this.confirmationMessage = page.getByText('Thank you for updating your');
  }

  async searchAndSelectHighSchool(searchTerm: string, exactSchoolName: string): Promise<void> {
    // .fill() doesn't reliably trigger this lookup's live-filter listener
    // (same issue as the internal Data Entry Form's own school lookup and
    // the Contacts list-view search box) — type it out instead.
    await this.highSchoolSearchInput.click();
    await this.highSchoolSearchInput.pressSequentially(searchTerm);
    await this.highSchoolListbox.getByText(exactSchoolName, { exact: true }).click();
    // Unlike the internal Data Entry Form wizard (where this same lookup
    // sits on a step that's immediately left behind), this single
    // continuous-scroll page never collapses the results list on its own
    // after a selection — confirmed live, it stays rendered on top of
    // whatever content ends up below it and intercepts clicks there. A
    // plain click elsewhere on the page (an outside-click blur, the same
    // thing a real visitor would do next) closes it; Escape does not.
    await this.page.mouse.click(5, 5);
  }

  async selectHighSchoolCountry(label: string): Promise<void> {
    await this.highSchoolCountryCombobox.click();
    await this.highSchoolCountryCombobox.fill(label.toLowerCase());
    await this.page.getByTitle(label).click();
    // This lookup's results menu stays rendered (and keeps intercepting
    // clicks on whatever page content ends up underneath it once later
    // fields render below) until explicitly dismissed (confirmed live).
    await this.page.keyboard.press('Escape');
  }

  async selectCountryOfResidence(label: string): Promise<void> {
    await this.countryOfResidenceCombobox.click();
    await this.countryOfResidenceCombobox.fill(label.toLowerCase());
    await this.page.getByRole('option', { name: label }).click();
    await this.page.keyboard.press('Escape');
  }
}
