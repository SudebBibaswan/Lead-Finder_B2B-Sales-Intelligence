/** true = anyone with the link can open the app without signing in. Set to false and redeploy to require sign-in again. */
export const OPEN_ACCESS = false;

/** Still need a signed-in owner when the app is open: who gets email, and which accounts are connected. */
export const OWNER_ONLY = ["/api/settings", "/api/demo", "/api/google", "/api/zoho", "/api/hubspot"];
