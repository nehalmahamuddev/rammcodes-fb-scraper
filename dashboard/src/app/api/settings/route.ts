import { NextRequest, NextResponse } from "next/server";
import { getAdminUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function PATCH(req: NextRequest) {
  const adminUser = await getAdminUser();
  if (!adminUser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const sb = await createAdminClient();

  if (body.app_settings) {
    const s = body.app_settings;
    const { error } = await sb
      .from("app_settings")
      .update({
        auto_publish: Boolean(s.auto_publish),
        caption_template_enabled: Boolean(s.caption_template_enabled),
        caption_prefix: String(s.caption_prefix || ""),
        caption_footer: String(s.caption_footer || ""),
        updated_at: new Date().toISOString(),
      })
      .eq("id", 1);
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  }

  if (body.target_page) {
    const t = body.target_page;
    const patch: Record<string, unknown> = {
      page_id: String(t.page_id || "").trim(),
      name: String(t.name || "").trim(),
      updated_at: new Date().toISOString(),
    };
    if (typeof t.access_token === "string" && t.access_token.trim() && !t.access_token.startsWith("••")) {
      patch.access_token = t.access_token.trim();
      patch.token_status = "unverified";
    }
    const { error } = await sb.from("target_pages").update(patch).eq("id", t.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true });
}

export async function POST(req: NextRequest) {
  const adminUser = await getAdminUser();
  if (!adminUser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const url = String(body.url || "").trim();
  const name = String(body.name || "").trim();
  if (!url || !name) {
    return NextResponse.json({ error: "Name and Facebook URL are required" }, { status: 400 });
  }

  const slug =
    String(body.slug || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "") ||
    url.replace(/\/+$/, "").split("/").pop()?.toLowerCase() ||
    `page-${Date.now()}`;

  const sb = await createAdminClient();
  const { data, error } = await sb
    .from("source_pages")
    .insert({ slug, name, url, is_active: true })
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ source_page: data });
}

export async function PUT(req: NextRequest) {
  const adminUser = await getAdminUser();
  if (!adminUser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const sb = await createAdminClient();
  const { data, error } = await sb
    .from("source_pages")
    .update({ is_active: Boolean(body.is_active) })
    .eq("id", body.id)
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ source_page: data });
}
