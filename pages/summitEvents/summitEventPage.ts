import { Page, Locator } from '@playwright/test';

export class summitEventSF {
  newElement: Locator;
  appLauncher: Locator;
  appSearch: Locator;
  summitEvents: Locator;
  summitEventsTab: Locator;
  recentView: Locator;
  printableView: Locator;
  all: Locator;
  summitEventRegistration: Locator;
  editRegistrationStatus: Locator;
  registrationStatusField:Locator;
  cancelledStatusValue: Locator;
  saveEdit:Locator;

  constructor(private page: Page, registerData: any) {
    this.newElement = page.locator("(//a[@role='button']//div[normalize-space()='New'])[1]");
    this.appLauncher = page.locator("//span[normalize-space(text())='App Launcher']");
    this.appSearch = page.locator("//input[contains(@placeholder,'Search apps and items')]");
    this.summitEvents = page.locator("//a[@data-label='Summit Events']");
    this.summitEventsTab = page.locator("//a[@title='Summit Events']/parent::one-app-nav-bar-item-root");
    this.recentView = page.locator("//button[@title='Select a List View: Summit Events']");
    this.all = page.locator("//span[@title='All']");
    this.printableView = page.locator("//div[@title='Printable View']");
    this.summitEventRegistration = page.locator("//slot[contains(text(),'Summit Events Registrations')]/ancestor::a");
    this.editRegistrationStatus=page.locator("//button[@title='Edit Status']"); 
    this.registrationStatusField=page.locator("//button[@aria-label='Status']");
    this.cancelledStatusValue=page.locator("//lightning-base-combobox-item[@data-value='Cancelled']");
    this.saveEdit=page.locator("//button[@name='SaveEdit']");

  }

  
  getEVRLinkByName(firstName: string, lastName: string) {
    return this.page.locator(
      `//tr[@role='row'][.//td[normalize-space()='${firstName}']][.//td[normalize-space()='${lastName}']][.//td[normalize-space()='Registered']]//a[starts-with(normalize-space(),'EVR')]`
    ).last();
  }
}