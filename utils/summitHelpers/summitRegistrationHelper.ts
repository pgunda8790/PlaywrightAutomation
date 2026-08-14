import { expect, Page } from "@playwright/test";
import { getSFAccessToken } from "../sfJwtAuth";
import { runSOQL, updateRecord } from "../apiHelper";
import { readExcelData } from "../excelReader";
import { summitEventSF } from "../../pages/summitEvents/summitEventPage";
import { summitRegistrationPage } from "../../pages/summitEvents/summitRegistrationPage";

// Reads the "Summit Registration" tab, filtered on execute='yes' only — no Org
// dependency. The backend event-setup flow (summitEventSetupHelper.ts) now
// ensures the events these rows reference exist in whatever org TARGET_ENV
// points at, so registration rows aren't tied to one specific org either.
export function getSummitRegistrationRows() {
  const allRows = readExcelData('summitEvents_test_data.xlsx', 'Summit Registration', false);
  return allRows.filter((row: any) => row.execute === 'yes');
}

const POLL_INTERVAL_MS = 15_000;
const MAX_ATTEMPTS = 3;
const MONTH_ABBREVIATIONS = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
const MONTH_NAMES = ['JANUARY','FEBRUARY','MARCH','APRIL','MAY','JUNE','JULY','AUGUST','SEPTEMBER','OCTOBER','NOVEMBER','DECEMBER'];
const MAX_CALENDAR_CLICKS = 24;

// Pages the events calendar forward/back using the "Previous month"/"Next month"
// arrows until the displayed month/year heading matches the target event date.
async function navigateCalendarToMonth(page: Page, register: summitRegistrationPage, targetMonthIndex: number, targetYear: number) {
  for (let i = 0; i < MAX_CALENDAR_CLICKS; i++) {
    const headingText = (await register.monthYearHeading.innerText()).trim().toUpperCase();
    const [monthName, yearStr] = headingText.split(' ');
    const currentMonthIndex = MONTH_NAMES.indexOf(monthName);
    const currentYear = parseInt(yearStr, 10);

    if (currentMonthIndex === -1 || Number.isNaN(currentYear)) {
      throw new Error(`❌ Could not parse calendar heading: "${headingText}"`);
    }

    if (currentMonthIndex === targetMonthIndex && currentYear === targetYear) {
      console.log(`✅ Calendar navigated to ${MONTH_NAMES[targetMonthIndex]} ${targetYear}`);
      return;
    }

    const currentTotal = currentYear * 12 + currentMonthIndex;
    const targetTotal = targetYear * 12 + targetMonthIndex;

    if (currentTotal < targetTotal) {
      await register.nextMonthButton.click();
    } else {
      await register.previousMonthButton.click();
    }
    await page.waitForTimeout(1000);
  }

  throw new Error(`❌ Could not navigate calendar to ${MONTH_NAMES[targetMonthIndex]} ${targetYear} after ${MAX_CALENDAR_CLICKS} attempts`);
}

