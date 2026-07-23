import { expect, Page } from "@playwright/test";
import { getSFAccessToken } from "../sfJwtAuth";
import { runSOQL } from "../apiHelper";
import { summitEventSF } from "../../pages/summitEvents/summitEventPage";

const POLL_INTERVAL_MS = 10_000;
const MAX_ATTEMPTS = 3;

export async function verifyRegistration(registerData: any) {
  if (!registerData?.Email || !registerData?.FirstName || !registerData?.LastName) {
    console.error("verifyRegistration called with incomplete data:", registerData);
    return false;
  }

  const email     = registerData.Email.trim().toLowerCase();
  const firstName = registerData.FirstName.trim();
  const lastName  = registerData.LastName.trim();

  const query = `
    SELECT Status__c, Registrant_Email__c, Registrant_First_Name__c, Registrant_Last_Name__c, Event_Name__c
  FROM Summit_Events_Registration__c
  WHERE Registrant_Email__c = '${email}'
  `;

  const accessToken = await getSFAccessToken();

  let result: any[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    result = await runSOQL(query, accessToken);

    if (result.length > 0) {
      console.log("Registered Record Found");
      break;
    }

    if (attempt < MAX_ATTEMPTS) {
      await new Promise(res => setTimeout(res, POLL_INTERVAL_MS));
    }
  }

  if (result.length === 0) {
    console.error(`No registration found after ${(MAX_ATTEMPTS * POLL_INTERVAL_MS) / 1000}s`);
    return false;
  }

  const record = result[0];

  // Check each field individually and log exactly what doesn't match
  const checks = {
    status:    { pass: record.Status__c === 'Registered',                                    expected: 'Registered',  received: record.Status__c },
    email:     { pass: record.Registrant_Email__c?.toLowerCase().trim() === email,           expected: email,         received: record.Registrant_Email__c },
    firstName: { pass: record.Registrant_First_Name__c?.trim() === firstName,               expected: firstName,     received: record.Registrant_First_Name__c },
    lastName:  { pass: record.Registrant_Last_Name__c?.trim() === lastName,                 expected: lastName,      received: record.Registrant_Last_Name__c },
  };

  const failed = Object.entries(checks).filter(([_, v]) => !v.pass);

  if (failed.length > 0) {
    console.error("Registration validation failed. Mismatched fields:");
    for (const [field, { expected, received }] of failed) {
      console.error(`  ${field}: expected "${expected}" | received "${received}"`);
    }
    return false;
  }

  console.log(`Verified: ${record.Registrant_First_Name__c} ${record.Registrant_Last_Name__c} | ${record.Event_Name__c}`);
  return true;
}
export async function clickRequiredEvent(page: Page,registerData:any) {

  const query = `SELECT Name, OwnerID FROM Summit_Events__c`;
  const accessToken = await getSFAccessToken();
  const records = await runSOQL(query, accessToken);

  const matchedEvent = records.find((r: any) =>
    r.Name.toLowerCase().includes(registerData.EventName.toLowerCase())
  );

  if (!matchedEvent) {
    throw new Error(`No event found matching: "${registerData.EventName}"`);
  }

  console.log(`Event found: ${matchedEvent.Name}`);
  await page.getByText(matchedEvent.Name, { exact: false }).first().click();
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(2000);
  await expect(page.getByRole("heading", { name: matchedEvent.Name, exact: false })).toBeVisible();
}

export async function addGuests(page: Page, registerData: any) {
  if (!registerData?.GuestCount && !registerData?.GuestDetails) {
    console.log("No guest data provided, skipping...");
    return;
  }

  // Select number of guests
  if (registerData?.GuestCount) {
    await page.locator(`//lightning-base-combobox-item[@data-value='${registerData.GuestCount}']`).click();
    console.log(`Selected guest count: ${registerData.GuestCount}`);

    // Wait for guest cards to appear
    await page.waitForSelector("//h4[text()='Guest 1']");
  }

  if (!registerData?.GuestDetails) {
    console.log("No guest details provided, skipping...");
    return;
  }

  const guests = registerData.GuestDetails.split('|').map((g: string) => g.trim());

  for (let i = 0; i < guests.length; i++) {
    const [firstName, lastName, phone] = guests[i].split(',').map((f: string) => f.trim());
    const guestNumber = i + 1;
    const guestCard = page.locator(`//h4[text()='Guest ${guestNumber}']/ancestor::div[contains(@class,'se-guest-card')]`);

    if (firstName) {
      await guestCard.locator(`//label[contains(text(),'FirstName')]/following-sibling::div/input`).fill(firstName);
      console.log(`Guest ${guestNumber} FirstName: ${firstName}`);
    }

    if (lastName) {
      await guestCard.locator(`//label[contains(text(),'LastName')]/following-sibling::div/textarea`).fill(lastName);
      console.log(`Guest ${guestNumber} LastName: ${lastName}`);
    }

    if (phone) {
      await guestCard.locator(`//label[contains(text(),'Phone')]/following-sibling::div/input`).fill(phone);
      console.log(`Guest ${guestNumber} Phone: ${phone}`);
    } else {
      console.log(`Phone not provided for Guest ${guestNumber}, skipping...`);
    }
  }
}


