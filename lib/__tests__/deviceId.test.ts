import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDeviceId } from '../push';

describe('device ids', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not share the old unknown-device key when storage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    const first = getDeviceId();
    const second = getDeviceId();
    expect(first).toBe(second);
    expect(first).not.toBe('unknown-device');
    expect(first).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it('replaces a stored unknown-device id with a private one', () => {
    const local = new Map<string, string>([['remember.device-id.v1', 'unknown-device']]);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => local.set(key, value),
    });
    const id = getDeviceId();
    expect(id).not.toBe('unknown-device');
    expect(local.get('remember.device-id.v1')).toBe(id);
  });
});
