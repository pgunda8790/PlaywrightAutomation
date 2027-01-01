# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: orientationSmoke/orientationRegistration.spec.ts >> Registration Creation and Cancellation validations >> Student Orientation Event Registration
- Location: tests/orientationSmoke/orientationRegistration.spec.ts:24:7

# Error details

```
TimeoutError: locator.apply: Timeout 10000ms exceeded.
Call log:
  - waiting for locator('xpath=(//div[contains(normalize-space(),"August")])[last()]')

```

# Page snapshot

```yaml
- generic [active] [ref=f7e1]:
  - generic [ref=f7e2]:
    - link "Skip to Navigation" [ref=f7e3] [cursor=pointer]:
      - /url: javascript:void(0);
    - link "Skip to Main Content" [ref=f7e4] [cursor=pointer]:
      - /url: javascript:void(0);
    - banner [ref=f7e5]:
      - generic [ref=f7e6]: MyBU Student Portal | Test
      - generic [ref=f7e12]:
        - link "MyBU logo. Links to home page." [ref=f7e14] [cursor=pointer]:
          - /url: javascript:void(0);
        - navigation [ref=f7e22]:
          - menu [ref=f7e23]:
            - menuitem "Home" [ref=f7e25] [cursor=pointer]
            - menuitem "My Academics" [ref=f7e34] [cursor=pointer]
            - menuitem "My Bill & Aid" [ref=f7e36] [cursor=pointer]
            - menuitem "My Job & Career" [ref=f7e38] [cursor=pointer]
            - menuitem "My Student Life" [ref=f7e40] [cursor=pointer]
            - menuitem "More" [ref=f7e42] [cursor=pointer]
        - search [ref=f7e49]:
          - generic [ref=f7e58]:
            - combobox "Search..." [ref=f7e59]
            - generic: Search...
        - button "Test Test0502" [ref=f7e68] [cursor=pointer]
    - main [ref=f7e71]:
      - generic [ref=f7e78]:
        - generic [ref=f7e80]:
          - generic [ref=f7e83]:
            - paragraph [ref=f7e84]:
              - strong [ref=f7e85]: Welcome to Boston University Orientation!
            - paragraph [ref=f7e86]:
              - strong [ref=f7e87]: Click the dates below to register for your on-campus program
          - generic [ref=f7e89]:
            - link "January 14-18, 2027" [ref=f7e91] [cursor=pointer]:
              - /url: https://bostonuniversity-b--ueptest.sandbox.my.site.com/MyBU/s/event-registration?event=a26VZ000006lMWHYA2
            - link "Manual regression test event" [ref=f7e98] [cursor=pointer]:
              - /url: https://bostonuniversity-b--ueptest.sandbox.my.site.com/MyBU/s/event-registration?event=a26VZ00000ABanBYAT
          - generic [ref=f7e106]:
            - paragraph [ref=f7e107]:
              - text: If the session date doesn't work for you, please contact the
              - strong [ref=f7e108]: Orientation Office
              - text: .
            - paragraph [ref=f7e109]:
              - link "Contact Us Form" [ref=f7e110] [cursor=pointer]:
                - /url: https://www.bu.edu/undergradorientation/contact-us/
            - paragraph [ref=f7e111]: "Phone: 617-353-3555"
            - paragraph [ref=f7e112]:
              - text: "Email:"
              - link "orientation@bu.edu" [ref=f7e113] [cursor=pointer]:
                - /url: mailto:orientation@bu.edu
        - generic [ref=f7e115]:
          - paragraph [ref=f7e119]:
            - strong [ref=f7e120]:
              - emphasis [ref=f7e121]: Additional Resources
          - table [ref=f7e125]:
            - rowgroup [ref=f7e126]:
              - row [ref=f7e127]:
                - cell [ref=f7e128]:
                  - link "Orientation Schedule" [ref=f7e129] [cursor=pointer]:
                    - /url: https://www.bu.edu/undergradorientation/what-to-expect/schedule/
              - row [ref=f7e130]:
                - cell [ref=f7e131]:
                  - link "Cost of Orientation" [ref=f7e132] [cursor=pointer]:
                    - /url: https://www.bu.edu/undergradorientation/how-to-join/cost-of-orientation/
              - row [ref=f7e133]:
                - cell [ref=f7e134]:
                  - link "Accommodations During Orientation" [ref=f7e135] [cursor=pointer]:
                    - /url: https://www.bu.edu/undergradorientation/how-to-join/accommodations/
          - paragraph [ref=f7e139]:
            - strong [ref=f7e140]:
              - emphasis [ref=f7e141]: Contact Us
          - generic [ref=f7e144]:
            - paragraph [ref=f7e145]: Questions or concerns? Reach out to our office and connect with a member of our team!
            - paragraph [ref=f7e146]:
              - link "Contact Us Form" [ref=f7e147] [cursor=pointer]:
                - /url: https://www.bu.edu/undergradorientation/contact-us/
            - paragraph [ref=f7e148]: "Phone: 617-353-3555"
            - paragraph [ref=f7e149]:
              - text: "Email:"
              - link "orientation@bu.edu" [ref=f7e150] [cursor=pointer]:
                - /url: mailto:orientation@bu.edu
    - contentinfo [ref=f7e151]:
      - generic [ref=f7e157]:
        - heading "MyBU | Boston University" [level=2] [ref=f7e158]
        - link "© 2022-2026 Trustees of Boston University |" [ref=f7e159] [cursor=pointer]:
          - /url: http://www.bu.edu/copyright/
        - link "Privacy Statement |" [ref=f7e160] [cursor=pointer]:
          - /url: http://www.bu.edu/policies/digital-privacy-statement/
        - link "Accessibility" [ref=f7e161] [cursor=pointer]:
          - /url: https://www.bu.edu/disability/
  - generic:
    - status
  - generic [ref=f7e163]: Orientation
```