export async function appointmentSelection(page: Page, registerData: any) {
  if (!registerData?.appointmentCheckBox) {
    console.log("No appointments provided, skipping...");
    return;
  }

  const appointments = registerData.appointmentCheckBox.split('|').map((a: string) => a.trim());

  for (const appointment of appointments) {
    const locator = page.locator(
      `//p[text()='${appointment}']/ancestor::div[contains(@class,'card-header')]`
    );

    const isVisible = await locator.isVisible().catch(() => false);

    if (!isVisible) {
      console.log(`Appointment not visible, skipping: "${appointment}"`);
      continue;
    }

    await locator.click();
    console.log(`Clicked appointment: "${appointment}"`);
  }
}

// Run BEFORE registration
export async function checkContactExists(registerData: any): Promise<boolean> {
  const email     = registerData.Email.trim().toLowerCase();
  const firstName = registerData.FirstName.trim();

  const accessToken = await getSFAccessToken();

  const query = `
    SELECT Id
    FROM Contact
    WHERE Email = '${email}'
      AND FirstName = '${firstName}'
    LIMIT 1
  `;

  const contacts = await runSOQL(query, accessToken);
  const exists = contacts.length > 0;
  console.log(exists
    ? `ℹ️ Contact already exists before registration`
    : `ℹ️ No contact found before registration — new one should be created`
  );
  return exists;
}

// Run AFTER registration
export async function verifyContactCreatedOrTagged(registerData: any, contactExistedBefore: boolean) {
  const email     = registerData.Email.trim().toLowerCase();
  const firstName = registerData.FirstName.trim();

  const accessToken = await getSFAccessToken();

  // 1. Get latest Registered record
  const registrationQuery = `
    SELECT Id, Contact__c, CreatedDate
    FROM Summit_Events_Registration__c
    WHERE Registrant_Email__c = '${email}'
      AND Registrant_First_Name__c = '${firstName}'
      AND Status__c = 'Registered'
    ORDER BY CreatedDate DESC
    LIMIT 1
  `;

  const registrations = await runSOQL(registrationQuery, accessToken);

  if (registrations.length === 0) {
    console.error(`❌ No Registered record found for ${firstName} (${email})`);
    return false;
  }

  const registration = registrations[0];

  // 2. Check for duplicate contacts
  const duplicateQuery = `
    SELECT Id, FirstName, Email, CreatedDate
    FROM Contact
    WHERE Email = '${email}'
      AND FirstName = '${firstName}'
    ORDER BY CreatedDate ASC
  `;

  const allContacts = await runSOQL(duplicateQuery, accessToken);

  if (allContacts.length === 0) {
    console.error(`❌ No contact found after registration for ${firstName} (${email})`);
    return false;
  }

  if (allContacts.length > 1) {
    console.error(`❌ Duplicate contacts found — Total: ${allContacts.length}`);
    allContacts.forEach((c: any, i: number) => {
      console.error(`  Duplicate ${i + 1}: Id=${c.Id} | CreatedDate=${c.CreatedDate}`);
    });
    return false;
  }

  const contact = allContacts[0];

  // 3. Verify based on pre-check result
  if (contactExistedBefore) {
    console.log(`✅ Pre-existing contact found — verifying it was tagged`);
  } else {
    console.log(`✅ New contact created during registration — verifying it was tagged`);
  }

  // 4. Verify contact is tagged to registration
  if (registration.Contact__c !== contact.Id) {
    console.error(`❌ Contact not tagged to registration`);
    console.error(`  Expected Contact__c: ${contact.Id}`);
    console.error(`  Received Contact__c: ${registration.Contact__c}`);
    return false;
  }

  if (contactExistedBefore) {
    console.log(`✅ Existing contact correctly tagged | Contact Id: ${contact.Id}`);
  } else {
    console.log(`✅ New contact created and tagged | Contact Id: ${contact.Id}`);
  }

  return true;
}

