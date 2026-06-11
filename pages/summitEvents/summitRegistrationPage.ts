
import { Page, Locator } from '@playwright/test';

export class summitRegistrationPage {
  
    login:Locator;
    eventCard:Locator;
    eventMonth:Locator;
    eventDate:Locator;
    eventYear:Locator;
    eventName:Locator;
    registerButton :Locator;
    listView:Locator;

    


  constructor(private page: Page,registerData:any)
  
  {
    this.login=page.locator("//span[normalize-space()='Login']");
    this.eventCard=page.locator(`//h3[text()='${registerData.eventDisplayName}']/ancestor::div[@class='summit-events-event-card']`);
    this.eventName = page.locator(`//h3[text()='${registerData.eventDisplayName}']`);
    this.eventMonth =this.eventCard.locator("//span[@class='summit-events-date-month']");
    this.eventDate = this.eventCard.locator("//span[@class='summit-events-date-day']");
    this.eventYear = this.eventCard.locator("//span[@class='summit-events-date-year']");
    this.registerButton = this.eventCard.locator("//a[text()='Register']");
    this.listView= page.locator("//button[@title='List view'][@aria-pressed='true']");
    

    


  }
}


