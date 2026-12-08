import { describe, expect, it } from 'vitest';
import { accountInitials, accountLabel } from './accountLabel';

describe('accountLabel', () => {
  it('prefers the trimmed name', () => {
    expect(accountLabel({ displayName: '  Vera  ', email: 'v@example.com' })).toBe('Vera');
  });

  it('falls back to the email when the name is missing or blank', () => {
    expect(accountLabel({ displayName: null, email: 'v@example.com' })).toBe('v@example.com');
    expect(accountLabel({ displayName: '   ', email: ' v@example.com ' })).toBe('v@example.com');
    expect(accountLabel({ email: 'v@example.com' })).toBe('v@example.com');
  });

  it('uses a generic label when there is no name or email', () => {
    expect(accountLabel({ displayName: null, email: null })).toBe('Signed in');
  });
});

describe('accountInitials', () => {
  it('takes the first and last word of a longer name', () => {
    expect(accountInitials({ displayName: 'Ilia Kolesnikov', email: null })).toBe('IK');
    expect(accountInitials({ displayName: 'ada  de  lovelace', email: null })).toBe('AL');
  });

  it('takes one letter from a one-word name', () => {
    expect(accountInitials({ displayName: 'Vera', email: 'x@example.com' })).toBe('V');
  });

  it('takes the first letter of the email when there is no name', () => {
    expect(accountInitials({ displayName: null, email: 'iliakolesnikov@gmail.com' })).toBe('I');
    expect(accountInitials({ displayName: '  ', email: 'testver@test1.ru' })).toBe('T');
  });

  it('keeps a letter outside the basic plane whole', () => {
    expect(accountInitials({ displayName: '𝒜da', email: null })).toBe('𝒜');
  });

  it('keeps a combining accent with its letter', () => {
    expect(accountInitials({ displayName: 'émile', email: null })).toBe('É');
  });

  it('takes letters only, skipping brackets, quotes, digits, and emoji', () => {
    expect(accountInitials({ displayName: 'Ada (admin)', email: null })).toBe('AA');
    expect(accountInitials({ displayName: '«Vera» Ivanova', email: null })).toBe('VI');
    expect(accountInitials({ displayName: 'Vera 2', email: null })).toBe('V');
    expect(accountInitials({ displayName: 'Vera 🇬🇪', email: null })).toBe('V');
    expect(accountInitials({ displayName: null, email: '_vera@example.com' })).toBe('V');
  });

  it('falls back to the email when the name has no letters', () => {
    expect(accountInitials({ displayName: '🧗 123', email: 'testver@test1.ru' })).toBe('T');
    expect(accountInitials({ displayName: null, email: '123@example.com' })).toBe('');
  });

  it('returns an empty string when there is nothing to use', () => {
    expect(accountInitials({ displayName: null, email: null })).toBe('');
    expect(accountInitials({ displayName: '', email: '' })).toBe('');
  });
});
