
import { Page, Locator } from '@playwright/test';

export class AttendeePage {

  dateLocator:Locator;
  eventLocator:Locator;
  contactName:Locator;
  QRCode:Locator;
  addToCalender:Locator;
  agendaTab:Locator;
  filterSession :Locator;
  sessionContent:Locator;
  descriptionDropdown:Locator;
  sessionRegistrationTab:Locator;
  sessionRegistrationTabActive:Locator;
  sessionToAdd:Locator;
  sessionAddedChecked:Locator;
  uncheckedSession:Locator;
  submit:Locator;
  

  constructor(private page: Page,registerData:any)
  
  {

const frame = page.frameLocator('iframe[src*="blackthorn.io"]');

this.dateLocator = page.locator("//*[@class='product-item__date']/div");
this.eventLocator =page.locator(`//h1[contains(normalize-space(),'${registerData.eventName}')]`)
this.contactName =page.locator(`//*[conatins(normalize-space(),'${registerData.userName}')]`);
this.QRCode = page.locator("//canvas[contains(@aria-label,'QR code')]");
this.addToCalender=page.locator("//span[normalize-space()='Add To Calendar']");
this.agendaTab=page.locator("//button[normalize-space()='My Agenda']");
this.filterSession=page.locator("//span[contains(normalize-space(),'Filter by')]/span");
this.sessionContent=page.locator("(//div[@class='content'])[1]");
this.descriptionDropdown=page.locator("//*[@aria-label='Expand session information']");
this.sessionRegistrationTab=page.locator("//button[normalize-space()='Session Registration']");
this.sessionRegistrationTabActive=page.locator("//button[normalize-space()='Session Registration' and @aria-selected='true']");
this.sessionToAdd = page.locator(`//span[normalize-space()='${registerData.addedSession}']/ancestor::div[@class='product-item__eventDetails']//mat-checkbox[not(contains(@class,'checkbox-checked')) and not(contains(@class,'checkbox-disabled'))]`);
this.sessionAddedChecked = page.locator(`//span[normalize-space()='${registerData.addedSession}']/ancestor::div[@class='product-item__eventDetails']//mat-checkbox[contains(@class,'checkbox-checked')]`);
this.uncheckedSession=page.locator(`//h2[normalize-space()='${registerData.uncheckedSession}']/ancestor::div[@class='product-item__eventDetails']//mat-checkbox[contains(@class,'checkbox-checked')]`);
this.submit=page.locator("//span[contains(normalize-space(),'CONFIRM')]");

}}
