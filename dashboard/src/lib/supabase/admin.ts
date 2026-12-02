import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "./server";

export async function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && serviceKey) {
    return createSupabaseClient(url, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  // Fallback to authenticated admin SSR client (protected by RLS is_admin_user())
  return await createClient();
}
