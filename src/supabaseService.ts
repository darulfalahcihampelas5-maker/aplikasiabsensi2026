import { supabase } from './supabase';

export interface AppRecordPayload {
  userId: string;
  collectionName: string;
  docId: string;
  data: Record<string, unknown>;
}

const BATCH_CHUNK_SIZE = 200;
const PAGE_SIZE = 1000;

/**
 * Strip undefined values so JSONB upserts match Firestore semantics cleanly
 */
function sanitizeJsonObject(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined) continue;
    // Skip Firestore FieldValue sentinel objects (e.g. deleteField()) if any leak through
    if (v && typeof v === 'object' && !Array.isArray(v) && '_methodName' in (v as Record<string, unknown>)) {
      continue;
    }
    out[k] = v;
  }
  return out;
}

/**
 * Check if Supabase app_records table is reachable and accessible
 */
export async function checkSupabaseConnection(): Promise<{ ok: boolean; error?: string }> {
  try {
    const { error } = await supabase
      .from('app_records')
      .select('doc_id')
      .limit(1);
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Save or replace a document in Supabase app_records table
 */
export async function saveSupabaseDocument(
  userId: string,
  collectionName: string,
  docId: string,
  data: Record<string, unknown>
): Promise<boolean> {
  if (!userId || !collectionName || !docId) return false;
  try {
    const { error } = await supabase
      .from('app_records')
      .upsert(
        {
          user_id: userId,
          collection_name: collectionName,
          doc_id: docId,
          data: sanitizeJsonObject(data),
          updated_at: new Date().toISOString()
        },
        { onConflict: 'user_id,collection_name,doc_id' }
      );

    if (error) {
      console.warn(`Supabase save error [${collectionName}/${docId}]:`, error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`Supabase save exception [${collectionName}/${docId}]:`, err);
    return false;
  }
}

/**
 * Merge partial fields into an existing document in Supabase (equivalent to Firestore setDoc(..., { merge: true }))
 */
export async function mergeSupabaseDocument(
  userId: string,
  collectionName: string,
  docId: string,
  partialData: Record<string, unknown>
): Promise<boolean> {
  if (!userId || !collectionName || !docId) return false;
  try {
    const existing = (await getSupabaseDocument(userId, collectionName, docId)) || {};
    const cleanPartial = sanitizeJsonObject(partialData);

    const merged: Record<string, unknown> = {
      ...existing,
      ...cleanPartial
    };

    // Deep-merge nested profileData if both sides are plain objects
    if (
      existing.profileData &&
      typeof existing.profileData === 'object' &&
      !Array.isArray(existing.profileData) &&
      cleanPartial.profileData &&
      typeof cleanPartial.profileData === 'object' &&
      !Array.isArray(cleanPartial.profileData)
    ) {
      merged.profileData = {
        ...(existing.profileData as Record<string, unknown>),
        ...(cleanPartial.profileData as Record<string, unknown>)
      };
    }

    // Remove keys explicitly set to null? Keep explicit nulls (consistent with Firestore)
    return await saveSupabaseDocument(userId, collectionName, docId, merged);
  } catch (err) {
    console.warn(`Supabase merge exception [${collectionName}/${docId}]:`, err);
    return false;
  }
}

/**
 * Save multiple documents to Supabase in chunks (for Excel import, bulk edits, migrations)
 */
export async function saveSupabaseDocumentsBatch(
  items: AppRecordPayload[]
): Promise<{ success: boolean; count: number; error?: string }> {
  const validItems = items.filter((it) => it.userId && it.collectionName && it.docId);
  if (validItems.length === 0) {
    return { success: true, count: 0 };
  }

  let savedCount = 0;
  try {
    for (let i = 0; i < validItems.length; i += BATCH_CHUNK_SIZE) {
      const chunk = validItems.slice(i, i + BATCH_CHUNK_SIZE).map((it) => ({
        user_id: it.userId,
        collection_name: it.collectionName,
        doc_id: it.docId,
        data: sanitizeJsonObject(it.data),
        updated_at: new Date().toISOString()
      }));

      const { error } = await supabase
        .from('app_records')
        .upsert(chunk, { onConflict: 'user_id,collection_name,doc_id' });

      if (error) {
        console.warn('Supabase batch upsert error:', error.message);
        return { success: false, count: savedCount, error: error.message };
      }
      savedCount += chunk.length;
    }
    return { success: true, count: savedCount };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('Supabase batch upsert exception:', msg);
    return { success: false, count: savedCount, error: msg };
  }
}

/**
 * Get a single document from Supabase app_records table
 */
export async function getSupabaseDocument(
  userId: string,
  collectionName: string,
  docId: string
): Promise<Record<string, unknown> | null> {
  if (!userId || !collectionName || !docId) return null;
  try {
    const { data, error } = await supabase
      .from('app_records')
      .select('data')
      .eq('user_id', userId)
      .eq('collection_name', collectionName)
      .eq('doc_id', docId)
      .maybeSingle();

    if (error) {
      console.warn(`Supabase get error [${collectionName}/${docId}]:`, error.message);
      return null;
    }
    if (!data) return null;
    return (data.data as Record<string, unknown>) || null;
  } catch (err) {
    console.warn(`Supabase get exception [${collectionName}/${docId}]:`, err);
    return null;
  }
}

/**
 * Lightweight check for a single document's updated_at timestamp (~30 bytes egress instead of downloading full JSONB/base64).
 */
export async function getSupabaseUpdatedAt(
  userId: string,
  collectionName: string,
  docId: string
): Promise<string | null> {
  if (!userId || !collectionName || !docId) return null;
  try {
    const { data, error } = await supabase
      .from('app_records')
      .select('updated_at')
      .eq('user_id', userId)
      .eq('collection_name', collectionName)
      .eq('doc_id', docId)
      .maybeSingle();

    if (error || !data) return null;
    return data.updated_at ? String(data.updated_at) : null;
  } catch {
    return null;
  }
}

/**
 * Lightweight collection change check (~50 bytes egress).
 * Returns row count + latest updated_at so clients skip re-downloading unchanged collections.
 */
export async function getSupabaseCollectionSignature(
  userId: string,
  collectionName: string
): Promise<string | null> {
  if (!userId || !collectionName) return null;
  try {
    const [countRes, latestRes] = await Promise.all([
      supabase
        .from('app_records')
        .select('doc_id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('collection_name', collectionName),
      supabase
        .from('app_records')
        .select('updated_at')
        .eq('user_id', userId)
        .eq('collection_name', collectionName)
        .order('updated_at', { ascending: false })
        .limit(1)
    ]);

    if (countRes.error || latestRes.error) return null;
    const count = countRes.count ?? 0;
    const latest = latestRes.data?.[0]?.updated_at ? String(latestRes.data[0].updated_at) : '';
    return `${count}|${latest}`;
  } catch {
    return null;
  }
}

export function getCachedSyncSignature(key: string): string | null {
  try {
    return localStorage.getItem(`kaguci_supa_sig_${key}`);
  } catch {
    return null;
  }
}

export function setCachedSyncSignature(key: string, signature: string): void {
  try {
    localStorage.setItem(`kaguci_supa_sig_${key}`, signature);
  } catch {
    // ignore storage quota errors
  }
}

export function hasFirestoreBackfillDone(key: string): boolean {
  try {
    return localStorage.getItem(`kaguci_fb_backfill_${key}`) === '1';
  } catch {
    return false;
  }
}

export function markFirestoreBackfillDone(key: string): void {
  try {
    localStorage.setItem(`kaguci_fb_backfill_${key}`, '1');
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Query all documents in a collection for a user from Supabase (paginated to bypass 1000-row cap)
 */
export async function querySupabaseCollection(
  userId: string,
  collectionName: string
): Promise<Array<{ id: string; [key: string]: unknown }>> {
  if (!userId || !collectionName) return [];
  const results: Array<{ id: string; [key: string]: unknown }> = [];
  let offset = 0;

  try {
    while (true) {
      const { data, error } = await supabase
        .from('app_records')
        .select('doc_id, data')
        .eq('user_id', userId)
        .eq('collection_name', collectionName)
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) {
        console.warn(`Supabase query collection error [${collectionName}]:`, error.message);
        break;
      }
      if (!data || data.length === 0) break;

      for (const row of data) {
        results.push({
          id: row.doc_id,
          ...((row.data as Record<string, unknown>) || {})
        });
      }

      if (data.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }
    return results;
  } catch (err) {
    console.warn(`Supabase query collection exception [${collectionName}]:`, err);
    return results;
  }
}

/**
 * Delete a single document from Supabase app_records table
 */
export async function deleteSupabaseDocument(
  userId: string,
  collectionName: string,
  docId: string
): Promise<boolean> {
  if (!userId || !collectionName || !docId) return false;
  try {
    const { error } = await supabase
      .from('app_records')
      .delete()
      .eq('user_id', userId)
      .eq('collection_name', collectionName)
      .eq('doc_id', docId);

    if (error) {
      console.warn(`Supabase delete error [${collectionName}/${docId}]:`, error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`Supabase delete exception [${collectionName}/${docId}]:`, err);
    return false;
  }
}

/**
 * Delete multiple documents from Supabase in chunks
 */
export async function deleteSupabaseDocumentsBatch(
  userId: string,
  collectionName: string,
  docIds: string[]
): Promise<boolean> {
  const validIds = docIds.filter(Boolean);
  if (!userId || !collectionName || validIds.length === 0) return true;
  try {
    for (let i = 0; i < validIds.length; i += BATCH_CHUNK_SIZE) {
      const chunk = validIds.slice(i, i + BATCH_CHUNK_SIZE);
      const { error } = await supabase
        .from('app_records')
        .delete()
        .eq('user_id', userId)
        .eq('collection_name', collectionName)
        .in('doc_id', chunk);

      if (error) {
        console.warn(`Supabase batch delete error [${collectionName}]:`, error.message);
        return false;
      }
    }
    return true;
  } catch (err) {
    console.warn(`Supabase batch delete exception [${collectionName}]:`, err);
    return false;
  }
}

/**
 * Delete all documents in a collection for a specific user
 */
export async function deleteSupabaseCollection(
  userId: string,
  collectionName: string
): Promise<boolean> {
  if (!userId || !collectionName) return false;
  try {
    const { error } = await supabase
      .from('app_records')
      .delete()
      .eq('user_id', userId)
      .eq('collection_name', collectionName);

    if (error) {
      console.warn(`Supabase delete collection error [${collectionName}]:`, error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`Supabase delete collection exception [${collectionName}]:`, err);
    return false;
  }
}

/**
 * Helper to fetch all records of a collection across users (only used for admin fallback / diagnostics)
 */
export async function querySupabaseCollectionGlobal(
  collectionName: string
): Promise<Array<{ userId: string; id: string; [key: string]: unknown }>> {
  if (!collectionName) return [];
  const results: Array<{ userId: string; id: string; [key: string]: unknown }> = [];
  let offset = 0;

  try {
    while (true) {
      const { data, error } = await supabase
        .from('app_records')
        .select('user_id, doc_id, data')
        .eq('collection_name', collectionName)
        .range(offset, offset + PAGE_SIZE - 1);

      if (error || !data || data.length === 0) break;

      for (const row of data) {
        results.push({
          userId: row.user_id,
          id: row.doc_id,
          ...((row.data as Record<string, unknown>) || {})
        });
      }

      if (data.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }
    return results;
  } catch {
    return results;
  }
}
