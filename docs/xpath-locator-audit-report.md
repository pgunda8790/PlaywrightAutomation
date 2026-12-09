# XPath Locator Audit Report

Generated 2026-11-27T12:04:18.741Z

263 XPath-based locators found across 18 files. High: 126, Medium: 96, Low: 41.

This is a static, heuristic suggestion pass — nothing in the source tree was modified. Review each row (especially Medium/Low confidence) before applying it.

## pages/caseManagement/newCasePage.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 33 | appLauncher | `` //button[@title='App Launcher'] `` | `` page.getByTitle('App Launcher', { exact: true }) `` | High |  |
| 34 | appSearch | `` //input[contains(@placeholder,'Search apps and items')] `` | `` page.getByPlaceholder('Search apps and items') `` | High |  |
| 35 | serviceConsoleAppLink | `` //a[@data-label='Service Console'] `` | `` page.locator('a[data-label="Service Console"]') `` | Medium | attribute selector on @data-label; a getByRole(...) with an accessible name would be more resilient if this element exposes one |

## pages/loginPage.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 27 | buLoginName | `` //*[@placeholder='BU login name'] `` | `` page.getByPlaceholder('BU login name', { exact: true }) `` | High |  |
| 28 | buPassword | `` //*[@placeholder='password'] `` | `` page.getByPlaceholder('password', { exact: true }) `` | High |  |
| 29 | buLoginContinue | `` //*[normalize-space()='Continue'] `` | `` page.getByText('Continue', { exact: true }) `` | High |  |
| 30 | bypassCode | `` //input[@name='passcode-input'] `` | `` page.locator('input[name="passcode-input"]') `` | Medium | attribute selector on @name; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 31 | verifyCode | `` //button[normalize-space()='Verify'] `` | `` page.getByRole('button', { name: 'Verify', exact: true }) `` | High |  |
| 32 | trustBrowser | `` //button[contains(normalize-space(),'this is my device')] `` | `` page.getByRole('button', { name: 'this is my device' }) `` | Medium | substring match, verify no other element also matches |
| 33 | homePage | `` (//span[normalize-space()='Home'])[1] `` | `` page.getByText('Home', { exact: true }).first() `` | High |  |
| 34 | username | `` //input[@id='username'] `` | `` page.locator('input#username') `` | High |  |
| 35 | password | `` //input[@id='password'] `` | `` page.locator('input#password') `` | High |  |
| 36 | loginSandbox | `` //input[@id='Login'] `` | `` page.locator('input#Login') `` | High |  |
| 37 | enterByPassCode | `` //button[normalize-space()='Enter bypass code'] `` | `` page.getByRole('button', { name: 'Enter bypass code', exact: true }) `` | High |  |
| 38 | otherOptions | `` //button[normalize-space()='Other Options'] `` | `` page.getByRole('button', { name: 'Other Options', exact: true }) `` | High |  |

## pages/orientationEvents/attendeeLinkPage.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 29 | dateLocator | `` //*[@class='product-item__date']/div `` | `` page.locator(`xpath=//*[@class='product-item__date']/div`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 30 | eventLocator | `` //h1[contains(normalize-space(),'${registerData.eventName}')] `` | `` page.getByRole('heading', { name: `${registerData.eventName}` }) `` | Medium | substring match, verify no other element also matches |
| 31 | contactName | `` //*[conatins(normalize-space(),'${registerData.userName}')] `` | `` page.locator(`xpath=//*[conatins(normalize-space(),'${registerData.userName}')]`) `` | Low | ⚠ 'conatins(' is not a valid XPath function (typo for 'contains') — this locator likely never matches.; no heuristic rule matched this predicate — manual review needed |
| 32 | QRCode | `` //canvas[contains(@aria-label,'QR code')] `` | `` page.getByLabel('QR code') `` | High |  |
| 33 | addToCalender | `` //span[normalize-space()='Add To Calendar'] `` | `` page.getByText('Add To Calendar', { exact: true }) `` | High |  |
| 34 | agendaTab | `` //button[normalize-space()='My Agenda'] `` | `` page.getByRole('button', { name: 'My Agenda', exact: true }) `` | High |  |
| 35 | filterSession | `` //span[contains(normalize-space(),'Filter by')]/span `` | `` page.locator(`xpath=//span[contains(normalize-space(),'Filter by')]/span`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 36 | sessionContent | `` (//div[@class='content'])[1] `` | `` page.locator('div[class="content"]').first() `` | Medium | attribute selector on @class; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 37 | descriptionDropdown | `` //*[@aria-label='Expand session information'] `` | `` page.getByLabel('Expand session information', { exact: true }) `` | High |  |
| 38 | sessionRegistrationTab | `` //button[normalize-space()='Session Registration'] `` | `` page.getByRole('button', { name: 'Session Registration', exact: true }) `` | High |  |
| 39 | sessionRegistrationTabActive | `` //button[normalize-space()='Session Registration' and @aria-selected='true'] `` | `` page.locator(`xpath=//button[normalize-space()='Session Registration' and @aria-selected='true']`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 40 | sessionToAdd | `` //span[normalize-space()='${registerData.addedSession}']/ancestor::div[@class='product-item__eventDetails']//mat-checkbox[not(contains(@class,'checkbox-checked'))]//input[not(@aria-disabled='true')] `` | `` page.getByText(`${registerData.addedSession}`, { exact: true }).locator(`xpath=ancestor::div[@class='product-item__eventDetails']//mat-checkbox[not(contains(@class,'checkbox-checked'))]//input[not(@aria-disabled='true')]`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 41 | sessionAddedChecked | `` //span[normalize-space()='${registerData.addedSession}']/ancestor::div[@class='product-item__eventDetails']//mat-checkbox[contains(@class,'checkbox-checked')] `` | `` page.getByText(`${registerData.addedSession}`, { exact: true }).locator(`xpath=ancestor::div[@class='product-item__eventDetails']//mat-checkbox[contains(@class,'checkbox-checked')]`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 42 | uncheckedSession | `` //h2[normalize-space()='${registerData.uncheckedSession}']/ancestor::div[@class='product-item__eventDetails']//mat-checkbox[contains(@class,'checkbox-checked')] `` | `` page.getByRole('heading', { name: `${registerData.uncheckedSession}`, exact: true }).locator(`xpath=ancestor::div[@class='product-item__eventDetails']//mat-checkbox[contains(@class,'checkbox-checked')]`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 43 | submit | `` //span[contains(normalize-space(),'CONFIRM')] `` | `` page.getByText('CONFIRM') `` | Medium | substring match, verify no other element also matches |

## pages/orientationEvents/eventAdminPage.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 49 | EventsTab | `` //a[@title='Events']//span[normalize-space()='Events'] `` | `` page.getByTitle('Events', { exact: true }).getByText('Events', { exact: true }) `` | High |  |
| 50 | recentView | `` //button[contains(@title,'Select a List View: Events')] `` | `` page.getByTitle('Select a List View: Events') `` | High |  |
| 51 | all | `` //span[@title='All'] `` | `` page.getByTitle('All', { exact: true }) `` | High |  |
| 52 | ticketSelction | `` //*[contains(@aria-label,'${registerData.ticketName}')] `` | `` page.getByLabel(`${registerData.ticketName}`) `` | High |  |
| 53 | addAttendee | `` //span[normalize-space()='Add Attendee'] `` | `` page.getByText('Add Attendee', { exact: true }) `` | High |  |
| 54 | userSearch | `` //input[contains(@aria-label,'Search for records')] `` | `` page.getByLabel('Search for records') `` | High |  |
| 55 | userResult | `` //span[@data-name='${registerData.userName}']/following-sibling::span[normalize-space()='${registerData.studentEmail}'] `` | `` page.locator(`span[data-name="${registerData.userName}"]`).locator(`xpath=following-sibling::span[normalize-space()='${registerData.studentEmail}']`) `` | Medium | attribute selector on @data-name; a getByRole(...) with an accessible name would be more resilient if this element exposes one; 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 56 | email | `` //*[@name='conference360__Email2__c'] `` | `` page.locator('[name="conference360__Email2__c"]') `` | Medium | attribute selector on @name; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 57 | emailOptIn | `` //input[@name='conference360__Email_Opt_In__c'] `` | `` page.locator('input[name="conference360__Email_Opt_In__c"]') `` | Medium | attribute selector on @name; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 58 | nextButton | `` //button[@name='Next'] `` | `` page.locator('button[name="Next"]') `` | Medium | attribute selector on @name; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 59 | dietaryPreference | `` //button[contains(@aria-label,'Dining Preferences')] `` | `` page.getByLabel('Dining Preferences') `` | High |  |
| 60 | No | `` //span[@title='No'] `` | `` page.getByTitle('No', { exact: true }) `` | High |  |
| 61 | Yes | `` //span[@title='Yes'] `` | `` page.getByTitle('Yes', { exact: true }) `` | High |  |
| 62 | dairyFree | `` //input[contains(@aria-label,'I require dairy free meals')]/following-sibling::label/span[1] `` | `` page.getByLabel('I require dairy free meals').locator(`xpath=following-sibling::label/span[1]`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 63 | dairyPreference | `` //input[contains(@aria-label,'Please tell us more')] `` | `` page.getByLabel('Please tell us more') `` | High |  |
| 64 | emergencyContactName | `` //input[contains(@aria-label,'Name:')] `` | `` page.getByLabel('Name:') `` | High |  |
| 65 | emergencyContactPhone | `` //input[contains(@aria-label,'Phone Number')] `` | `` page.getByLabel('Phone Number') `` | High |  |
| 66 | optionalTour | `` //input[contains(@aria-label,'I am interested in an optional tour')]/following-sibling::label/span[1] `` | `` page.getByLabel('I am interested in an optional tour').locator(`xpath=following-sibling::label/span[1]`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 67 | readAndUnderstandInfo | `` //input[contains(@aria-label,'By entering your name')] `` | `` page.getByLabel('By entering your name') `` | High |  |
| 68 | summaryButton | `` //button[normalize-space()='Summary'] `` | `` page.getByRole('button', { name: 'Summary', exact: true }) `` | High |  |
| 69 | completeRegistration | `` //button[@title='Complete Registration'] `` | `` page.getByTitle('Complete Registration', { exact: true }) `` | High |  |
| 70 | registrationCompleted | `` //div[normalize-space()='Registration Completed']/div `` | `` page.locator(`xpath=//div[normalize-space()='Registration Completed']/div`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 71 | attendeeLink | `` //records-hoverable-link[contains(normalize-space(),'Attendees')] `` | `` page.getByText('Attendees') `` | Medium | substring match, verify no other element also matches |
| 72 | getRegisteredAttendeeByUsername | `` (//tr[@role='row'][.//td[normalize-space()='${registerData.userName}']][.//td[normalize-space()='Registered']]/th//span[starts-with(normalize-space(),'AT')])[last()] `` | `` page.getByRole('row').filter({ hasText: `${registerData.userName}` }).filter({ hasText: 'Registered' }).getByText(new RegExp('^' + "AT")).last() `` | Medium | tr[@role=row] + cell predicates converted to chained .filter({ hasText }) calls; verify row uniqueness; originally scoped under <th>; getByText here searches the whole row — re-scope with .locator("th") first if that matters |
| 73 | editRegistrationStatus | `` //button[@title='Edit Registration Status'] `` | `` page.getByTitle('Edit Registration Status', { exact: true }) `` | High |  |
| 74 | registrationStatusField | `` //button[@aria-label='Registration Status'] `` | `` page.getByLabel('Registration Status', { exact: true }) `` | High |  |
| 75 | cancelledStatusValue | `` //*[@data-value='Canceled'] `` | `` page.locator('[data-value="Canceled"]') `` | Medium | attribute selector on @data-value; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 76 | registrationCancellationReason | `` //button[@aria-label='Registration Cancellation Reason'] `` | `` page.getByLabel('Registration Cancellation Reason', { exact: true }) `` | High |  |
| 77 | adminCancellationReason | `` //lightning-base-combobox-item[@data-value='${registerData.adminCancellationReason}'] `` | `` page.locator(`lightning-base-combobox-item[data-value="${registerData.adminCancellationReason}"]`) `` | Medium | attribute selector on @data-value; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 78 | saveEdit | `` //button[@name='SaveEdit'] `` | `` page.locator('button[name="SaveEdit"]') `` | Medium | attribute selector on @name; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 79 | printableView | `` //div[@title='Printable View'] `` | `` page.getByTitle('Printable View', { exact: true }) `` | High |  |
| 80 | adminCancellationDescription | `` //label[normalize-space()='Cancellation Description']/following-sibling::div/textarea `` | `` page.getByText('Cancellation Description', { exact: true }).locator(`xpath=following-sibling::div/textarea`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 81 | registrationStatusFilter | `` //span[@title='Registration Status'] `` | `` page.getByTitle('Registration Status', { exact: true }) `` | High |  |
| 82 | appLauncher | `` //button[@title='App Launcher'] `` | `` page.getByTitle('App Launcher', { exact: true }) `` | High |  |
| 83 | appSearch | `` //input[contains(@placeholder,'Search apps and items')] `` | `` page.getByPlaceholder('Search apps and items') `` | High |  |
| 84 | eventsPlanner | `` //*[normalize-space(text())='(Planner)'] `` | `` page.getByText('(Planner)', { exact: true }) `` | High |  |

## pages/orientationEvents/eventGroupPage.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 28 | more | `` //span[normalize-space()='More'] `` | `` page.getByText('More', { exact: true }) `` | High |  |
| 29 | EventGroupsTab | `` (//*[@role='listitem']//span[normalize-space()='Event Groups'])[last()] `` | `` page.getByRole('listitem').getByText('Event Groups', { exact: true }).last() `` | High | no accessible name in original xpath, add { name: ... } if this role appears more than once |
| 30 | newElement | `` (//*[normalize-space()='New'])[1] `` | `` page.getByText('New', { exact: true }).first() `` | High |  |
| 31 | GroupName | `` //*[@field-label='Event Group Name']//input `` | `` page.locator('[field-label="Event Group Name"]').locator(`xpath=//input`) `` | Low | attribute selector on @field-label; a getByRole(...) with an accessible name would be more resilient if this element exposes one; no heuristic rule matched this predicate — manual review needed |
| 32 | LogoURL | `` //*[@field-label='Logo URL']//input `` | `` page.locator('[field-label="Logo URL"]').locator(`xpath=//input`) `` | Low | attribute selector on @field-label; a getByRole(...) with an accessible name would be more resilient if this element exposes one; no heuristic rule matched this predicate — manual review needed |
| 33 | UIExperience | `` //button[@aria-label='UI Experience'] `` | `` page.getByLabel('UI Experience', { exact: true }) `` | High |  |
| 34 | checkBox | `` //input[contains(@id,'checkbox')] `` | `` page.locator('input[id*="checkbox"]') `` | Medium | attribute selector on @id; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 35 | defaultTrue | `` //lightning-icon[@title='True'] `` | `` page.getByTitle('True', { exact: true }) `` | High |  |
| 36 | recentView | `` //span[contains(normalize-space(),'Select a List View: Event Groups')] `` | `` page.getByText('Select a List View: Event Groups') `` | Medium | substring match, verify no other element also matches |
| 37 | all | `` //span[@title='All'] `` | `` page.getByTitle('All', { exact: true }) `` | High |  |
| 38 | editDefault | `` //button[@title='Edit Default'] `` | `` page.getByTitle('Edit Default', { exact: true }) `` | High |  |
| 39 | defaultCheckbox | `` //input[@name='conference360__Default__c'] `` | `` page.locator('input[name="conference360__Default__c"]') `` | Medium | attribute selector on @name; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 40 | saveButton | `` //button[normalize-space()='Save'] `` | `` page.getByRole('button', { name: 'Save', exact: true }) `` | High |  |
| 41 | inputGroupName | `` //*[@field-label='Event Group Name']//input `` | `` page.locator('[field-label="Event Group Name"]').locator(`xpath=//input`) `` | Low | attribute selector on @field-label; a getByRole(...) with an accessible name would be more resilient if this element exposes one; no heuristic rule matched this predicate — manual review needed |
| 42 | activeGroup | `` //span[normalize-space()='True']/ancestor::td/preceding-sibling::th `` | `` page.getByText('True', { exact: true }).locator(`xpath=ancestor::td/preceding-sibling::th`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 43 | orientationRecord | `` //th[contains(., 'Orientation')]//a `` | `` page.getByText('Orientation').locator(`xpath=//a`) `` | Low | substring match, verify no other element also matches; no heuristic rule matched this predicate — manual review needed |

## pages/orientationEvents/eventRegistrationPage.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 66 | BuHomePageLogo | `` //a[@title='MyBU'] `` | `` page.getByTitle('MyBU', { exact: true }) `` | High |  |
| 67 | newStudentOrientation | `` //div[normalize-space()='New Student Orientation']/div `` | `` page.locator(`xpath=//div[normalize-space()='New Student Orientation']/div`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 68 | Orientation | `` (//div[contains(normalize-space(),"${registerData.orientationFor}")])[last()] `` | `` page.getByText(`${registerData.orientationFor}`).last() `` | Medium | substring match, verify no other element also matches |
| 69 | fallOrientation | `` (//div[contains(normalize-space(),'Fall')])[last()] `` | `` page.getByText('Fall').last() `` | Medium | substring match, verify no other element also matches |
| 70 | registerEvent | `` //button[normalize-space()='Register' or normalize-space()='register'] `` | `` frame.locator(`xpath=//button[normalize-space()='Register' or normalize-space()='register']`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 71 | addMyself | `` //span[normalize-space()='ADD MYSELF'] `` | `` frame.getByText('ADD MYSELF', { exact: true }) `` | High |  |
| 72 | redeemed | `` //span[normalize-space()='Redeemed'] `` | `` frame.getByText('Redeemed', { exact: true }) `` | High |  |
| 73 | userDataAutoFetch | `` //span[normalize-space()='lock'] `` | `` frame.getByText('lock', { exact: true }) `` | High |  |
| 74 | dieteryPreference | `` (//div[contains(normalize-space(),'Food Allergies')])[last()]/parent::*/parent::*/following-sibling::* `` | `` frame.locator(`xpath=//(`).locator(`xpath=//div[contains(normalize-space(),'Food Allergies')])[last()]`).locator(`xpath=parent::*/parent::*/following-sibling::*`) `` | Low | no heuristic rule matched this predicate — manual review needed; no heuristic rule matched this predicate — manual review needed; 'parent' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 75 | yes | `` //span[normalize-space()='Yes'] `` | `` frame.getByText('Yes', { exact: true }) `` | High |  |
| 76 | diaryFreeMealCheck | `` (//div[contains(normalize-space(),'dairy free meals')])[last()] `` | `` frame.getByText('dairy free meals').last() `` | Medium | substring match, verify no other element also matches |
| 77 | MealSpecification | `` //div[contains(normalize-space(text()),'Please tell us more')]/ancestor::label//input `` | `` frame.getByText('Please tell us more').locator(`xpath=ancestor::label//input`) `` | Medium | substring match, verify no other element also matches; 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 78 | emergencyName | `` //div[normalize-space()='Name:']/ancestor::label/mat-form-field `` | `` frame.getByText('Name:', { exact: true }).locator(`xpath=ancestor::label/mat-form-field`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 79 | emergencyPhone | `` //div[normalize-space()='Phone Number']/ancestor::label/mat-form-field `` | `` frame.getByText('Phone Number', { exact: true }).locator(`xpath=ancestor::label/mat-form-field`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 80 | optionalTour | `` (//div[contains(normalize-space(),'optional tour')])[last()] `` | `` frame.getByText('optional tour').last() `` | Medium | substring match, verify no other element also matches |
| 81 | readAndUnderstandInfo | `` //div[contains(normalize-space(),'read and understand')]/ancestor::label/child::mat-form-field `` | `` frame.getByText('read and understand').locator(`xpath=ancestor::label/child::mat-form-field`) `` | Medium | substring match, verify no other element also matches; 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 82 | sessionsScreen | `` //strong[normalize-space()='Summary'] `` | `` frame.getByText('Summary', { exact: true }) `` | High |  |
| 83 | allsessions | `` //*[contains(@class,'session-name')] `` | `` frame.locator('[class*="session-name"]') `` | Medium | attribute selector on @class; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 84 | reviewSession | `` (//span[normalize-space()='Review Sessions'])[last()] `` | `` frame.getByText('Review Sessions', { exact: true }).last() `` | High |  |
| 85 | spotsRemaining | `` //span[contains(normalize-space(),'SPOTS REMAINING')] `` | `` frame.getByText('SPOTS REMAINING') `` | Medium | substring match, verify no other element also matches |
| 86 | congratulationsLogo | `` //img[@alt='Success'] `` | `` frame.getByAltText('Success', { exact: true }) `` | High |  |
| 87 | cancelRegistration | `` //button[normalize-space()='Cancel Registration'] `` | `` page.getByRole('button', { name: 'Cancel Registration', exact: true }) `` | High |  |
| 88 | yesCancel | `` //button[normalize-space()='Yes'] `` | `` page.getByRole('button', { name: 'Yes', exact: true }) `` | High |  |
| 89 | confirmCancel | `` (//div[contains(normalize-space(),'Your registration has been canceled')])[last()] `` | `` page.getByText('Your registration has been canceled').last() `` | Medium | substring match, verify no other element also matches |
| 90 | finish | `` //button[normalize-space()='Finish'] `` | `` page.getByRole('button', { name: 'Finish', exact: true }) `` | High |  |
| 91 | eventName | `` //button[@title='back']/following-sibling::h1 `` | `` frame.getByTitle('back', { exact: true }).locator(`xpath=following-sibling::h1`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 92 | email | `` //input[@name='email'] `` | `` frame.locator('input[name="email"]') `` | Medium | attribute selector on @name; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 93 | requiredFieldError | `` (//mat-error[normalize-space()='This is required'])[1] `` | `` frame.getByText('This is required', { exact: true }).first() `` | High |  |
| 94 | userNameInSummary | `` //div[contains(@class,'ticket-summary')]/strong `` | `` frame.locator(`xpath=//div[contains(@class,'ticket-summary')]/strong`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 95 | nameOnCancellation | `` //div[@class='nameText']/p `` | `` page.locator(`xpath=//div[@class='nameText']/p`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 96 | cancellationPageFields | `` //div[@class='title'] `` | `` page.locator('div[class="title"]') `` | Medium | attribute selector on @class; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 97 | updateInfo | `` //button[normalize-space()='Update my Info'] `` | `` page.getByRole('button', { name: 'Update my Info', exact: true }) `` | High |  |
| 98 | nextSteps | `` //strong[normalize-space()='Next Steps'] `` | `` page.getByText('Next Steps', { exact: true }) `` | High |  |
| 99 | helpFulResources | `` //strong[normalize-space()='Helpful Resources'] `` | `` page.getByText('Helpful Resources', { exact: true }) `` | High |  |
| 100 | contactUs | `` //strong[normalize-space()='Contact Us'] `` | `` page.getByText('Contact Us', { exact: true }) `` | High |  |
| 101 | emailVisibility | `` //span[normalize-space()='Email:'] `` | `` page.getByText('Email:', { exact: true }) `` | High |  |
| 102 | attendeeLink | `` //img[contains(@alt,'Click here to review') or contains(@alt,'View your personalized on-campus schedule')] `` | `` page.locator(`xpath=//img[contains(@alt,'Click here to review') or contains(@alt,'View your personalized on-campus schedule')]`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 103 | orientationEmergencyContactInformation | `` //span[@title='Orientation Emergency Contact Information'] `` | `` page.getByTitle('Orientation Emergency Contact Information', { exact: true }) `` | High |  |
| 104 | emergencyNameUpdated | `` //input[@name='zBU_Orientation_Emergency_Contact_Name__c'] `` | `` page.locator('input[name="zBU_Orientation_Emergency_Contact_Name__c"]') `` | Medium | attribute selector on @name; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 105 | emergencyPhoneUpdated | `` //input[@name='zBU_Orientation_Emergency_Contact_Phone__c'] `` | `` page.locator('input[name="zBU_Orientation_Emergency_Contact_Phone__c"]') `` | Medium | attribute selector on @name; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 106 | saveButton | `` //button[@title='Save'] `` | `` page.getByTitle('Save', { exact: true }) `` | High |  |
| 107 | clear | `` //button[@title='Clear'] `` | `` page.getByTitle('Clear', { exact: true }) `` | High |  |
| 108 | continue | `` //button[@title='Continue'] `` | `` page.getByTitle('Continue', { exact: true }) `` | High |  |
| 109 | pleaseConfirm | `` //div[normalize-space()='Please Confirm'] `` | `` page.getByText('Please Confirm', { exact: true }) `` | High |  |
| 110 | cancelUpdateInfo | `` //button[normalize-space()='Cancel'] `` | `` page.getByRole('button', { name: 'Cancel', exact: true }) `` | High |  |
| 111 | ok | `` //button[normalize-space()='OK'] `` | `` page.getByRole('button', { name: 'OK', exact: true }) `` | High |  |
| 112 | finishUpdateScreen | `` //button[@title='Finish'] `` | `` page.getByTitle('Finish', { exact: true }) `` | High |  |
| 113 | cancellationReason | `` //textarea[@name='cancelationReason'] `` | `` page.locator('textarea[name="cancelationReason"]') `` | Medium | attribute selector on @name; a getByRole(...) with an accessible name would be more resilient if this element exposes one |

## pages/summitEvents/summitEventPage.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 36 | newElement | `` (//a[@role='button']//div[normalize-space()='New'])[1] `` | `` page.getByRole('button').getByText('New', { exact: true }).first() `` | High | no accessible name in original xpath, add { name: ... } if this role appears more than once |
| 37 | appLauncher | `` //span[normalize-space(text())='App Launcher'] `` | `` page.getByText('App Launcher', { exact: true }) `` | High |  |
| 38 | appSearch | `` //input[contains(@placeholder,'Search apps and items')] `` | `` page.getByPlaceholder('Search apps and items') `` | High |  |
| 39 | summitEvents | `` //a[@data-label='Summit Events'] `` | `` page.locator('a[data-label="Summit Events"]') `` | Medium | attribute selector on @data-label; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 40 | summitEventsTab | `` //a[@title='Summit Events']/parent::one-app-nav-bar-item-root `` | `` page.getByTitle('Summit Events', { exact: true }).locator(`xpath=parent::one-app-nav-bar-item-root`) `` | Medium | 'parent' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 41 | recentView | `` //button[@title='Select a List View: Summit Events'] `` | `` page.getByTitle('Select a List View: Summit Events', { exact: true }) `` | High |  |
| 42 | all | `` //span[@title='All'] `` | `` page.getByTitle('All', { exact: true }) `` | High |  |
| 43 | printableView | `` //div[@title='Printable View'] `` | `` page.getByTitle('Printable View', { exact: true }) `` | High |  |
| 53 | summitEventRegistration | `` //slot[contains(text(),'Summit Events Registrations')]/ancestor::a `` | `` page.getByText('Summit Events Registrations').locator(`xpath=ancestor::a`) `` | Medium | substring match, verify no other element also matches; 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 72 | editRegistrationStatus | `` //button[@title='Edit Status'] `` | `` page.getByTitle('Edit Status', { exact: true }) `` | High |  |
| 73 | registrationStatusField | `` //button[@aria-label='Status'] `` | `` page.getByLabel('Status', { exact: true }) `` | High |  |
| 74 | cancelledStatusValue | `` //lightning-base-combobox-item[@data-value='Cancelled'] `` | `` page.locator('lightning-base-combobox-item[data-value="Cancelled"]') `` | Medium | attribute selector on @data-value; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 75 | saveEdit | `` //button[@name='SaveEdit'] `` | `` page.locator('button[name="SaveEdit"]') `` | Medium | attribute selector on @name; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 76 | cancelRegistrationLink | `` //records-record-layout-item[@field-label='Experience Cancel Link']//a `` | `` page.locator('records-record-layout-item[field-label="Experience Cancel Link"]').locator(`xpath=//a`) `` | Low | attribute selector on @field-label; a getByRole(...) with an accessible name would be more resilient if this element exposes one; no heuristic rule matched this predicate — manual review needed |
| 77 | cancelRegistrationButton | `` //button[normalize-space()='Cancel My Registration'] `` | `` page.getByRole('button', { name: 'Cancel My Registration', exact: true }) `` | High |  |
| 78 | cancelConfirmationtext | `` //h1[normalize-space()='Registration Cancelled'] `` | `` page.getByRole('heading', { name: 'Registration Cancelled', exact: true }) `` | High |  |
| 85 | personAccountField | `` //records-record-layout-item[@field-label='Person Account'] `` | `` page.locator('records-record-layout-item[field-label="Person Account"]') `` | Medium | attribute selector on @field-label; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 90 | eventLinkOnRegistration | `` //records-record-layout-item[@field-label='Event']//a `` | `` page.locator('records-record-layout-item[field-label="Event"]').locator(`xpath=//a`) `` | Low | attribute selector on @field-label; a getByRole(...) with an accessible name would be more resilient if this element exposes one; no heuristic rule matched this predicate — manual review needed |
| 135 | evrLink | `` //tr[@role='row'][.//td[normalize-space()='${fn}']][.//td[normalize-space()='${ln}']][.//td[normalize-space()='Registered']]//a[starts-with(normalize-space(),'EVR')] `` | `` this.page.getByRole('row').filter({ hasText: `${fn}` }).filter({ hasText: `${ln}` }).filter({ hasText: 'Registered' }).getByRole('link', { name: new RegExp('^' + "EVR") }) `` | Medium | tr[@role=row] + cell predicates converted to chained .filter({ hasText }) calls; verify row uniqueness |

## pages/summitEvents/summitRegistrationPage.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 173 | loginLink | `` //span[contains(normalize-space(),'Login')] `` | `` page.getByText('Login') `` | Medium | substring match, verify no other element also matches |
| 180 | eventCard | `` //h3[normalize-space()='${registerData.EventName}']/ancestor::div[@class='summit-events-event-card'] `` | `` page.getByRole('heading', { name: `${registerData.EventName}`, exact: true }).locator(`xpath=ancestor::div[@class='summit-events-event-card']`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 185 | registerButton | `` //a[contains(text(),'Register')] `` | `` this.eventCard.getByRole('link', { name: 'Register' }) `` | Medium | substring match, verify no other element also matches |
| 190 | moreInfoLink | `` //a[@class='summit-events-register-btn'] `` | `` this.eventCard.locator('a[class="summit-events-register-btn"]') `` | Medium | attribute selector on @class; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 191 | detailPageRegisterButton | `` //a[normalize-space()='Register'] `` | `` page.getByRole('link', { name: 'Register', exact: true }) `` | High |  |
| 201 | detailLocationType | `` //dt[.//span[@class='slds-assistive-text' and normalize-space()='Location type']]/following-sibling::dd[1] `` | `` page.locator(`xpath=//dt[.`).locator(`xpath=//span[@class='slds-assistive-text' and normalize-space()='Location type']]`).locator(`xpath=following-sibling::dd[1]`) `` | Low | no heuristic rule matched this predicate — manual review needed; no heuristic rule matched this predicate — manual review needed; 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 206 | detailLocationRow | `` //dt[.//span[@class='slds-assistive-text' and normalize-space()='Location']]/following-sibling::dd[1] `` | `` page.locator(`xpath=//dt[.`).locator(`xpath=//span[@class='slds-assistive-text' and normalize-space()='Location']]`).locator(`xpath=following-sibling::dd[1]`) `` | Low | no heuristic rule matched this predicate — manual review needed; no heuristic rule matched this predicate — manual review needed; 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 210 | eventMonth | `` //span[@class='summit-events-date-month'] `` | `` this.eventCard.locator('span[class="summit-events-date-month"]') `` | Medium | attribute selector on @class; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 211 | eventDate | `` //span[@class='summit-events-date-day'] `` | `` this.eventCard.locator('span[class="summit-events-date-day"]') `` | Medium | attribute selector on @class; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 212 | eventYear | `` //span[@class='summit-events-date-year'] `` | `` this.eventCard.locator('span[class="summit-events-date-year"]') `` | Medium | attribute selector on @class; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 213 | description | `` //p[@class='summit-events-event-description'] `` | `` this.eventCard.locator('p[class="summit-events-event-description"]') `` | Medium | attribute selector on @class; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 223 | firstName | `` //label[text()='First Name']/following-sibling::div//input `` | `` page.getByText('First Name', { exact: true }).locator(`xpath=following-sibling::div//input`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 224 | lastName | `` //label[text()='Last Name']/following-sibling::div//input `` | `` page.getByText('Last Name', { exact: true }).locator(`xpath=following-sibling::div//input`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 225 | email | `` //label[text()='Email']/following-sibling::div//input `` | `` page.getByText('Email', { exact: true }).locator(`xpath=following-sibling::div//input`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 237 | yourInformationStepActive | `` //span[@class='se-step-label' and text()='Your Information']/ancestor::li[contains(@class,'se-step_active')] `` | `` page.locator(`xpath=//span[@class='se-step-label' and text()='Your Information']`).locator(`xpath=ancestor::li[contains(@class,'se-step_active')]`) `` | Low | no heuristic rule matched this predicate — manual review needed; 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 243 | ticketsStepActive | `` //span[@class='se-step-label' and text()='Tickets']/ancestor::li[contains(@class,'se-step_active')] `` | `` page.locator(`xpath=//span[@class='se-step-label' and text()='Tickets']`).locator(`xpath=ancestor::li[contains(@class,'se-step_active')]`) `` | Low | no heuristic rule matched this predicate — manual review needed; 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 246 | completeRegistrationButton | `` //button[normalize-space()='Complete registration'] `` | `` page.getByRole('button', { name: 'Complete registration', exact: true }) `` | High |  |
| 247 | dropdownButton | `` //label[text()='What is your preferred networking format?']/parent::span//following-sibling::div//button `` | `` page.getByText('What is your preferred networking format?', { exact: true }).locator(`xpath=parent::span//following-sibling::div//button`) `` | Medium | 'parent' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 248 | groupDiscussion | `` //span[normalize-space(text())='Group Discussions'] `` | `` page.getByText('Group Discussions', { exact: true }) `` | High |  |
| 249 | nextButton | `` //button[text()='Next'] `` | `` page.getByRole('button', { name: 'Next', exact: true }) `` | High |  |
| 250 | backButton | `` //Button[normalize-space()='Back'] `` | `` page.getByRole('button', { name: 'Back', exact: true }) `` | Medium | ⚠ tag name 'Button' is capitalized; HTML tag names are lowercase — verify this locator actually matches. |
| 257 | backToEditButton | `` //button[normalize-space()='← Back to edit'] `` | `` page.getByRole('button', { name: '← Back to edit', exact: true }) `` | High |  |
| 258 | eventConfirmationMessage | `` //h1[text()='BU Event Confirmation'] `` | `` page.getByRole('heading', { name: 'BU Event Confirmation', exact: true }) `` | High |  |
| 259 | firstNameError | `` //div[span[text()='First Name'] and normalize-space(text())='Complete this field.'] `` | `` page.locator(`xpath=//div[span[text()='First Name'] and normalize-space(text())='Complete this field.']`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 260 | lastNameError | `` //div[span[text()='Last Name'] and normalize-space(text())='Complete this field.'] `` | `` page.locator(`xpath=//div[span[text()='Last Name'] and normalize-space(text())='Complete this field.']`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 261 | emailError | `` //div[span[text()='Email'] and normalize-space(text())='Complete this field.'] `` | `` page.locator(`xpath=//div[span[text()='Email'] and normalize-space(text())='Complete this field.']`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 262 | registrationExsistsError | `` //p[contains(normalize-space(),"It appears you've already registered for this event")] `` | `` page.locator(`xpath=//p[contains(normalize-space(),"It appears you've already registered for this event")]`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 263 | cardExpiredBannerError | `` //*[@role='alert']//p[contains(normalize-space(),'expiration') and contains(normalize-space(),'past')] `` | `` page.getByRole('alert').locator(`xpath=//p[contains(normalize-space(),'expiration') and contains(normalize-space(),'past')]`) `` | Low | no accessible name in original xpath, add { name: ... } if this role appears more than once; no heuristic rule matched this predicate — manual review needed |
| 264 | previousMonthButton | `` //button[@aria-label='Previous month'] `` | `` page.getByLabel('Previous month', { exact: true }) `` | High |  |
| 265 | nextMonthButton | `` //button[@aria-label='Next month'] `` | `` page.getByLabel('Next month', { exact: true }) `` | High |  |
| 266 | monthYearHeading | `` //h2[@class='se-month-title'] `` | `` page.locator('h2[class="se-month-title"]') `` | Medium | attribute selector on @class; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 267 | activeStepLabel | `` //li[contains(@class,'se-step_active')]//span[@class='se-step-label'] `` | `` page.locator('li[class*="se-step_active"]').locator('span[class="se-step-label"]') `` | Medium | attribute selector on @class; a getByRole(...) with an accessible name would be more resilient if this element exposes one; attribute selector on @class; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 268 | stepLabels | `` //span[@class='se-step-label'] `` | `` page.locator('span[class="se-step-label"]') `` | Medium | attribute selector on @class; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 271 | alumniFilterPill | `` //span[normalize-space()='Alumni'] `` | `` page.getByText('Alumni', { exact: true }) `` | High |  |
| 272 | applyFilterButton | `` //button[normalize-space()='Apply'] `` | `` page.getByRole('button', { name: 'Apply', exact: true }) `` | High |  |
| 273 | clearFilterButton | `` //button[normalize-space()='Clear'] `` | `` page.getByRole('button', { name: 'Clear', exact: true }) `` | High |  |
| 274 | keywordFilterInput | `` //input[@aria-label='Filter by keyword'] `` | `` page.getByLabel('Filter by keyword', { exact: true }) `` | High |  |
| 293 | categoryFilterButton | `` //span[normalize-space()='Category'] `` | `` page.getByText('Category', { exact: true }) `` | High |  |
| 298 | categoryFilterButtonElement | `` //button[@title='Category'] `` | `` page.getByTitle('Category', { exact: true }) `` | High |  |
| 304 | regionFilterButtonElement | `` //button[@title='Region'] `` | `` page.getByTitle('Region', { exact: true }) `` | High |  |
| 305 | schoolCollegeFilterButtonElement | `` //button[@title='School / College / Unit'] `` | `` page.getByTitle('School / College / Unit', { exact: true }) `` | High |  |
| 314 | appointmentStep | `` //span[text()='Appointments' or text()='Sessions']/ancestor::li[@class='se-step se-step_active'] `` | `` page.locator(`xpath=//span[text()='Appointments' or text()='Sessions']`).locator(`xpath=ancestor::li[@class='se-step se-step_active']`) `` | Low | no heuristic rule matched this predicate — manual review needed; 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 315 | appointmentStepNonActive | `` //span[@class='se-step-label' and (text()='Appointments' or text()='Sessions')] `` | `` page.locator(`xpath=//span[@class='se-step-label' and (text()='Appointments' or text()='Sessions')]`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 318 | guestStep | `` //span[text()='Guests']/ancestor::li[@class='se-step se-step_active'] `` | `` page.getByText('Guests', { exact: true }).locator(`xpath=ancestor::li[@class='se-step se-step_active']`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 319 | noOfGuests | `` //button[@aria-label='Number of Guests'] `` | `` page.getByLabel('Number of Guests', { exact: true }) `` | High |  |
| 320 | totalGuests | `` //*[normalize-space(text())='Number of Guests']/ancestor::lightning-combobox//lightning-base-combobox-item[@data-value='${registerData.GuestCount}'] `` | `` page.getByText('Number of Guests', { exact: true }).locator(`xpath=ancestor::lightning-combobox//lightning-base-combobox-item[@data-value='${registerData.GuestCount}']`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 324 | addGuestButton | `` //button[contains(text(),'Add Guest')] `` | `` page.getByRole('button', { name: 'Add Guest' }) `` | Medium | substring match, verify no other element also matches |
| 325 | fieldValidationError | `` (//div[normalize-space(text())='Complete this field.'])[1] `` | `` page.getByText('Complete this field.', { exact: true }).first() `` | High |  |
| 329 | eventCost | `` //span[normalize-space()='Event Cost'] `` | `` page.getByText('Event Cost', { exact: true }) `` | High |  |
| 330 | additionalFee | `` //span[normalize-space()='Additional Fee'] `` | `` page.getByText('Additional Fee', { exact: true }) `` | High |  |
| 331 | eventCostValue | `` //span[normalize-space()='Event Cost']/following-sibling::span[@class='se-fee-amount'] `` | `` page.getByText('Event Cost', { exact: true }).locator(`xpath=following-sibling::span[@class='se-fee-amount']`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 332 | additionalFeeCost | `` //span[normalize-space()='Additional Fee']/following-sibling::span[@class='se-fee-amount'] `` | `` page.getByText('Additional Fee', { exact: true }).locator(`xpath=following-sibling::span[@class='se-fee-amount']`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 341 | donationCommunity | `` //button[normalize-space()='No thank you'] `` | `` page.getByRole('button', { name: 'No thank you', exact: true }) `` | High |  |
| 358 | donationAmount | `` //button[contains(@class,'se-btn se-donation-amt')and text()='$${registerData.donationFeeToAdd}'] `` | `` page.locator(`xpath=//button[contains(@class,'se-btn se-donation-amt')and text()='$${registerData.donationFeeToAdd}']`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 359 | otherDonation | `` //button[normalize-space(text())='Other'] `` | `` page.getByRole('button', { name: 'Other', exact: true }) `` | High |  |
| 360 | customDonationInput | `` //label[normalize-space()='Donation Amount']/following-sibling::div/input `` | `` page.getByText('Donation Amount', { exact: true }).locator(`xpath=following-sibling::div/input`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 365 | donationStepActive | `` //span[@class='se-step-label' and text()='Donation']/ancestor::li[contains(@class,'se-step_active')] `` | `` page.locator(`xpath=//span[@class='se-step-label' and text()='Donation']`).locator(`xpath=ancestor::li[contains(@class,'se-step_active')]`) `` | Low | no heuristic rule matched this predicate — manual review needed; 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 375 | paymentStep | `` //span[text()='Payment' or text()='Billing']/ancestor::li[contains(@class,'se-step_active')] `` | `` page.locator(`xpath=//span[text()='Payment' or text()='Billing']`).locator(`xpath=ancestor::li[contains(@class,'se-step_active')]`) `` | Low | no heuristic rule matched this predicate — manual review needed; 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 376 | paymentDue | `` //h2[normalize-space()='Payment Due'] `` | `` page.getByRole('heading', { name: 'Payment Due', exact: true }) `` | High |  |
| 391 | paymentEventFee | `` //span[starts-with(normalize-space(text()),'Event Fee')]/following-sibling::span `` | `` page.locator(`xpath=//span[starts-with(normalize-space(text()),'Event Fee')]`).locator(`xpath=following-sibling::span`) `` | Low | no heuristic rule matched this predicate — manual review needed; 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 392 | paymentAdditionalEventFee | `` //span[starts-with(normalize-space(text()),'Additional Event Fee')]/following-sibling::span `` | `` page.locator(`xpath=//span[starts-with(normalize-space(text()),'Additional Event Fee')]`).locator(`xpath=following-sibling::span`) `` | Low | no heuristic rule matched this predicate — manual review needed; 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 393 | paymentoptionalDonation | `` //span[text()='Optional Donation']/following-sibling::span `` | `` page.getByText('Optional Donation', { exact: true }).locator(`xpath=following-sibling::span`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 394 | paymenttotal | `` //span[contains(text(),'Total')]/following-sibling::span `` | `` page.getByText('Total').locator(`xpath=following-sibling::span`) `` | Medium | substring match, verify no other element also matches; 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 395 | cardNumber | `` //input[@id='payment-numberInput'] `` | `` frame.locator('input#payment-numberInput') `` | High |  |
| 396 | expiryDate | `` //input[@id='payment-expiryInput'] `` | `` frame.locator('input#payment-expiryInput') `` | High |  |
| 397 | cvc | `` //input[@id='payment-cvcInput'] `` | `` frame.locator('input#payment-cvcInput') `` | High |  |
| 398 | billingCountry | `` //select[@id='payment-countryInput'] `` | `` frame.locator('select#payment-countryInput') `` | High |  |
| 399 | postalCode | `` //input[@id='payment-postalCodeInput'] `` | `` frame.locator('input#payment-postalCodeInput') `` | High |  |
| 406 | payButton | `` //button[starts-with(normalize-space(),'Pay ')] `` | `` page.getByText(new RegExp('^' + "Pay ")) `` | Medium | starts-with() converted to a ^-anchored regex; re-check against the real accessible name/text |
| 413 | cardNumberError | `` //label[contains(text(),'Card number')]/parent::div//p[@id='Field-numberError'] `` | `` frame.getByText('Card number').locator(`xpath=parent::div//p[@id='Field-numberError']`) `` | Medium | substring match, verify no other element also matches; 'parent' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 414 | expiryDateError | `` //label[contains(text(),'Expiration')]/parent::div//p[@id='Field-expiryError'] `` | `` frame.getByText('Expiration').locator(`xpath=parent::div//p[@id='Field-expiryError']`) `` | Medium | substring match, verify no other element also matches; 'parent' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 415 | cvcError | `` //label[contains(text(),'Security code')]/parent::div//p[@id='Field-cvcError'] `` | `` frame.getByText('Security code').locator(`xpath=parent::div//p[@id='Field-cvcError']`) `` | Medium | substring match, verify no other element also matches; 'parent' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 424 | paymentDeclinedError | `` //*[@role='alert']//p[contains(translate(normalize-space(),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'declin')] `` | `` page.getByRole('alert').locator(`xpath=//p[contains(translate(normalize-space(),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'declin')]`) `` | Low | no accessible name in original xpath, add { name: ... } if this role appears more than once; no heuristic rule matched this predicate — manual review needed |
| 463 |  | `` //button[@data-field='Region__c' and @data-value='${value}'] `` | `` this.page.locator(`xpath=//button[@data-field='Region__c' and @data-value='${value}']`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 494 |  | `` //p[@class='se-appt-title' and contains(normalize-space(),'${title}')] `` | `` this.page.locator(`xpath=//p[@class='se-appt-title' and contains(normalize-space(),'${title}')]`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 516 |  | `` //h3[normalize-space()='${eventName}']/ancestor::div[@class='summit-events-event-card'] `` | `` this.page.getByRole('heading', { name: `${eventName}`, exact: true }).locator(`xpath=ancestor::div[@class='summit-events-event-card']`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |

## tests/summitEvents/New Regression/DON-001-to-012_Donation.spec.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 245 |  | `` //button[contains(@class,'se-btn se-donation-amt') and text()='$10'] `` | `` page.locator(`xpath=//button[contains(@class,'se-btn se-donation-amt') and text()='$10']`) `` | Low | no heuristic rule matched this predicate — manual review needed |

## tests/summitEvents/New Regression/GUEST-001-to-005_GuestRegistration.spec.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 125 | guestCard | `` //h4[text()='Guest 1']/ancestor::div[@class='se-guest-card'] `` | `` page.getByRole('heading', { name: 'Guest 1', exact: true }).locator(`xpath=ancestor::div[@class='se-guest-card']`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 126 | relationshipButton | `` //button[@aria-label='Relationship to registrant'] `` | `` guestCard.getByLabel('Relationship to registrant', { exact: true }) `` | High |  |
| 206 | guestCard | `` //h4[text()='Guest ${i}']/ancestor::div[@class='se-guest-card'] `` | `` page.getByRole('heading', { name: `Guest ${i}`, exact: true }).locator(`xpath=ancestor::div[@class='se-guest-card']`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 208 |  | `` //label[normalize-space(text())='First Name'] `` | `` guestCard.getByText('First Name', { exact: true }) `` | High |  |
| 209 |  | `` //label[normalize-space(text())='Last Name'] `` | `` guestCard.getByText('Last Name', { exact: true }) `` | High |  |
| 210 | relationshipButton | `` //button[@aria-label='Relationship to registrant'] `` | `` guestCard.getByLabel('Relationship to registrant', { exact: true }) `` | High |  |

## tests/summitEvents/New Regression/PAY-001-to-014_Payment.spec.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 81 | submitButton | `` //button[normalize-space()='Continue to Review'] `` | `` page.getByRole('button', { name: 'Continue to Review', exact: true }) `` | High |  |
| 373 | continueToReview | `` //button[normalize-space()='Continue to Review'] `` | `` page.getByRole('button', { name: 'Continue to Review', exact: true }) `` | High |  |

## tests/summitEvents/New Regression/QUES-001-to-005_EventQuestions.spec.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 57 | jobTitleInput | `` //label[text()='Job Title']/following-sibling::div//input `` | `` page.getByText('Job Title', { exact: true }).locator(`xpath=following-sibling::div//input`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 58 | jobTitleError | `` //div[span[text()='Job Title'] and normalize-space(text())='Complete this field.'] `` | `` page.locator(`xpath=//div[span[text()='Job Title'] and normalize-space(text())='Complete this field.']`) `` | Low | no heuristic rule matched this predicate — manual review needed |

## tests/summitEvents/New Regression/SYNC-001-to-005_SummitEncompassIntegration.spec.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 109 | registerLink | `` //a[normalize-space()='Register'] `` | `` page.getByRole('link', { name: 'Register', exact: true }) `` | High |  |

## tests/ugrad/smoketest.spec.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 17 | searchBox | `` //input[@aria-label='Search this list...'] `` | `` page.getByLabel('Search this list...', { exact: true }) `` | High |  |
| 163 |  | `` //input[@aria-label='Search this list...'] `` | `` contactsPage.getByLabel('Search this list...', { exact: true }) `` | High |  |

## utils/OrientationHelpers/eventGroupHelper.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 54 | cloneButton | `` //button[normalize-space()='Clone'] `` | `` page.getByRole('button', { name: 'Clone', exact: true }) `` | High |  |

## utils/OrientationHelpers/eventRegistrationHelpers.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 20 | addButton | `` //div[contains(@class,'event-row')][.//div[contains(@class,'session-name') and contains(normalize-space(),'${sessionName}')]]//button[contains(@id,'add-button')] `` | `` frame.locator(`xpath=//div[contains(@class,'event-row')][.`).locator(`xpath=//div[contains(@class,'session-name') and contains(normalize-space(),'${sessionName}')]]`).locator('button[id*="add-button"]') `` | Low | no heuristic rule matched this predicate — manual review needed; no heuristic rule matched this predicate — manual review needed; attribute selector on @id; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 76 | uiLocator | `` //*[contains(@class,'checkbox-checked')]/ancestor::div[@class='product-item__eventDetails']//h2 `` | `` attendeePage.locator('[class*="checkbox-checked"]').locator(`xpath=ancestor::div[@class='product-item__eventDetails']//h2`) `` | Medium | attribute selector on @class; a getByRole(...) with an accessible name would be more resilient if this element exposes one; 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |

## utils/auth.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 28 | appLauncher | `` //button[@title='App Launcher'] `` | `` page.getByTitle('App Launcher', { exact: true }) `` | High |  |

## utils/summitHelpers/summitRegistrationHelper.ts

| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |
|---|---|---|---|---|---|
| 605 |  | `` //h4[text()='Guest 1'] `` | `` page.getByRole('heading', { name: 'Guest 1', exact: true }) `` | High |  |
| 612 |  | `` //lightning-base-combobox-item[@data-value='${guestCount}'] `` | `` page.locator(`lightning-base-combobox-item[data-value="${guestCount}"]`) `` | Medium | attribute selector on @data-value; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 637 | guestCard | `` //h4[text()='Guest ${guestNumber}']/ancestor::div[@class='se-guest-card'] `` | `` page.getByRole('heading', { name: `Guest ${guestNumber}`, exact: true }).locator(`xpath=ancestor::div[@class='se-guest-card']`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 640 |  | `` //label[normalize-space(text())='First Name']/following-sibling::div//input `` | `` guestCard.getByText('First Name', { exact: true }).locator(`xpath=following-sibling::div//input`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 645 |  | `` //label[normalize-space(text())='Last Name']/following-sibling::div//input `` | `` guestCard.getByText('Last Name', { exact: true }).locator(`xpath=following-sibling::div//input`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 653 | guestPhoneInput | `` //label[normalize-space(text())='Guest Phone']/following-sibling::div//input `` | `` guestCard.getByText('Guest Phone', { exact: true }).locator(`xpath=following-sibling::div//input`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 677 | relationshipButton | `` //button[@aria-label='Relationship to registrant'] `` | `` guestCard.getByLabel('Relationship to registrant', { exact: true }) `` | High |  |
| 682 | relationshipOption | `` //lightning-base-combobox-item[normalize-space()='${relationship}'] `` | `` guestCard.getByText(`${relationship}`, { exact: true }) `` | High |  |
| 705 | guestEmailInput | `` //label[normalize-space(text())='Guest Email']/following-sibling::div//input `` | `` guestCard.getByText('Guest Email', { exact: true }).locator(`xpath=following-sibling::div//input`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 743 |  | `` //button[contains(text(),'Add Guest')] `` | `` page.getByRole('button', { name: 'Add Guest' }) `` | Medium | substring match, verify no other element also matches |
| 748 | guestCard | `` //*[normalize-space(text())='GUEST ${guestNumber}']/ancestor::div[@class='se-guest-card'] `` | `` page.getByText(`GUEST ${guestNumber}`, { exact: true }).locator(`xpath=ancestor::div[@class='se-guest-card']`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 751 |  | `` //label[normalize-space(text())='First Name']/following-sibling::div//input `` | `` guestCard.getByText('First Name', { exact: true }).locator(`xpath=following-sibling::div//input`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 758 |  | `` //label[normalize-space(text())='Last Name']/following-sibling::div//input `` | `` guestCard.getByText('Last Name', { exact: true }).locator(`xpath=following-sibling::div//input`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 765 |  | `` //label[normalize-space(text())='Guest Email']/following-sibling::div//input `` | `` guestCard.getByText('Guest Email', { exact: true }).locator(`xpath=following-sibling::div//input`) `` | Medium | 'following-sibling' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 783 | locator | `` //p[text()='${appointment}']/ancestor::div[contains(@class,'card-header')] `` | `` page.getByText(`${appointment}`, { exact: true }).locator(`xpath=ancestor::div[contains(@class,'card-header')]`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |
| 1824 | continueToReview | `` //button[normalize-space()='Continue to Review'] `` | `` page.getByRole('button', { name: 'Continue to Review', exact: true }) `` | High |  |
| 1877 | requiredLabels | `` //label[abbr[@title='required']] `` | `` page.locator(`xpath=//label[abbr[@title='required']]`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 1886 | errorMsg | `` //div[span[text()='${fieldName}'] and normalize-space(text())='Complete this field.'] `` | `` page.locator(`xpath=//div[span[text()='${fieldName}'] and normalize-space(text())='Complete this field.']`) `` | Low | no heuristic rule matched this predicate — manual review needed |
| 1895 | requiredButtons | `` //button[@aria-required='true'] `` | `` page.locator('button[aria-required="true"]') `` | Medium | attribute selector on @aria-required; a getByRole(...) with an accessible name would be more resilient if this element exposes one |
| 1903 | errorMsg | `` //button[@aria-label='${ariaLabel}']/ancestor::lightning-combobox//div[normalize-space(text())='Complete this field.'] `` | `` page.getByLabel(`${ariaLabel}`, { exact: true }).locator(`xpath=ancestor::lightning-combobox//div[normalize-space(text())='Complete this field.']`) `` | Medium | 'ancestor' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor |

