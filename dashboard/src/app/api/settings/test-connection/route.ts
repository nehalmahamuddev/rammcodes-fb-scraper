import { NextRequest, NextResponse } from "next/server";
import { getAdminUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { testFacebookConnection } from "@/lib/facebook";

export async function POST(req: NextRequest) {
  const adminUser = await getAdminUser();
  if (!adminUser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const sb = await createAdminClient();

  const { data: targetPage } = await sb
    .from("target_pages")
    .select("*")
    .limit(1)
    .single();

  const pageId = String(body.page_id || targetPage?.page_id || "").trim();
  const incomingToken = String(body.access_token || "").trim();
  const token =
    incomingToken && !incomingToken.startsWith("••")
      ? incomingToken
      : targetPage?.access_token || "";

  const result = await testFacebookConnection(pageId, token);

  if (targetPage) {
    await sb
      .from("target_pages")
      .update({
        token_status: result.status,
        token_checked_at: new Date().toISOString(),
        ...(result.pageName ? { name: result.pageName } : {}),
        ...(incomingToken && !incomingToken.startsWith("••") ? { access_token: incomingToken } : {}),
      })
      .eq("id", targetPage.id);
  }

  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
