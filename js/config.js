// Settings that are not code. None of these are secrets: Google and Firebase tie them
// to this site's address and to the rules in firestore.rules, so they can live in this
// public repo. See HANDOFF.md for how to make them.
//
// GOOGLE_CLIENT_ID: the "OAuth client ID" (Web application) of the shop's Google Cloud /
// Firebase project. On its own it turns on backup to Google Drive.
export const GOOGLE_CLIENT_ID = '255284088243-40h26qrmpv39j3p59d4u7akqp34fdu2f.apps.googleusercontent.com';

// FIREBASE: with GOOGLE_CLIENT_ID, turns on sync between phones. From the Firebase
// console: Project settings → General → Your apps → Web app → apiKey and projectId.
// Leave them empty and each phone keeps its own records, as before.
export const FIREBASE = { apiKey: 'AIzaSyDDU37nKa3YQe_AEIjTtXT5klvkX9lXcXk', projectId: 'grocery-billing-c66d0' };
