import { describe, it, expect } from 'vitest';
import { inquirySchema } from '@/lib/inquiry/schema';

const valid = {
  name: 'Jana Nováková',
  email: 'jana@example.com',
  service: 'event',
  hours: 3,
  addons: ['sameDay'],
  locale: 'cs',
  turnstileToken: 'token',
  submissionId: '6f1c2a4e-8b1d-4c3a-9e2f-1a2b3c4d5e6f',
};

describe('inquirySchema', () => {
  it('accepts a valid inquiry without source and defaults source to {}', () => {
    const r = inquirySchema.safeParse(valid);
    expect(r.success).toBe(true);
    expect(r.data?.source).toEqual({});
  });
  it('accepts all optional fields', () => {
    const r = inquirySchema.safeParse({
      ...valid,
      phone: '+420 123 456 789',
      date: '2027-03-14',
      timeFrom: '18:00',
      timeTo: '23:30',
      place: 'Praha',
      guests: 120,
      note: 'Program večera',
      website: '',
      source: { referrer: 'https://www.instagram.com/', landingPath: '/', utmSource: 'ig' },
    });
    expect(r.success).toBe(true);
  });
  it('rejects an incomplete e-mail', () => {
    expect(inquirySchema.safeParse({ ...valid, email: 'jana@' }).success).toBe(false);
  });
  it('rejects a landing path without a leading slash', () => {
    expect(inquirySchema.safeParse({ ...valid, source: { landingPath: 'en/' } }).success).toBe(false);
  });
  it.each(['sport', 'other'])('accepts an inquiry for %s without length or notes', (service) => {
    expect(inquirySchema.safeParse({ ...valid, service, hours: undefined }).success).toBe(true);
  });
  it.each(['match', 'short', 'wedding'])('rejects an unsupported service (%s)', (service) => {
    expect(inquirySchema.safeParse({ ...valid, service }).success).toBe(false);
  });
  it('rejects a note over 4000 characters', () => {
    expect(inquirySchema.safeParse({ ...valid, note: 'a'.repeat(4001) }).success).toBe(false);
    expect(inquirySchema.safeParse({ ...valid, note: 'a'.repeat(4000) }).success).toBe(true);
  });
  it('rejects a filled honeypot', () => {
    expect(inquirySchema.safeParse({ ...valid, website: 'x' }).success).toBe(false);
  });
  it('rejects hours outside 1–12 and malformed date or time', () => {
    expect(inquirySchema.safeParse({ ...valid, hours: 13 }).success).toBe(false);
    expect(inquirySchema.safeParse({ ...valid, date: '14. 3. 2027' }).success).toBe(false);
    expect(inquirySchema.safeParse({ ...valid, timeFrom: '6pm' }).success).toBe(false);
  });
  it('validates single fields through the shape (used on blur)', () => {
    expect(inquirySchema.shape.name.safeParse(' J ').success).toBe(false);
    expect(inquirySchema.shape.email.safeParse('jana@example.com').success).toBe(true);
  });
});

describe('inquirySchema e-mail', () => {
  it('trims spaces around the e-mail', () => {
    expect(inquirySchema.safeParse({ ...valid, email: ' jana@example.com ' }).data?.email).toBe('jana@example.com');
  });
});

describe('inquirySchema dates, times and submission id', () => {
  it('rejects dates that do not exist and times out of range (FM-09)', () => {
    expect(inquirySchema.safeParse({ ...valid, date: '2027-02-31' }).success).toBe(false);
    expect(inquirySchema.safeParse({ ...valid, date: '2028-02-29' }).success).toBe(true);
    expect(inquirySchema.safeParse({ ...valid, timeFrom: '29:75' }).success).toBe(false);
    expect(inquirySchema.safeParse({ ...valid, timeTo: '23:60' }).success).toBe(false);
    expect(inquirySchema.safeParse({ ...valid, timeFrom: '00:00', timeTo: '23:59' }).success).toBe(true);
  });
  it('requires a UUID submission id (FM-03)', () => {
    expect(inquirySchema.safeParse({ ...valid, submissionId: undefined }).success).toBe(false);
    expect(inquirySchema.safeParse({ ...valid, submissionId: 'abc' }).success).toBe(false);
  });
  it('strips unknown keys, rejects non-http referrer and isolates default source', () => {
    const a = inquirySchema.safeParse({ ...valid, extra: 'drop-me' });
    expect(a.success).toBe(true);
    expect(a.success && 'extra' in a.data).toBe(false);
    expect(
      inquirySchema.safeParse({ ...valid, source: { referrer: 'javascript:alert(1)' } }).success,
    ).toBe(false);
    const b = inquirySchema.safeParse(valid);
    if (a.success && b.success) {
      expect(a.data.source).not.toBe(b.data.source);
    }
  });
});
