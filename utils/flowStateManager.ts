// utils/flowStateManager.ts
import * as fs from 'fs';
import * as path from 'path';

// Blocks the current thread synchronously — Playwright test workers are
// separate Node *processes*, so a Promise-based delay (setTimeout) can't be
// awaited from inside a plain synchronous retry loop without turning every
// caller of acquireLock() async too. Atomics.wait on a throwaway
// SharedArrayBuffer is the standard way to get a true synchronous sleep in
// Node without pulling in a native dependency.
function sleepSync(ms: number): void {
  const sab = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(sab), 0, 0, ms);
}

export function createFlowState(stateFileName: string) {
  const STATE_DIR = path.join(process.cwd(), 'flowState');
  const STATE_FILE = path.join(STATE_DIR, stateFileName);
  // A lock *directory* rather than a lock file — fs.mkdirSync fails with
  // EEXIST if the directory is already there, and that check-and-create is
  // atomic at the OS level, which plain "does this file exist, then create
  // it" is not. This is what makes the read-modify-write in updateValue()
  // safe across multiple Playwright worker *processes* hammering the same
  // JSON file concurrently (e.g. 5 parallel Case Management workers all
  // calling trackCreatedCase() around the same moment) — without it, two
  // workers reading the same "before" state and writing back their own
  // "after" state would silently drop whichever one wrote first.
  const LOCK_DIR = `${STATE_FILE}.lock`;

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

  // Spin-waits (with backoff) for exclusive ownership of LOCK_DIR. A lock
  // older than staleMs is assumed to be left behind by a worker process that
  // crashed mid-update rather than genuinely still held, and gets stolen
  // instead of wedging every other worker forever.
  function acquireLock(staleMs = 15000, timeoutMs = 20000): void {
    const start = Date.now();
    while (true) {
      try {
        fs.mkdirSync(LOCK_DIR);
        return;
      } catch (err: any) {
        if (err.code !== 'EEXIST') throw err;
        try {
          if (Date.now() - fs.statSync(LOCK_DIR).mtimeMs > staleMs) {
            fs.rmdirSync(LOCK_DIR);
            continue;
          }
        } catch {
          continue; // lock vanished between the check and the stat — just retry
        }
        if (Date.now() - start > timeoutMs) {
          throw new Error(`Timed out waiting for lock on ${STATE_FILE} (held by another worker for over ${timeoutMs}ms).`);
        }
        sleepSync(100);
      }
    }
  }

  function releaseLock(): void {
    try {
      fs.rmdirSync(LOCK_DIR);
    } catch {
      // Already gone (e.g. stolen as stale by another worker) — nothing to do.
    }
  }

  // Runs fn() with exclusive ownership of this state file, so the read and
  // the write it does in between can't interleave with another worker's.
  function withLock<T>(fn: () => T): T {
    acquireLock();
    try {
      return fn();
    } finally {
      releaseLock();
    }
  }

  // Atomic read-modify-write for a single key — e.g.
  // updateValue('createdCases', (existing = []) => [...existing, record]).
  // Prefer this over separate getValue()+setValue() calls whenever multiple
  // workers might update the same key concurrently (that pair is NOT atomic:
  // both can read the same "before" array and the second write clobbers the
  // first's addition).
  function updateValue(key: string, updater: (current: any) => any): void {
    withLock(() => {
      const current = readState();
      current[key] = updater(current[key]);
      writeState(current);
    });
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
    updateValue,
  };
}