export async function verifyGuestRegistration(registerData: any) {
  if (!registerData?.GuestDetails) {
    console.log("No guest details provided, skipping...");
    return true;
  }

  const accessToken = await getSFAccessToken();
  const guests = registerData.GuestDetails.split('|').map((g: string) => g.trim());

  // 1. Get the main attendee's registration CreatedDate as reference point
  const attendeeQuery = `
    SELECT Id, CreatedDate
    FROM Summit_Events_Registration__c
    WHERE Registrant_Email__c = '${registerData.Email.trim().toLowerCase()}'
      AND Registrant_First_Name__c = '${registerData.FirstName.trim()}'
    ORDER BY CreatedDate DESC
    LIMIT 1
  `;

  const attendeeReg = await runSOQL(attendeeQuery, accessToken);

  if (attendeeReg.length === 0) {
    console.error(`❌ Could not find main attendee registration to use as reference`);
    return false;
  }

  const registrationCreatedAt = new Date(attendeeReg[0].CreatedDate);
  console.log(`ℹ️ Main attendee registration CreatedDate: ${registrationCreatedAt.toISOString()}`);

  // 2. Check each guest
  for (const guest of guests) {
    const [firstName, lastName] = guest.split(',').map((f: string) => f.trim());

    const registrationQuery = `
      SELECT Id, Registrant_First_Name__c, Registrant_Last_Name__c, Contact__c, CreatedDate
      FROM Summit_Events_Registration__c
      WHERE Registrant_First_Name__c = '${firstName}'
        AND Registrant_Last_Name__c = '${lastName}'
      ORDER BY CreatedDate DESC
      LIMIT 1
    `;

    const registrations = await runSOQL(registrationQuery, accessToken);

    if (registrations.length === 0) {
      console.error(`❌ No registration record found for guest: ${firstName} ${lastName}`);
      return false;
    }

    const registration = registrations[0];
    const guestRecordCreatedAt = new Date(registration.CreatedDate);

    // 3. Verify guest record was created after main attendee registration
    if (guestRecordCreatedAt < registrationCreatedAt) {
      console.error(`❌ Guest record for ${firstName} ${lastName} was created BEFORE the registration`);
      console.error(`  Guest CreatedDate: ${guestRecordCreatedAt.toISOString()}`);
      console.error(`  Registration CreatedDate: ${registrationCreatedAt.toISOString()}`);
      return false;
    }

    console.log(`✅ Guest record created after registration: ${firstName} ${lastName} | CreatedDate: ${guestRecordCreatedAt.toISOString()}`);

    // 4. Verify Contact__c is null
    if (registration.Contact__c !== null && registration.Contact__c !== undefined) {
      console.error(`❌ Contact was created for guest ${firstName} ${lastName} — Contact__c: ${registration.Contact__c}`);
      return false;
    }

    console.log(`✅ No contact created for guest: ${firstName} ${lastName} | Contact__c is null`);
  }

  return true;
}

export async function cancelRegistration(page:Page,registerData:any)
{
        const summitSF = new summitEventSF(page,registerData);

        await summitSF.summitEventRegistration.click({ timeout: 5000 });
        await summitSF.getEVRLinkByName(registerData.FirstName,registerData.LastName).click();
        await summitSF.editRegistrationStatus.click();
        await summitSF.registrationStatusField.scrollIntoViewIfNeeded();
        await summitSF.registrationStatusField.click();
        await summitSF.cancelledStatusValue.click();
        await summitSF.saveEdit.click();  
        const isNotRegistered = await verifyRegistration(registerData);
        expect(isNotRegistered, 'Registration still exists in Salesforce — cancellation not reflected yet').toBe(false);

}

export async function verifyAllRequiredFieldErrors(page:Page) {
  
  const requiredLabels = page.locator("//label[abbr[@title='required']]");
  const count = await requiredLabels.count();

  for (let i = 0; i < count; i++) {
    // Get field name for logging
    const fieldName = await requiredLabels.nth(i).innerText();

    // Find the error message inside the ancestor lightning-primitive-input-simple
    const errorMsg = requiredLabels.nth(i).locator(
      "ancestor::lightning-primitive-input-simple//p[contains(@class,'form-error')]"
    );

    // Assert error is visible
    await expect(errorMsg, `Error missing for required field: ${fieldName}`)
      .toBeVisible();

    // Assert error text
    await expect(errorMsg, `Wrong error text for: ${fieldName}`)
      .toHaveText('Complete this field.');
  }
}
