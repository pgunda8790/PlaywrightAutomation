// utils/flowStateManager.ts
import * as fs from 'fs';
import * as path from 'path';

export function createFlowState(stateFileName: string) {
  const STATE_DIR = path.join(process.cwd(), 'flowState');
  const STATE_FILE = path.join(STATE_DIR, stateFileName);

  if (!fs.existsSync(STATE_DIR)) {
    fs.mkdirSync(STATE_DIR, { recursive: true });
  }

  function readState(): Record<string, any> {
    try {
      if (fs.existsSync(STATE_FILE)) {
        return JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8'));
      }
    } catch {
      console.warn(`Could not read state file: ${STATE_FILE}`);
    }
    return {};
  }

  function writeState(state: Record<string, any>) {
    try {
      fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
    } catch {
      console.warn(`Could not write state file: ${STATE_FILE}`);
    }
  }

  // Playwright spawns a brand-new worker process (re-importing the spec file)
  // whenever an earlier test in a file fails and gets retried. getValue/setValue
  // let module-level state (e.g. a run-specific generated email) survive that
  // worker restart, so tests after the retry stay in sync with data a prior
  // worker already created in Salesforce, instead of each worker re-deriving
  // its own disconnected value.
  function getValue(key: string): any {
    return readState()[key];
  }

  function setValue(key: string, value: any) {
    const current = readState();
    writeState({ ...current, [key]: value });
  }

  function resetState() {
    writeState({});
  }

  function markPassed(testKey: string) {
    const current = readState();
    writeState({ ...current, [testKey]: true });
  }

  function markFailed(testKey: string) {
    const current = readState();
    writeState({ ...current, [testKey]: false });
  }

  function hasPassed(...testKeys: string[]): boolean {
    const current = readState();
    return testKeys.every(key => current[key] === true);
  }

  function deleteStateFile() {
    if (fs.existsSync(STATE_FILE)) {
      fs.unlinkSync(STATE_FILE);
    }
  }

  return {
    readState,
    writeState,
    resetState,
    markPassed,
    markFailed,
    hasPassed,
    deleteStateFile,
    getValue,
    setValue,
  };
}