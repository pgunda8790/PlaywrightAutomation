import { Page, Locator } from '@playwright/test';

export class LoginPage {

  
  moreTabs:Locator;
  accounts:Locator;

 
      await page.click('//a[normalize-space()="Accounts"]');

  constructor(private page: Page) {

   
    
    this.moreTabs=page.locator("//span[normalize-space()='More']");
   
    } 
}
