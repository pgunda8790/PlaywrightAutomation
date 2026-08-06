import { Page } from '@playwright/test';
import { LoginPage } from '../pages/loginPage';


export async function userLoginByPassMFA(page: Page,username:string) {


  const login = new LoginPage(page);
  try
  {
  await login.buLoginName.fill(username);
  await login.buPassword.fill(process.env.BUTestPassword!);
  await login.buLoginContinue.click();
  await page.waitForLoadState('domcontentloaded');

  const bypassButtonVisible = await login.enterByPassCode
    .waitFor({ state: 'visible', timeout: 10000 })
    .then(() => true)
    .catch(() => false);
  if (bypassButtonVisible) {
    await login.enterByPassCode.click();
  }

  await login.bypassCode.fill(process.env.BUPasscode!);
  await login.verifyCode.click();
  await login.trustBrowser.click();
  await page.waitForLoadState('networkidle', { timeout: 60000 });
  await login.homePage.waitFor({ state: 'visible' });
  }
  catch(err){
    throw err;
  }

}