/**
 * Existing application records can be reused by an exact provider ID.
 * Legacy records with generated IDs require a verified matching email claim
 * from the authenticated identity provider, not a client-supplied email.
 */
export function canUseApplicationAccount(
  account: { id: string; email: string; active: boolean },
  identity: { id: string; email: string; emailVerified?: boolean | null },
): boolean {
  return account.active && (
    account.id === identity.id ||
    (identity.emailVerified === true && account.email === identity.email)
  );
}
