import { checkDatabaseHealth } from "./database-health.service.js";
import { checkSupabaseHealth } from "../supabase/supabase-health.service.js";

export async function checkApiDependencies() {
  const [database, supabase] = await Promise.all([
    checkDatabaseHealth(),
    checkSupabaseHealth(),
  ]);
  return { database, supabase };
}