// Run BEFORE clicking "Register" on the event card
export async function verifyEventAvailabilityAndDate(page: Page, register: summitRegistrationPage, registerData: any) {
  if (!registerData?.EventName) {
    throw new Error('verifyEventAvailabilityAndDate called without registerData.EventName');
  }

  const accessToken = await getSFAccessToken();

  // 1. Event must exist in Salesforce
  const events = await runSOQL(`SELECT Id, Name FROM Summit_Events__c`, accessToken);
  const matchedEvent = events.find((r: any) =>
    r.Name.toLowerCase().includes(registerData.EventName.toLowerCase())
  );

  if (!matchedEvent) {
    throw new Error(`❌ Event "${registerData.EventName}" is not available — no matching event found in Salesforce`);
  }

  // 2. Event must have an active instance
  const instances = await runSOQL(
    `SELECT Id, Active_Status__c, Instance_Start_Date__c
     FROM Summit_Events_Instance__c
     WHERE Event__c = '${matchedEvent.Id}'
     ORDER BY Instance_Start_Date__c DESC
     LIMIT 1`,
    accessToken
  );

  if (instances.length === 0 || instances[0].Active_Status__c !== 'Active') {
    throw new Error(`❌ Event "${matchedEvent.Name}" is not available — no active instance found in Salesforce`);
  }

  const instance = instances[0];
  const todayStr = new Date().toISOString().slice(0, 10);

  // 3. Instance start date must not already be in the past
  if (instance.Instance_Start_Date__c < todayStr) {
    throw new Error(
      `❌ Event "${matchedEvent.Name}" start date (${instance.Instance_Start_Date__c}) is before the current date (${todayStr}) — event date needs adjustment in Salesforce`
    );
  }

  // 4. Page the calendar to the event's actual month/year — the events list only
  // shows whichever month is currently displayed, so a future-dated event won't
  // appear until we've paged forward (or back) to match its start date.
  const [targetYearStr, targetMonthStr] = instance.Instance_Start_Date__c.split('-');
  await navigateCalendarToMonth(page, register, parseInt(targetMonthStr, 10) - 1, parseInt(targetYearStr, 10));

  // 5. UI-displayed date must match the Salesforce instance start date
  const uiMonthText = (await register.eventMonth.innerText()).trim().toUpperCase();
  const uiDayText = (await register.eventDate.innerText()).trim();
  const uiYearText = (await register.eventYear.innerText()).trim();

  const monthIndex = MONTH_ABBREVIATIONS.indexOf(uiMonthText);
  if (monthIndex === -1) {
    throw new Error(`❌ Could not parse UI event month text: "${uiMonthText}"`);
  }

  const uiDateStr = `${uiYearText}-${String(monthIndex + 1).padStart(2, '0')}-${uiDayText.padStart(2, '0')}`;

  if (uiDateStr !== instance.Instance_Start_Date__c) {
    throw new Error(
      `❌ Event date mismatch — Salesforce shows "${instance.Instance_Start_Date__c}" but UI displays "${uiDateStr}" (${uiMonthText} ${uiDayText}, ${uiYearText})`
    );
  }

  console.log(`✅ Event "${matchedEvent.Name}" is available and UI date matches Salesforce: ${instance.Instance_Start_Date__c}`);
}

// Run BEFORE filling out the registration form — reusing a static test email across
// runs otherwise trips "It appears you've already registered for this event" once a
// prior run's registration is left in "Registered" status.
export async function cancelExistingRegistrationIfPresent(registerData: any) {
  const email = registerData.Email.trim().toLowerCase();
  const accessToken = await getSFAccessToken();

  const existing = await runSOQL(
    `SELECT Id, Event_Name__c
     FROM Summit_Events_Registration__c
     WHERE Registrant_Email__c = '${email}'
       AND Status__c = 'Registered'
     ORDER BY CreatedDate DESC
     LIMIT 1`,
    accessToken
  );

  if (existing.length === 0) {
    console.log(`ℹ️ No pre-existing "Registered" record for ${email} — nothing to clean up`);
    return;
  }

  const registration = existing[0];
  await updateRecord('Summit_Events_Registration__c', registration.Id, { Status__c: 'Cancelled' }, accessToken);
  console.log(`✅ Cancelled pre-existing registration ${registration.Id} for ${email} | Event: ${registration.Event_Name__c}`);
}

