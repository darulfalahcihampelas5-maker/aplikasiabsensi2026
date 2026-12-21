import { supabase } from './supabase';

export interface AppRecordPayload {
  userId: string;
  collectionName: string;
  docId: string;
  data: Record<string, unknown>;
}

/**
 * Save or update a document in Supabase app_records table
 */
export async function saveSupabaseDocument(
  userId: string,
  collectionName: string,
  docId: string,
  data: Record<string, unknown>
): Promise<boolean> {
  try {
    const { error } = await supabase
      .from('app_records')
      .upsert(
        {
          user_id: userId,
          collection_name: collectionName,
          doc_id: docId,
          data: data,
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
 * Get a single document from Supabase app_records table
 */
export async function getSupabaseDocument(
  userId: string,
  collectionName: string,
  docId: string
): Promise<Record<string, unknown> | null> {
  try {
    const { data, error } = await supabase
      .from('app_records')
      .select('data')
      .eq('user_id', userId)
      .eq('collection_name', collectionName)
      .eq('doc_id', docId)
      .maybeSingle();

    if (error || !data) {
      return null;
    }
    return (data.data as Record<string, unknown>) || null;
  } catch (err) {
    console.warn(`Supabase get error [${collectionName}/${docId}]:`, err);
    return null;
  }
}

/**
 * Query all documents in a collection for a user from Supabase
 */
export async function querySupabaseCollection(
  userId: string,
  collectionName: string
): Promise<Array<{ id: string; [key: string]: unknown }>> {
  try {
    const { data, error } = await supabase
      .from('app_records')
      .select('doc_id, data')
      .eq('user_id', userId)
      .eq('collection_name', collectionName);

    if (error || !data) {
      return [];
    }
    return data.map((row) => ({
      id: row.doc_id,
      ...((row.data as Record<string, unknown>) || {})
    }));
  } catch (err) {
    console.warn(`Supabase query collection error [${collectionName}]:`, err);
    return [];
  }
}

/**
 * Delete a document from Supabase app_records table
 */
export async function deleteSupabaseDocument(
  userId: string,
  collectionName: string,
  docId: string
): Promise<boolean> {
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
