import { requireAdminPage } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import SettingsClient from "@/components/SettingsClient";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  await requireAdminPage();
  const sb = await createAdminClient();

  const [{ data: targetPage }, { data: appSettings }, { data: sources }] = await Promise.all([
    sb.from("target_pages").select("*").limit(1).single(),
    sb.from("app_settings").select("*").eq("id", 1).single(),
    sb.from("source_pages").select("*").order("created_at", { ascending: true }),
  ]);

  return (
    <SettingsClient
      targetPage={{
        id: targetPage?.id || "",
        page_id: targetPage?.page_id || "102482225840240",
        name: targetPage?.name || "Ntech Solutions",
        has_token: Boolean(targetPage?.access_token),
        token_status: targetPage?.token_status || "unverified",
        token_checked_at: targetPage?.token_checked_at || null,
      }}
      appSettings={{
        auto_publish: Boolean(appSettings?.auto_publish),
        caption_template_enabled: Boolean(appSettings?.caption_template_enabled),
        caption_prefix: appSettings?.caption_prefix || "",
        caption_footer: appSettings?.caption_footer || "",
      }}
      initialSources={sources || []}
    />
  );
}