// Run right after clicking "Next" past the last registration step. If the "already
// registered" banner shows up (a prior run's record wasn't cleaned up in time), cancel
// it via the API, wait for Salesforce to catch up, and resubmit once before failing.
export async function handleAlreadyRegisteredError(page: Page, register: summitRegistrationPage, registerData: any) {
  const alreadyRegistered = await register.registrationExsistsError.isVisible().catch(() => false);

  if (!alreadyRegistered) {
    return;
  }

  console.log('Applicant already registered');

  await cancelExistingRegistrationIfPresent(registerData);
  console.log('Registration status is successfully updated');

  await page.waitForTimeout(5000);
  await register.nextButton.click();

  await expect(
    register.registrationExsistsError,
    'Registrant still shows as already registered after cleanup and retry'
  ).not.toBeVisible();
}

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
  WHERE Registrant_Email__c = '${email}' AND Status__c = 'Registered'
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

  const eventLocator = page.getByText(matchedEvent.Name, { exact: false }).first();

  // The events list sometimes only renders an event further down the page after
  // scrolling, so retry with a wait + scroll between attempts instead of failing
  // on the first miss.
  for (let attempt = 0; attempt < 5 && !(await eventLocator.isVisible()); attempt++) {
    await page.waitForTimeout(1500);
    await page.mouse.wheel(0, 1000);
    await page.waitForTimeout(1500);
  }

  await expect(eventLocator, `Event "${matchedEvent.Name}" never became visible after scrolling`).toBeVisible();
  await eventLocator.click();
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(2000);
  await expect(page.getByRole("heading", { name: matchedEvent.Name, exact: false })).toBeVisible();
}

// Opens the "preferred networking format" combobox and selects "Group Discussions".
// Retries the click if the option didn't render in time (the dropdown occasionally
// closes again before the option list finishes rendering).
export async function selectNetworkingFormat(page: Page, register: summitRegistrationPage) {
  await register.dropdownButton.click();
  await page.waitForTimeout(1000);

  for (let attempt = 0; attempt < 3 && !(await register.groupDiscussion.isVisible()); attempt++) {
    await register.dropdownButton.click();
    await page.waitForTimeout(1000);
  }

  await expect(register.groupDiscussion, 'Networking format dropdown never opened').toBeVisible();
  await register.groupDiscussion.click();
}

