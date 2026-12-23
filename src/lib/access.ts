/** true = no sign-in anywhere: anyone with the link can open the app. Set to false and redeploy to bring sign-in back. */
export const OPEN_ACCESS = false;

/** When the app is open, these work only on your own computer (localhost): who gets email, and which accounts are connected. */
export const LOCAL_ONLY = ["/api/settings", "/api/demo", "/api/google", "/api/zoho", "/api/hubspot"];
