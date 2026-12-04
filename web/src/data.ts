import { cleanSearch, LIST_COLUMNS, type CloudBillRow, type CloudListRow } from '@shared/cloud';
import { supabase } from './supabase';

function client() {
  if (!supabase) throw new Error('This site was built without its Supabase settings.');
  return supabase;
}

const friendly = (message: string): Error =>
  new Error(
    /fetch|network/i.test(message)
      ? 'Could not reach the online copy. Check the internet connection and try again.'
      : message,
  );

export async function fetchRole(): Promise<'viewer' | 'sync' | null> {
  const { data, error } = await client().from('app_users').select('role').limit(1);
  if (error) throw friendly(error.message);
  const role = (data as { role: string }[] | null)?.[0]?.role;
  return role === 'viewer' || role === 'sync' ? role : null;
}

export async function fetchBills(opts: {
  date: string;
  query: string;
  limit: number;
}): Promise<{ rows: CloudListRow[]; count: number }> {
  let q = client()
    .from('bills')
    .select(LIST_COLUMNS, { count: 'exact' })
    .order('seq', { ascending: false })
    .range(0, opts.limit - 1);
  if (opts.date) q = q.eq('issued_date', opts.date);
  const text = cleanSearch(opts.query);
  if (text)
    q = q.or(`bill_no.ilike.*${text}*,guest_name.ilike.*${text}*,room_number.ilike.*${text}*`);
  const { data, error, count } = await q;
  if (error) throw friendly(error.message);
  return { rows: (data ?? []) as unknown as CloudListRow[], count: count ?? 0 };
}

export async function fetchBill(billNo: string): Promise<CloudBillRow | null> {
  const { data, error } = await client()
    .from('bills')
    .select('*')
    .eq('bill_no', billNo)
    .maybeSingle();
  if (error) throw friendly(error.message);
  return (data as CloudBillRow | null) ?? null;
}

/** When the hotel PC last copied a bill here (UTC ISO), or '' if never. */
export async function fetchLastCopy(): Promise<string> {
  const { data, error } = await client()
    .from('bills')
    .select('synced_at')
    .order('synced_at', { ascending: false })
    .limit(1);
  if (error) throw friendly(error.message);
  return (data as { synced_at: string }[] | null)?.[0]?.synced_at ?? '';
}
