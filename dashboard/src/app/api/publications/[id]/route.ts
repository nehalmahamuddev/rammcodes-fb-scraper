import { NextRequest, NextResponse } from "next/server";
import { getAdminUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const adminUser = await getAdminUser();
  if (!adminUser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const body = await req.json();
  const allowedStatuses = new Set(["imported", "pending_review", "approved", "published", "skipped", "failed"]);

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (typeof body.status === "string" && allowedStatuses.has(body.status)) {
    patch.status = body.status;
  }
  if (body.edited_caption !== undefined) {
    patch.edited_caption = body.edited_caption;
  }
  if (body.scheduled_at !== undefined) {
    patch.scheduled_at = body.scheduled_at;
    if (body.scheduled_at && !body.status) {
      patch.status = "approved";
    }
  }
  if (body.clear_error) {
    patch.error_message = null;
  }

  const sb = await createAdminClient();
  const { data, error } = await sb
    .from("publications")
    .update(patch)
    .eq("id", id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ publication: data });
}
