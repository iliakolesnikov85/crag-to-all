/** A letter with any combining marks after it, so a decomposed "É" stays whole. */
const LETTER = /\p{L}\p{M}*/u;

interface AccountNames {
  displayName?: string | null;
  email: string | null;
}

/** The first letter in the word, skipping brackets, quotes, digits, and emoji. Empty when it has none. */
function firstLetter(word: string): string {
  return word.match(LETTER)?.[0].toLocaleUpperCase() ?? '';
}

/** The account's name, else its email, else a generic label. */
export function accountLabel(account: AccountNames): string {
  const name = account.displayName?.trim();
  if (name) return name;
  const email = account.email?.trim();
  if (email) return email;
  return 'Signed in';
}

/**
 * Up to two letters for an avatar: from the first and last word of the name
 * that hold a letter, else the first letter of the email. Empty when neither
 * has a letter.
 */
export function accountInitials(account: AccountNames): string {
  const letters = (account.displayName?.trim().split(/\s+/) ?? []).map(firstLetter).filter(Boolean);
  if (letters.length >= 2) return letters[0] + letters[letters.length - 1];
  if (letters.length === 1) return letters[0];
  const local = account.email?.trim().split('@')[0] ?? '';
  return firstLetter(local);
}
