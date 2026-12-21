import { createClient } from '@supabase/supabase-js';

let rawUrl = String(
  import.meta.env.VITE_SUPABASE_URL || 'https://gljlxzhxntthxtizyhro.supabase.co'
).trim();

if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
  rawUrl = 'https://gljlxzhxntthxtizyhro.supabase.co';
}

// Clean any trailing /rest/v1/ or trailing slashes
rawUrl = rawUrl.replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '');

const supabaseUrl = rawUrl || 'https://gljlxzhxntthxtizyhro.supabase.co';
const supabaseAnonKey = String(
  import.meta.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imdsamx4emh4bnR0aHh0aXp5aHJvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc4MDU3ODUsImV4cCI6MjExMzM4MTc4NX0.x2v3NAgafy4IZ7a-zn9pkbf_kLo-3iwNAmLBU5hroy4'
).trim();

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true
  }
});