# Test source

```ts
  364 |   if (!steps || steps.length === 0) return;
  365 | 
  366 |   const outDir = path.join(process.cwd(), 'reports', 'word-reports');
  367 |   fs.mkdirSync(outDir, { recursive: true });
  368 | 
  369 |   const retrySuffix = testInfo.retry ? `-retry${testInfo.retry}` : '';
  370 |   const fileName = `${sanitize(testInfo.titlePath.join('_'))}${retrySuffix}.docx`;
  371 |   const outPath = path.join(outDir, fileName);
  372 | 
  373 |   const buffer = await buildWordReportBuffer(testInfo.title, testInfo.status ?? 'unknown', steps);
  374 |   fs.writeFileSync(outPath, buffer);
  375 | 
  376 |   // Attach the buffer directly rather than via `path`. A path-based attach
  377 |   // makes Playwright copy outPath into test-results/.../attachments/, then
  378 |   // makes allure-playwright copy that copy again into allure-results — two
  379 |   // hops where the intermediate file can vanish (AV scanning fresh .docx
  380 |   // files, OneDrive sync, etc.) before the second copy runs, causing
  381 |   // sporadic ENOENT crashes in AllureReporter.onTestEnd. Passing `body`
  382 |   // skips the first hop entirely.
  383 |   await testInfo.attach('Word Report', {
  384 |     body: buffer,
  385 |     contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  386 |   });
  387 | });
  388 | 
  389 | // Patch test.step exactly once for the whole run. Guarded on the `test`
  390 | // object itself (not a local variable) so repeated module reloads across
  391 | // spec files don't wrap it multiple times.
  392 | if (!testAny[STEP_PATCH_MARKER]) {
  393 |   const originalStep = test.step.bind(test);
  394 |   testAny.step = (async (title: string, body: () => Promise<unknown>, options?: unknown) => {
  395 |     try {
  396 |       const result = await originalStep(title, body, options as never);
  397 |       await captureStepScreenshot(title, 'passed');
  398 |       return result;
  399 |     } catch (err) {
  400 |       await captureStepScreenshot(title, 'failed', errorMessageOf(err));
  401 |       throw err;
  402 |     }
  403 |   }) as typeof test.step;
  404 |   testAny[STEP_PATCH_MARKER] = true;
  405 | }
  406 | 
  407 | // Patch console.log/warn/error exactly once for the whole run, buffering
  408 | // output per-test so it can be attached to whichever capture comes next.
  409 | // The original console methods still run — this only adds bookkeeping on
  410 | // top, terminal/CI output is unaffected.
  411 | if (!testAny[CONSOLE_PATCH_MARKER]) {
  412 |   testAny[CONSOLE_PATCH_MARKER] = true;
  413 | 
  414 |   const wrap = (level: string, original: (...args: unknown[]) => void) => {
  415 |     return (...args: unknown[]) => {
  416 |       const testInfo = currentTestInfo();
  417 |       if (testInfo) {
  418 |         const line = sanitizeForReport(`[${level}] ${args.map(a => (a instanceof Error ? a.message : String(a))).join(' ')}`);
  419 |         const buf = consoleStore.get(testInfo) ?? [];
  420 |         buf.push(line);
  421 |         consoleStore.set(testInfo, buf);
  422 |       }
  423 |       original(...args);
  424 |     };
  425 |   };
  426 | 
  427 |   console.log = wrap('log', console.log.bind(console));
  428 |   console.warn = wrap('warn', console.warn.bind(console));
  429 |   console.error = wrap('error', console.error.bind(console));
  430 | }
  431 | 
  432 | // Actions that change the page — captured after they run. Playwright's own
  433 | // actionability checks scroll the target into view as part of performing the
  434 | // action, but only enough to make it interactable (often edge-aligned, not
  435 | // centered), so the capture below re-centers it before screenshotting.
  436 | const ACTION_METHODS = ['click', 'dblclick', 'fill', 'check', 'uncheck', 'selectOption', 'press', 'tap', 'setInputFiles', 'selectText', 'hover'];
  437 | 
  438 | // Raw state checks that, unlike expect() matchers, do NOT auto-scroll or
  439 | // auto-wait — these are the "visibility check without any expect" case.
  440 | const CHECK_METHODS = ['isVisible', 'isChecked', 'isEnabled', 'isDisabled', 'isEditable', 'waitFor'];
  441 | 
  442 | // Patches the shared Locator prototype exactly once per worker process.
  443 | // Reached via a live instance (Object.getPrototypeOf(page.locator(...)))
  444 | // rather than an internal module import — see file header comment.
  445 | function patchLocatorMethodsOnce(page: Page): void {
  446 |   if (testAny[LOCATOR_PATCH_MARKER]) return;
  447 |   testAny[LOCATOR_PATCH_MARKER] = true;
  448 | 
  449 |   const proto = Object.getPrototypeOf(page.locator('body')) as Record<string, (...a: unknown[]) => Promise<unknown>>;
  450 | 
  451 |   for (const method of ACTION_METHODS) {
  452 |     const original = proto[method];
  453 |     if (typeof original !== 'function') continue;
  454 | 
  455 |     proto[method] = async function (this: Locator, ...args: unknown[]) {
  456 |       // Describe BEFORE the action runs — a click can navigate away or
  457 |       // remove the element, and describeElement's own evaluate() would then
  458 |       // fail (harmlessly falling back to 'element', but losing the real
  459 |       // label). The element is guaranteed present right now.
  460 |       const friendly = await describeElement(this);
  461 |       const label = `${ACTION_VERBS[method] ?? method} '${friendly}'`;
  462 |       const detail = describeLocator(this);
  463 |       try {
> 464 |         const result = await original.apply(this, args);
      |                                       ^ TimeoutError: locator.apply: Timeout 10000ms exceeded.
  465 |         await captureStepScreenshot(label, 'passed', undefined, this, detail);
  466 |         return result;
  467 |       } catch (err) {
  468 |         await captureStepScreenshot(label, 'failed', errorMessageOf(err), this, detail);
  469 |         throw err;
  470 |       }
  471 |     };
  472 |   }
  473 | 
  474 |   for (const method of CHECK_METHODS) {
  475 |     const original = proto[method];
  476 |     if (typeof original !== 'function') continue;
  477 | 
  478 |     proto[method] = async function (this: Locator, ...args: unknown[]) {
  479 |       const friendly = await describeElement(this);
  480 |       const label = `${CHECK_VERBS[method] ?? method} '${friendly}'`;
  481 |       const detail = describeLocator(this);
  482 |       try {
  483 |         const result = await original.apply(this, args);
  484 |         const status = typeof result === 'boolean' ? (result ? 'passed' : 'failed') : 'passed';
  485 |         await captureStepScreenshot(label, status, undefined, this, detail);
  486 |         return result;
  487 |       } catch (err) {
  488 |         await captureStepScreenshot(label, 'failed', errorMessageOf(err), this, detail);
  489 |         throw err;
  490 |       }
  491 |     };
  492 |   }
  493 | 
  494 |   // Every expect(locator).toXxx() matcher (toBeVisible, toHaveText,
  495 |   // toBeChecked, …) funnels through this one private method — confirmed
  496 |   // directly in node_modules/playwright/lib/matchers/expect.js. Patching it
  497 |   // here covers all of them without reimplementing each matcher's own
  498 |   // polling/retry logic.
  499 |   const originalExpect = proto._expect;
  500 |   if (typeof originalExpect === 'function') {
  501 |     proto._expect = async function (
  502 |       this: Locator,
  503 |       expressionArg: unknown,
  504 |       optionsArg: unknown,
  505 |     ) {
  506 |       const expression = expressionArg as string;
  507 |       const options = optionsArg as { isNot?: boolean; [k: string]: unknown };
  508 |       const friendly = await describeElement(this);
  509 |       const phrase = humanizeExpectExpression(expression);
  510 |       const label = `Verified '${friendly}' ${options?.isNot ? negatePhrase(phrase) : phrase}`;
  511 |       const detail = describeLocator(this);
  512 | 
  513 |       // Center on the element for positive checks only. Skipped for
  514 |       // negative checks ("must NOT be visible/checked/…") — there's nothing
  515 |       // meaningful to center on, and it would just add a timeout's worth of
  516 |       // delay to every such check across the suite. The friendly label
  517 |       // above is still resolved either way.
  518 |       const centerTarget = options?.isNot ? undefined : this;
  519 | 
  520 |       try {
  521 |         const result = await originalExpect.call(this, expression, options);
  522 |         const matches = (result as { matches?: boolean })?.matches;
  523 |         const passed = options?.isNot ? !matches : Boolean(matches);
  524 |         await captureStepScreenshot(label, passed ? 'passed' : 'failed', undefined, centerTarget, detail);
  525 |         return result;
  526 |       } catch (err) {
  527 |         await captureStepScreenshot(label, 'failed', errorMessageOf(err), centerTarget, detail);
  528 |         throw err;
  529 |       }
  530 |     };
  531 |   }
  532 | }
  533 | 
  534 | declare const require: { cache: Record<string, unknown>; resolve: (id: string) => string };
  535 | declare const module: { id: string };
  536 | try {
  537 |   delete require.cache[require.resolve(module.id)];
  538 | } catch {
  539 |   // No-op if the runtime doesn't expose require.cache (e.g. pure ESM setups).
  540 | }
  541 | 
```