export async function addGuests(page: Page, registerData: any) {
  if (!registerData?.GuestCount && !registerData?.GuestDetails) {
    console.log("No guest data provided, skipping...");
    return;
  }

  // Select number of guests (skip if the caller already selected it — the combobox
  // item is gone from the DOM once the dropdown closes, so re-clicking it would hang)
  if (registerData?.GuestCount) {
    const guestCardAlreadyVisible = await page.locator("//h4[text()='Guest 1']").isVisible().catch(() => false);

    if (!guestCardAlreadyVisible) {
      await page.locator(`//lightning-base-combobox-item[@data-value='${registerData.GuestCount}']`).click();
      console.log(`Selected guest count: ${registerData.GuestCount}`);

      // Wait for guest cards to appear
      await page.waitForSelector("//h4[text()='Guest 1']");
    } else {
      console.log(`Guest count already selected, skipping re-selection`);
    }
  }

  if (!registerData?.GuestDetails) {
    console.log("No guest details provided, skipping...");
    return;
  }

  const guests = registerData.GuestDetails.split('|').map((g: string) => g.trim());

  for (let i = 0; i < guests.length; i++) {
    const [firstName, lastName, phone] = guests[i].split(',').map((f: string) => f.trim());
    const guestNumber = i + 1;
    const guestCard = page.locator(`//h4[text()='Guest ${guestNumber}']/ancestor::div[@class='se-guest-card']`);

    if (firstName) {
      await guestCard.locator(`//label[normalize-space(text())='First Name']/following-sibling::div//input`).fill(firstName);
      console.log(`Guest ${guestNumber} FirstName: ${firstName}`);
    }

    if (lastName) {
      await guestCard.locator(`//label[normalize-space(text())='Last Name']/following-sibling::div//input`).fill(lastName);
      console.log(`Guest ${guestNumber} LastName: ${lastName}`);
    }

    if (phone) {
      await guestCard.locator(`//label[normalize-space(text())='Guest Phone']/following-sibling::div//input`).fill(phone);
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

// Person Account matching, in priority order (per the EDF migration rules —
// Summit_Events_Registration__c.Contact__c still points at Contact, but under
// EDF every "real" person is a Person Account whose synthetic Contact sits
// behind it; matching now happens against the Account layer, not bare Contact
// fields):
//   Rule 1:   BUID (if collected) + First Name
//   Rule 2:   Exact Email + First Name + Last Name
//   Rule 2.5: Exact Phone (normalized) + First Name + Last Name
//   Rule 3:   Exact Email + Fuzzy (first-3-char prefix) First Name + Last Name
// Rules 1 and 2.5 are currently unreachable from Summit registration data —
// the form only ever collects FirstName/LastName/Email, no BUID or Phone for
// the main registrant — but are implemented per the specified rules for
// whenever that data becomes available.
export type PersonAccountMatchRule =
  | 'BUID+FirstName'
  | 'Email+FirstName+LastName'
  | 'Phone+FirstName+LastName'
  | 'Email+FuzzyFirstName+LastName';

export async function findMatchingPersonAccount(
  registerData: any
): Promise<{ accountId: string; rule: PersonAccountMatchRule } | null> {
  const email = registerData.Email?.trim().toLowerCase();
  const firstName = registerData.FirstName?.trim();
  const lastName = registerData.LastName?.trim();
  const buid = registerData.BUID?.trim();
  const phone = registerData.Phone?.trim();

  const accessToken = await getSFAccessToken();

  // Rule 1: BUID + First Name
  if (buid) {
    const rows = await runSOQL(
      `SELECT Id FROM Account WHERE IsPersonAccount = true AND zBU_BUID__pc = '${buid}' AND FirstName = '${firstName}' LIMIT 1`,
      accessToken
    );
    if (rows.length > 0) return { accountId: rows[0].Id, rule: 'BUID+FirstName' };
  }

  // Rule 2: Exact Email + First Name + Last Name
  const rule2 = await runSOQL(
    `SELECT Id FROM Account WHERE IsPersonAccount = true AND PersonEmail = '${email}' AND FirstName = '${firstName}' AND LastName = '${lastName}' LIMIT 1`,
    accessToken
  );
  if (rule2.length > 0) return { accountId: rule2[0].Id, rule: 'Email+FirstName+LastName' };

  // Rule 2.5: Exact Phone (normalized, digits only) + First Name + Last Name.
  // Phone can't be normalized inside SOQL, so pull name-matched candidates
  // and compare normalized digits in JS.
  if (phone) {
    const normalizedInputPhone = phone.replace(/\D/g, '');
    const candidates = await runSOQL(
      `SELECT Id, Phone, PersonMobilePhone, PersonHomePhone, PersonOtherPhone
       FROM Account
       WHERE IsPersonAccount = true AND FirstName = '${firstName}' AND LastName = '${lastName}'`,
      accessToken
    );
    const phoneMatch = candidates.find((c: any) =>
      [c.Phone, c.PersonMobilePhone, c.PersonHomePhone, c.PersonOtherPhone].some(
        (p: string | null) => p && p.replace(/\D/g, '') === normalizedInputPhone
      )
    );
    if (phoneMatch) return { accountId: phoneMatch.Id, rule: 'Phone+FirstName+LastName' };
  }

  // Rule 3: Exact Email + Fuzzy (first-3-char prefix, case-insensitive) First Name + Last Name.
  // SOQL LIKE with a trailing wildcard gives us the prefix match natively.
  const firstNamePrefix = firstName.slice(0, 3);
  const rule3 = await runSOQL(
    `SELECT Id FROM Account WHERE IsPersonAccount = true AND PersonEmail = '${email}' AND LastName = '${lastName}' AND FirstName LIKE '${firstNamePrefix}%' LIMIT 1`,
    accessToken
  );
  if (rule3.length > 0) return { accountId: rule3[0].Id, rule: 'Email+FuzzyFirstName+LastName' };

  return null;
}

// Run BEFORE registration
export async function checkPersonAccountExists(
  registerData: any
): Promise<{ exists: boolean; accountId: string | null; rule: PersonAccountMatchRule | null }> {
  const match = await findMatchingPersonAccount(registerData);

  console.log(match
    ? `ℹ️ Matching Person Account found before registration | Account Id: ${match.accountId} | Rule: ${match.rule}`
    : `ℹ️ No matching Person Account found before registration — new one should be created`
  );

  return { exists: !!match, accountId: match?.accountId ?? null, rule: match?.rule ?? null };
}

// Run AFTER registration. Summit_Events_Registration__c.Contact__c still
// points at Contact (schema unchanged by EDF) — but under Person Accounts
// every real person's Contact is the synthetic record sitting behind an
// Account, so we resolve Contact__c -> Contact.AccountId -> the Person
// Account and validate at that layer instead of on the Contact's own fields.
export async function verifyPersonAccountCreatedOrTagged(
  registerData: any,
  accountExistedBefore: boolean,
  existingAccountId: string | null = null
) {
  const email = registerData.Email.trim().toLowerCase();
  const firstName = registerData.FirstName.trim();

  const accessToken = await getSFAccessToken();

  // 1. Get the Registered record
  const registrationQuery = `
    SELECT Id, Contact__c, CreatedDate
    FROM Summit_Events_Registration__c
    WHERE Registrant_Email__c = '${email}'
      AND Status__c = 'Registered'
    ORDER BY CreatedDate DESC
  `;

  const registrations = await runSOQL(registrationQuery, accessToken);

  if (registrations.length === 0) {
    console.error(`❌ No Registered record found for ${firstName} (${email})`);
    return false;
  }

  if (registrations.length > 1) {
    console.error(`❌ Duplicate registrations found for ${email} — Total: ${registrations.length}`);
    registrations.forEach((r: any, i: number) => {
      console.error(`  Duplicate ${i + 1}: Id=${r.Id} | CreatedDate=${r.CreatedDate}`);
    });
    return false;
  }

  const registration = registrations[0];

  if (!registration.Contact__c) {
    console.error(`❌ Registration ${registration.Id} has no Contact__c linked`);
    return false;
  }

  // 2. Resolve Contact__c -> its parent Account (the Person Account)
  const contactRows = await runSOQL(
    `SELECT Id, AccountId, Account.Id, Account.IsPersonAccount, Account.zBU_Unverified_Contact__pc
     FROM Contact
     WHERE Id = '${registration.Contact__c}'`,
    accessToken
  );

  if (contactRows.length === 0) {
    console.error(`❌ Contact__c (${registration.Contact__c}) on registration ${registration.Id} does not resolve to a real Contact`);
    return false;
  }

  const account = contactRows[0].Account;

  if (!account || !account.IsPersonAccount) {
    console.error(`❌ Registration's Contact is not backed by a Person Account | Contact: ${registration.Contact__c} | AccountId: ${contactRows[0].AccountId ?? 'none'}`);
    return false;
  }

  // 3. Check for duplicate Person Accounts for this email
  const duplicateQuery = `
    SELECT Id, FirstName, PersonEmail, CreatedDate
    FROM Account
    WHERE IsPersonAccount = true AND PersonEmail = '${email}'
    ORDER BY CreatedDate ASC
  `;

  const allAccounts = await runSOQL(duplicateQuery, accessToken);

  if (allAccounts.length > 1) {
    console.error(`❌ Duplicate Person Accounts found — Total: ${allAccounts.length}`);
    allAccounts.forEach((a: any, i: number) => {
      console.error(`  Duplicate ${i + 1}: Id=${a.Id} | CreatedDate=${a.CreatedDate}`);
    });
    return false;
  }

  // 4a. Pre-existing match — confirm the SAME Person Account was reused, not duplicated
  if (accountExistedBefore) {
    if (!existingAccountId) {
      console.error(`❌ Person Account existed before registration but no pre-existing Account Id was captured to compare against`);
      return false;
    }
    if (account.Id !== existingAccountId) {
      console.error(`❌ Existing Person Account was not reused — expected linkage to pre-existing Account Id: ${existingAccountId}, but found: ${account.Id}`);
      return false;
    }
    console.log(`✅ Pre-existing Person Account correctly reused and tagged | Account Id: ${account.Id}`);
    return true;
  }

  // 4b. No match — confirm a NEW Person Account was created and marked Unverified
  if (account.zBU_Unverified_Contact__pc !== true) {
    console.error(`❌ New Person Account was not marked Unverified | Account Id: ${account.Id} | zBU_Unverified_Contact__pc: ${account.zBU_Unverified_Contact__pc}`);
    return false;
  }

  console.log(`✅ New Person Account created and marked Unverified | Account Id: ${account.Id}`);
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

// Run AFTER a paid registration is submitted
export async function verifySummitEventFeeAndPayment(registerData: any) {
  const email     = registerData.Email.trim().toLowerCase();
  const firstName = registerData.FirstName.trim();
  const lastName  = registerData.LastName.trim();

  const accessToken = await getSFAccessToken();

  const registrationQuery = `
    SELECT Id
    FROM Summit_Events_Registration__c
    WHERE Registrant_Email__c = '${email}'
      AND Registrant_First_Name__c = '${firstName}'
      AND Registrant_Last_Name__c = '${lastName}'
      AND Status__c = 'Registered'
    ORDER BY CreatedDate DESC
    LIMIT 1
  `;

  let registrations: any[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    registrations = await runSOQL(registrationQuery, accessToken);

    if (registrations.length > 0) break;

    if (attempt < MAX_ATTEMPTS) {
      await new Promise(res => setTimeout(res, POLL_INTERVAL_MS));
    }
  }

  if (registrations.length === 0) {
    console.error(`❌ No Registered record found for ${firstName} ${lastName} (${email})`);
    return false;
  }

  const registrationId = registrations[0].Id;

  // 1. Summit Events Fee — must be created once payment is submitted
  const feeQuery = `
    SELECT Id, Event_Fee_Type__c, Event_Fee__c
    FROM Summit_Events_Fee__c
    WHERE Event_Registration__c = '${registrationId}'
  `;
  const fees = await runSOQL(feeQuery, accessToken);

  if (fees.length === 0) {
    console.error(`❌ No Summit_Events_Fee__c record created for registration ${registrationId}`);
    return false;
  }
  console.log(`✅ ${fees.length} Summit_Events_Fee__c record(s) created for registration ${registrationId}`);

  // 2. Summit Events Payment — must be created, and only for a successful ("Received") payment
  const paymentQuery = `
    SELECT Id, Payment_Status__c, Payment_Amount__c
    FROM Summit_Events_Payment__c
    WHERE Event_Registration__c = '${registrationId}'
  `;
  const payments = await runSOQL(paymentQuery, accessToken);

  if (payments.length === 0) {
    console.error(`❌ No Summit_Events_Payment__c record created for registration ${registrationId}`);
    return false;
  }

  const payment = payments[0];

  const checks = {
    singlePayment: { pass: payments.length === 1,                       expected: 1,          received: payments.length },
    paymentStatus: { pass: payment.Payment_Status__c === 'Received',    expected: 'Received', received: payment.Payment_Status__c },
  };

  const failed = Object.entries(checks).filter(([_, v]) => !v.pass);

  if (failed.length > 0) {
    console.error("Summit_Events_Payment__c validation failed. Mismatched fields:");
    for (const [field, { expected, received }] of failed) {
      console.error(`  ${field}: expected "${expected}" | received "${received}"`);
    }
    return false;
  }

  console.log(`✅ Summit_Events_Payment__c created with Payment_Status__c = "Received" | Amount: $${payment.Payment_Amount__c}`);
  return true;
}

// Run AFTER a payment attempt that is expected to be declined/fail
export async function verifyNoPaymentCreatedOnFailedPayment(registerData: any) {
  const email     = registerData.Email.trim().toLowerCase();
  const firstName = registerData.FirstName.trim();
  const lastName  = registerData.LastName.trim();

  const accessToken = await getSFAccessToken();

  // A failed payment leaves the registration at "Started" — it never reaches "Registered"
  const registrationQuery = `
    SELECT Id, Status__c
    FROM Summit_Events_Registration__c
    WHERE Registrant_Email__c = '${email}'
      AND Registrant_First_Name__c = '${firstName}'
      AND Registrant_Last_Name__c = '${lastName}'
    ORDER BY CreatedDate DESC
    LIMIT 1
  `;

  let registrations: any[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    registrations = await runSOQL(registrationQuery, accessToken);

    if (registrations.length > 0) break;

    if (attempt < MAX_ATTEMPTS) {
      await new Promise(res => setTimeout(res, POLL_INTERVAL_MS));
    }
  }

  if (registrations.length === 0) {
    console.error(`❌ No registration record found for ${firstName} ${lastName} (${email}) after declined payment attempt`);
    return false;
  }

  const registration = registrations[0];

  if (registration.Status__c === 'Registered') {
    console.error(`❌ Registration was marked "Registered" despite a declined payment | Id: ${registration.Id}`);
    return false;
  }
  console.log(`✅ Registration correctly did not reach "Registered" | Status: ${registration.Status__c}`);

  const paymentQuery = `
    SELECT Id, Payment_Status__c
    FROM Summit_Events_Payment__c
    WHERE Event_Registration__c = '${registration.Id}'
  `;
  const payments = await runSOQL(paymentQuery, accessToken);

  if (payments.length > 0) {
    console.error(`❌ Summit_Events_Payment__c record(s) were created despite a declined payment: ${JSON.stringify(payments)}`);
    return false;
  }

  console.log(`✅ No Summit_Events_Payment__c record created for declined payment | Registration Id: ${registration.Id}`);
  return true;
}

export async function cancelRegistration(page:Page,registerData:any)
{
        const summitSF = new summitEventSF(page,registerData);

        await summitSF.summitEventRegistration.click({ timeout: 5000 });
        console.log(`Opened Summit Events Registrations related list for ${registerData.FirstName} ${registerData.LastName}`);

        const evrLink = await summitSF.getEVRLinkByName(registerData.FirstName,registerData.LastName);
        await evrLink.click();
        console.log(`Opened registration record for ${registerData.FirstName} ${registerData.LastName}`);

        await summitSF.editRegistrationStatus.click();
        await summitSF.registrationStatusField.scrollIntoViewIfNeeded();
        await summitSF.registrationStatusField.click();
        await summitSF.cancelledStatusValue.click();
        console.log(`Selected "Cancelled" status for ${registerData.FirstName} ${registerData.LastName}`);

        await summitSF.saveEdit.click();
        console.log(`Saved cancellation for ${registerData.FirstName} ${registerData.LastName}, verifying against Salesforce...`);

        const isNotRegistered = await verifyRegistration(registerData);
        if (isNotRegistered) {
          console.error(`❌ Cancellation not reflected — ${registerData.FirstName} ${registerData.LastName} is still "Registered" in Salesforce`);
        } else {
          console.log(`✅ Cancellation confirmed — no "Registered" record remains for ${registerData.FirstName} ${registerData.LastName}`);
        }
        expect(isNotRegistered, 'Registration still exists in Salesforce — cancellation not reflected yet').toBe(false);

}

export async function clickPayButtonWithRetry(page: Page, register: summitRegistrationPage, attempts = 3) {
  await expect(register.payButton, 'Pay button never became enabled').toBeEnabled({ timeout: 15000 });

  for (let attempt = 1; attempt <= attempts; attempt++) {
    await register.payButton.click();

    const settled = await Promise.race([
      register.eventConfirmationMessage.waitFor({ state: 'visible', timeout: 10000 }).then(() => true),
      register.paymentDeclinedError.waitFor({ state: 'visible', timeout: 10000 }).then(() => true),
      register.cardExpiredBannerError.waitFor({ state: 'visible', timeout: 10000 }).then(() => true),
    ]).catch(() => false);

    if (settled) {
      return;
    }

    console.log(`Pay button click did not register (attempt ${attempt}/${attempts}) — retrying`);
  }

  throw new Error(`Pay button click did not register after ${attempts} attempts`);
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
