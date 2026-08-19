import { Page, Locator } from '@playwright/test';

export class LoginPage {

  
  moreTabs:Locator;
  accounts:Locator;

  constructor(private page: Page) {

   
    
    this.moreTabs=page.locator("//span[normalize-space()='More']");
   
    } 
}
