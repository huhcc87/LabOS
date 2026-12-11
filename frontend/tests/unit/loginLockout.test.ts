import { describe, it, expect } from 'vitest';
import { nextFailedLogin } from '../../convex/customAuth';

const NOW = 1_800_000_000_000;
const MIN = 60_000;

describe('nextFailedLogin', () => {
  it('counts up without locking below five misses', () => {
    expect(nextFailedLogin({ failed_login_attempts: 3 }, NOW)).toEqual({ attempts: 4, locked_until: undefined });
  });

  it('locks for 30 minutes on the fifth miss', () => {
    expect(nextFailedLogin({ failed_login_attempts: 4 }, NOW)).toEqual({ attempts: 5, locked_until: NOW + 30 * MIN });
  });

  it('starts a fresh count once a lock has run out', () => {
    const user = { failed_login_attempts: 5, locked_until: NOW - 1 };
    expect(nextFailedLogin(user, NOW)).toEqual({ attempts: 1, locked_until: undefined });
  });

  it('keeps counting while a lock is still running', () => {
    const user = { failed_login_attempts: 5, locked_until: NOW + 10 * MIN };
    expect(nextFailedLogin(user, NOW).attempts).toBe(6);
  });

  it('treats a missing count as zero', () => {
    expect(nextFailedLogin({}, NOW)).toEqual({ attempts: 1, locked_until: undefined });
  });
});
