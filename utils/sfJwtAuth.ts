import * as jwt from 'jsonwebtoken';
import * as fs from 'fs';
import axios from 'axios';

// Maps TARGET_ENV values (from environments.json) to their .env client ID var
const CLIENT_ID_MAP: Record<string, string | undefined> = {
  sptest: process.env.SF_SPTEST_CLIENT_ID,
  ueptest: process.env.SF_UEP_CLIENT_ID,
  spdevint: process.env.SF_SPDEVINT_CLIENT_ID,
  uepdevint: process.env.SF_UEPDEVINT_CLIENT_ID,
  apstage: process.env.SF_APSTAGE_CLIENT_ID,
};

// Maps TARGET_ENV values (from environments.json) to their .env username var
const USERNAME_MAP: Record<string, string | undefined> = {
  sptest: process.env.SF_SPTEST_USERNAME,
  ueptest: process.env.SF_UEPTEST_USERNAME,
  spdevint: process.env.SF_SPDEVINT_USERNAME,
  uepdevint: process.env.SF_UEPDEVINT_USERNAME,
  apstage: process.env.SF_APSTAGE_USERNAME,
};

function getClientId(): string {
  const targetEnv = process.env.TARGET_ENV;

  if (!targetEnv) {
    throw new Error('TARGET_ENV is not set. Make sure playwright.config.ts has run first.');
  }

  const clientId = CLIENT_ID_MAP[targetEnv];

  if (!clientId) {
    throw new Error(
      `Missing client ID for TARGET_ENV="${targetEnv}". Check your .env file.`
    );
  }

  return clientId;
}

function getUsername(): string {
  const targetEnv = process.env.TARGET_ENV;

  if (!targetEnv) {
    throw new Error('TARGET_ENV is not set. Make sure playwright.config.ts has run first.');
  }

  const username = USERNAME_MAP[targetEnv];

  if (!username) {
    throw new Error(
      `Missing username for TARGET_ENV="${targetEnv}". Check your .env file.`
    );
  }

  return username;
}

export async function getSFAccessToken(): Promise<string> {
  const privateKey = fs.readFileSync('server.key', 'utf8');

  const payload = {
    iss: getClientId(),
    sub: getUsername(),
    aud: process.env.LoginURL,
    exp: Math.floor(Date.now() / 1000) + 300,
  };

  const token = jwt.sign(payload, privateKey, { algorithm: 'RS256' });

  const response = await axios
    .post(
      `${process.env.LoginURL}/services/oauth2/token`,
      new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: token,
      }),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    )
    .catch(err => {
      console.error('SF Auth Error:', err.response?.data);
      throw err;
    });

  return response.data.access_token;
}