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
  finishButton: Locator;
  // Scopes a step's own fields away from the "Recent Data Entry Form
  // Updates" sidebar, which can otherwise match a just-created Contact's
  // name and steal a text-based click (see selectRadioOptionContaining).
  formPanel: Locator;

  // Counselor / Parent-Guardian wizard steps
  counselorEmailTextbox: Locator;
  parentGuardianEmailTextbox: Locator;
  titleTextbox: Locator;
  studentEmailTextbox: Locator;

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
    // Role-agnostic (text match) since TargetX renders this as plain
    // clickable text rather than a consistent button/link role.
    this.finishButton = page.getByText('Finish', { exact: true });

    this.counselorEmailTextbox = page.getByRole('textbox', { name: 'Counselor Email' });
    this.parentGuardianEmailTextbox = page.getByRole('textbox', { name: 'Parent/Guardian Email' });
    this.titleTextbox = page.getByRole('textbox', { name: 'Title' });
    this.studentEmailTextbox = page.getByRole('textbox', { name: 'Student Email' });

    // exact: true matters here — the sidebar's own "Recent Data Entry Form
    // Updates" heading otherwise substring-matches "Data Entry Form" too.
    // Walks up to the nearest enclosing Lightning card (SLDS's standard
    // panel wrapper) so this stays scoped to the wizard's own fields/radios
    // and Next/Previous buttons regardless of how deep the heading itself
    // sits in a given step's markup.
    this.formPanel = page.getByRole('heading', { name: 'Data Entry Form', exact: true })
      .locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " slds-card ")][1]');
  }

  // Selects the "Type of Contact" radio (ENSA Prospect / Counselor /
  // Parent-Guardian). Clicking any faux-circle first opens/focuses the
  // radiogroup; the actual selection is made by the following label click.
  async selectTypeOfContact(label: string): Promise<void> {
    await this.page.locator('.slds-radio_faux').first().click();
    await this.page.waitForTimeout(1000);
    await this.page.getByText(label, { exact: true }).click();
    await this.page.waitForTimeout(1000);
  }

  // Generic "pick this option" click for the plain (non-faux) radiogroups
  // used outside the Type of Contact step — e.g. "Did this counselor attend
  // an event?", "Select from List of Student Contacts".
  async selectRadioOption(label: string): Promise<void> {
    await this.page.getByText(label, { exact: true }).click();
    await this.page.waitForTimeout(1000);
  }

  // Same as selectRadioOption, but matches by substring — for radio options
  // whose full label isn't known up front (e.g. "Select from List of
  // Student Contacts" renders "<Name>, <DOB>, <School>", but a freshly
  // created Student's unique name alone is enough to pick it out).
  async selectRadioOptionContaining(partialLabel: string): Promise<void> {
    await this.formPanel.getByText(partialLabel, { exact: false }).first().click();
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

  // Counselor's "High School/College/Organization" lookup is the exact same
  // TargetX/Aura widget as the school lookup above — just reused under a
  // different step label.
  async searchAndSelectOrganization(searchTerm: string, exactOrgName: string): Promise<void> {
    await this.searchAndSelectHighSchool(searchTerm, exactOrgName);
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
