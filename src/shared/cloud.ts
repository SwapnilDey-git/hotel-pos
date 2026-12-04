/**
 * Sharing the data with the website (Supabase). See oplog.ts for how the PC and the website
 * stay in step, and main/cloud/sync.ts for the PC side.
 */
export type CloudSyncState = 'off' | 'syncing' | 'synced' | 'waiting' | 'error';

export interface CloudStatus {
  state: CloudSyncState;
  /** Project URL and sign-in email when connected; empty when off. */
  url: string;
  email: string;
  /** Changes made on this PC not yet sent. */
  pending: number;
  /** When the last copy finished (hotel local time), or ''. */
  lastSyncedAt: string;
  message: string;
}

export interface CloudConnectInput {
  url: string;
  publishableKey: string;
  email: string;
  password: string;
}

/** Normalise and check what the owner typed in Settings. Returns an error sentence or ''. */
export function checkConnectInput(input: CloudConnectInput): {
  value: CloudConnectInput;
  error: string;
} {
  const value: CloudConnectInput = {
    url: input.url.trim().replace(/\/+$/, ''),
    publishableKey: input.publishableKey.trim(),
    email: input.email.trim(),
    password: input.password,
  };
  let error = '';
  const hosted = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(value.url);
  // Supabase's own local development server (supabase start) runs on plain http.
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(value.url);
  if (!hosted && !local) error = 'The project URL should look like https://abcd1234.supabase.co';
  else if (value.publishableKey.length < 20) error = 'Paste the publishable (or anon) key.';
  else if (!/^[^\s@]+@[^\s@]+$/.test(value.email)) error = 'Enter the sign-in email.';
  else if (value.password.length === 0) error = 'Enter the password.';
  return { value, error };
}
