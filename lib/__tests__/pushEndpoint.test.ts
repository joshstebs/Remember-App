import { describe, expect, it } from 'vitest';
import { isSafePushEndpoint } from '../pushEndpoint';
import { tabFromAppUrl, tabFromSearch } from '../navigation';
import { validRecordId } from '../ids';

describe('push endpoint guard', () => {
  it('allows public https push services and rejects private targets', () => {
    expect(isSafePushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isSafePushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true);
    expect(isSafePushEndpoint('https://web.push.apple.com/abc')).toBe(true);
    expect(isSafePushEndpoint('http://fcm.googleapis.com/fcm/send/abc')).toBe(false);
    expect(isSafePushEndpoint('https://127.0.0.1/push')).toBe(false);
    expect(isSafePushEndpoint('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafePushEndpoint('https://10.0.0.5/push')).toBe(false);
    expect(isSafePushEndpoint('https://localhost/push')).toBe(false);
    expect(isSafePushEndpoint('https://user:pass@example.com/push')).toBe(false);
  });
});

describe('navigation and ids', () => {
  it('reads a notification deep link', () => {
    expect(tabFromSearch('?tab=goals')).toBe('goals');
    expect(tabFromAppUrl('/?tab=reminders')).toBe('reminders');
    expect(tabFromAppUrl('https://evil.example/?tab=chat')).toBe('chat');
    expect(tabFromSearch('?tab=settings')).toBeNull();
  });

  it('rejects ids that could escape the storage key', () => {
    expect(validRecordId('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(validRecordId('fixture')).toBe(true);
    expect(validRecordId('../other')).toBe(false);
    expect(validRecordId('has space')).toBe(false);
    expect(validRecordId('')).toBe(false);
  });
});
