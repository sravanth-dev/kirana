// Settings that are not code.
//
// GOOGLE_CLIENT_ID turns on backup to Google Drive. It is the "OAuth client ID" of a
// Google Cloud project (see HANDOFF.md, "Google Drive backup"). It is not a secret:
// Google ties it to this site's address, so it can live in this public repo.
// Leave it empty to hide the Drive buttons; file backup keeps working either way.
export const GOOGLE_CLIENT_ID = '';
