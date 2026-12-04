import { Page, Locator } from '@playwright/test';

// The TargetX "Data Entry Form" wizard on the Recruitment Manager app's Home
// tab (Type of Contact -> Source -> Email -> Name -> Demographics -> Majors).
// Each step's "Next" button submits that step and advances the wizard.
export class DataEntryFormPage {
  typeOfContactRadiogroup: Locator;
  nextButton: Locator;
  sourceSelect: Locator;
  emailTextbox: Locator;
  firstNameTextbox: Locator;
  lastNameTextbox: Locator;
  verifyEmailTextbox: Locator;
  dateOfBirthTextbox: Locator;
  applyingAsRadiogroup: Locator;
  hsGraduationYearCombobox: Locator;
  highSchoolSearchInput: Locator;
  highSchoolListbox: Locator;
  citizenshipTypeCombobox: Locator;
  hispanicOrLatinoCombobox: Locator;
  raceCheckbox: Locator;
  firstMajorCombobox: Locator;
  secondMajorCombobox: Locator;
  thirdMajorCombobox: Locator;
  specialInterestCombobox: Locator;
  successMessage: Locator;
  viewContactsLink: Locator;

  constructor(private page: Page) {
    this.typeOfContactRadiogroup = page.getByRole('radiogroup', { name: 'Type of Contact' });
    this.nextButton = page.getByRole('button', { name: 'Next' });
    this.sourceSelect = page.getByLabel('*What is the source?');
    this.emailTextbox = page.getByRole('textbox', { name: 'Email' });
    this.firstNameTextbox = page.getByRole('textbox', { name: 'First Name' });
    this.lastNameTextbox = page.getByRole('textbox', { name: 'Last Name' });
    this.verifyEmailTextbox = page.getByRole('textbox', { name: 'Verify Email' });
    this.dateOfBirthTextbox = page.getByRole('textbox', { name: 'Date of Birth' });
    this.applyingAsRadiogroup = page.getByRole('radiogroup', { name: '*Applying as' });
    this.hsGraduationYearCombobox = page.getByRole('combobox', { name: 'HS Graduation Year/Year of Entry' });
    // The TargetX/Aura school-lookup input's id is auto-generated per render
    // (e.g. "682:0_myinput") — only the "_myinput" suffix is stable.
    this.highSchoolSearchInput = page.locator('input[id$="_myinput"]');
    this.highSchoolListbox = page.getByRole('listbox');
    this.citizenshipTypeCombobox = page.getByRole('combobox', { name: 'Citizenship Type' });
    this.hispanicOrLatinoCombobox = page.getByRole('combobox', { name: 'Are you Hispanic or Latino?' });
    this.raceCheckbox = page.locator('.slds-checkbox_faux').first();
    this.firstMajorCombobox = page.getByRole('combobox', { name: 'First Major' });
    this.secondMajorCombobox = page.getByRole('combobox', { name: 'Second Major' });
    this.thirdMajorCombobox = page.getByRole('combobox', { name: 'Third Major' });
    this.specialInterestCombobox = page.getByRole('combobox', { name: 'Special Interest' });
    this.successMessage = page.getByText(/Contact created successfully/i);
    this.viewContactsLink = page.getByRole('link', { name: 'View Contacts' });
  }

  // Selects the "Type of Contact" radio. The faux-circle click targets the
  // first radio position — fine while every data row uses "ENSA Prospect"
  // (the first option), but would need to target the matching position if a
  // row ever selects a different one.
  async selectTypeOfContact(label: string): Promise<void> {
    await this.page.locator('.slds-radio_faux').first().click();
    await this.page.waitForTimeout(1000);
    await this.page.getByText(label, { exact: true }).click();
    await this.page.waitForTimeout(1000);
  }

  async clickNext(): Promise<void> {
    await this.nextButton.click();
    await this.page.waitForTimeout(1000);
  }

  async selectApplyingAs(label: string): Promise<void> {
    await this.applyingAsRadiogroup.getByText(label, { exact: true }).click();
    await this.page.waitForTimeout(1000);
  }

  async selectHSGraduationYear(year: number): Promise<void> {
    await this.hsGraduationYearCombobox.click();
    await this.page.waitForTimeout(1000);
    await this.page.getByRole('option', { name: String(year), exact: true }).click();
    await this.page.waitForTimeout(1000);
  }

  async searchAndSelectHighSchool(searchTerm: string, exactSchoolName: string): Promise<void> {
    await this.highSchoolSearchInput.fill(searchTerm);
    await this.page.waitForTimeout(1000);
    await this.highSchoolListbox.getByText(exactSchoolName, { exact: true }).first().click();
    await this.page.waitForTimeout(1000);
  }

  async selectCitizenshipType(label: string): Promise<void> {
    await this.citizenshipTypeCombobox.click();
    await this.page.waitForTimeout(1000);
    await this.page.getByText(label).click();
    await this.page.waitForTimeout(1000);
  }

  async selectHispanicOrLatino(label: string): Promise<void> {
    await this.hispanicOrLatinoCombobox.click();
    await this.page.waitForTimeout(1000);
    await this.page.getByRole('option', { name: label, exact: true }).click();
    await this.page.waitForTimeout(1000);
  }

  // No data-sheet column for Race — not covered by this scenario. Always
  // selects the first Race checkbox (American Indian or Alaska Native).
  async selectFirstRaceOption(): Promise<void> {
    await this.raceCheckbox.click();
    await this.page.waitForTimeout(1000);
  }

  async selectFirstMajor(label: string): Promise<void> {
    await this.firstMajorCombobox.click();
    await this.page.waitForTimeout(1000);
    await this.page.getByText(label).click();
    await this.page.waitForTimeout(1000);
  }

  async selectSecondMajor(label: string): Promise<void> {
    await this.secondMajorCombobox.click();
    await this.page.waitForTimeout(1000);
    await this.page.getByRole('option', { name: label }).click();
    await this.page.waitForTimeout(1000);
  }

  async selectThirdMajor(label: string): Promise<void> {
    await this.thirdMajorCombobox.click();
    await this.page.waitForTimeout(1000);
    await this.page.getByRole('option', { name: label, exact: true }).click();
    await this.page.waitForTimeout(1000);
  }

  async selectSpecialInterest(label: string): Promise<void> {
    await this.specialInterestCombobox.click();
    await this.page.waitForTimeout(1000);
    await this.page.getByRole('option', { name: label, exact: true }).click();
    await this.page.waitForTimeout(1000);
  }
}
