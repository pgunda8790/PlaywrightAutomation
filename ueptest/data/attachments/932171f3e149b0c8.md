# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: summitEvents/Smoke/summit_Smoke.spec.ts >> Summit Smoke - Critical Path >> [Smoke] Multi-Level event: an instance can be selected and registered
- Location: tests/summitEvents/Smoke/summit_Smoke.spec.ts:409:9

# Error details

```
Error: Missing client ID for TARGET_ENV="ueptest". Check your .env file.
```

```
Error: Missing client ID for TARGET_ENV="ueptest". Check your .env file.
```

# Test source

```ts
  1  | import * as jwt from 'jsonwebtoken';
  2  | import * as fs from 'fs';
  3  | import axios from 'axios';
  4  | 
  5  | // Maps TARGET_ENV values (from environments.json) to their .env client ID var
  6  | const CLIENT_ID_MAP: Record<string, string | undefined> = {
  7  |   sptest: process.env.SF_SPTEST_CLIENT_ID,
  8  |   ueptest: process.env.SF_UEP_CLIENT_ID,
  9  |   spdevint: process.env.SF_SPDEVINT_CLIENT_ID,
  10 |   uepdevint: process.env.SF_UEPDEVINT_CLIENT_ID,
  11 |   apstage: process.env.SF_APSTAGE_CLIENT_ID,
  12 | };
  13 | 
  14 | // Maps TARGET_ENV values (from environments.json) to their .env username var
  15 | const USERNAME_MAP: Record<string, string | undefined> = {
  16 |   sptest: process.env.SF_SPTEST_USERNAME,
  17 |   ueptest: process.env.SF_UEPTEST_USERNAME,
  18 |   spdevint: process.env.SF_SPDEVINT_USERNAME,
  19 |   uepdevint: process.env.SF_UEPDEVINT_USERNAME,
  20 |   apstage: process.env.SF_APSTAGE_USERNAME,
  21 | };
  22 | 
  23 | function getClientId(): string {
  24 |   const targetEnv = process.env.TARGET_ENV;
  25 | 
  26 |   if (!targetEnv) {
  27 |     throw new Error('TARGET_ENV is not set. Make sure playwright.config.ts has run first.');
  28 |   }
  29 | 
  30 |   const clientId = CLIENT_ID_MAP[targetEnv];
  31 | 
  32 |   if (!clientId) {
> 33 |     throw new Error(
     |           ^ Error: Missing client ID for TARGET_ENV="ueptest". Check your .env file.
  34 |       `Missing client ID for TARGET_ENV="${targetEnv}". Check your .env file.`
  35 |     );
  36 |   }
  37 | 
  38 |   return clientId;
  39 | }
  40 | 
  41 | function getUsername(): string {
  42 |   const targetEnv = process.env.TARGET_ENV;
  43 | 
  44 |   if (!targetEnv) {
  45 |     throw new Error('TARGET_ENV is not set. Make sure playwright.config.ts has run first.');
  46 |   }
  47 | 
  48 |   const username = USERNAME_MAP[targetEnv];
  49 | 
  50 |   if (!username) {
  51 |     throw new Error(
  52 |       `Missing username for TARGET_ENV="${targetEnv}". Check your .env file.`
  53 |     );
  54 |   }
  55 | 
  56 |   return username;
  57 | }
  58 | 
  59 | export async function getSFAccessToken(): Promise<string> {
  60 |   const privateKey = fs.readFileSync('server.key', 'utf8');
  61 | 
  62 |   const payload = {
  63 |     iss: getClientId(),
  64 |     sub: getUsername(),
  65 |     aud: process.env.LoginURL,
  66 |     exp: Math.floor(Date.now() / 1000) + 300,
  67 |   };
  68 | 
  69 |   const token = jwt.sign(payload, privateKey, { algorithm: 'RS256' });
  70 | 
  71 |   const response = await axios
  72 |     .post(
  73 |       `${process.env.LoginURL}/services/oauth2/token`,
  74 |       new URLSearchParams({
  75 |         grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
  76 |         assertion: token,
  77 |       }),
  78 |       { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
  79 |     )
  80 |     .catch(err => {
  81 |       console.error('SF Auth Error:', err.response?.data);
  82 |       throw err;
  83 |     });
  84 | 
  85 |   return response.data.access_token;
  86 | }
```