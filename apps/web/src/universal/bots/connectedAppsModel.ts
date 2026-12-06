import type { UniversalApp, UniversalAppAccount } from "@t3tools/contracts";

export const isAccountActive = (account: UniversalAppAccount): boolean =>
  account.status === "ACTIVE";

/** The accounts of an app that work now. */
export const activeAccountIds = (app: UniversalApp | undefined): ReadonlyArray<string> =>
  (app?.accounts ?? []).filter(isAccountActive).map((account) => account.id);

/** Composio's status, as the person reads it. */
export function accountStatusWords(status: string): string {
  switch (status) {
    case "ACTIVE":
      return "Connected";
    case "INITIATED":
    case "INITIALIZING":
      return "Waiting for sign-in";
    case "EXPIRED":
    case "FAILED":
    case "INACTIVE":
      return "Needs signing in again";
    default:
      return "Status unknown";
  }
}

/** The connected apps a bot can be given: those with at least one working account. */
export const grantableApps = (apps: ReadonlyArray<UniversalApp>): ReadonlyArray<UniversalApp> =>
  apps.filter((app) => app.accounts.some(isAccountActive));
