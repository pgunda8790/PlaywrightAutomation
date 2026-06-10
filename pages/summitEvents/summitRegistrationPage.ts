import {Page,Locator} from '@playwright/test';


export class summitRegistration
{

loginLink:Locator;
eventCard:Locator;
registerButton:Locator;
eventMonth:Locator;
eventDate:Locator;
eventYear:Locator;
firstName:Locator;
lastName:Locator;
email:Locator;
dropdownButton:Locator;
groupDiscussion:Locator;


 
  constructor(private page: Page,registerData:any) {
   this.loginLink= page.locator("//span[contains(normalize-space(),'Login')]");
   this.eventCard=page.locator(`//h3[normalize-space()='${registerData.orientationFor}']/ancestor::div[@class='summit-events-event-card']`)
   this.registerButton =this.eventCard.locator("//a[contains(text(),'Register')]");
   this.eventMonth=this.eventCard.locator("//span[@class='summit-events-date-month']");
   this.eventDate=this.eventCard.locator("//span[@class='summit-events-date-day']");
   this.eventYear=this.eventCard.locator("//span[@class='summit-events-date-year']");
   this.firstName=page.locator("//label[text()='First Name']/following-sibling::div//input");
   this.lastName=page.locator("//label[text()='Last Name']/following-sibling::div//input");
   this.email=page.locator("//label[text()='Email']/following-sibling::div//input");
   this.dropdownButton=page.locator("//label[text()='What is your preferred networking format?']/parent::span//following-sibling::div//button");
   this.groupDiscussion=page.locator("//span[normalize-space(text())='Group Discussions']");
   
}
}