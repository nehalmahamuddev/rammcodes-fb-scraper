import { NextRequest, NextResponse } from "next/server";
import { getAdminUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { applyCaptionTemplate, publishToFacebookPage } from "@/lib/facebook";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const adminUser = await getAdminUser();
  if (!adminUser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const body = await req.json().catch(() => ({}));
  const sb = await createAdminClient();

  const { data: pub, error: pubErr } = await sb
    .from("publications")
    .select("*, source_posts(*)")
    .eq("id", id)
    .single();

  if (pubErr || !pub) {
    return NextResponse.json({ error: pubErr?.message || "Publication not found" }, { status: 404 });
  }

  const { data: targetPage } = await sb
    .from("target_pages")
    .select("*")
    .limit(1)
    .single();

  if (!targetPage || !targetPage.access_token) {
    return NextResponse.json(
      { error: "Target Page Access Token is not configured. Open Settings to add it." },
      { status: 400 }
    );
  }

  const { data: settings } = await sb.from("app_settings").select("*").eq("id", 1).single();
  const sp = pub.source_posts;

  const captionInput =
    typeof body.edited_caption === "string"
      ? body.edited_caption
      : pub.edited_caption !== null
        ? pub.edited_caption
        : applyCaptionTemplate(sp.caption || "", settings || {});

  const imageUrls: string[] =
    Array.isArray(sp.mirrored_image_urls) && sp.mirrored_image_urls.length > 0
      ? sp.mirrored_image_urls
      : Array.isArray(sp.original_image_urls)
        ? sp.original_image_urls
        : [];

  try {
    const targetFbPostId = await publishToFacebookPage({
      pageId: targetPage.page_id,
      accessToken: targetPage.access_token,
      caption: captionInput,
      imageUrls,
      postType: sp.post_type || "Photo",
    });

    const { data: updated, error: upErr } = await sb
      .from("publications")
      .update({
        status: "published",
        edited_caption: captionInput,
        target_page_id: targetPage.id,
        target_fb_post_id: targetFbPostId,
        published_at: new Date().toISOString(),
        scheduled_at: null,
        error_message: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .select("*")
      .single();

    if (upErr) throw new Error(upErr.message);
    return NextResponse.json({ publication: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to publish post";
    await sb
      .from("publications")
      .update({
        status: "failed",
        edited_caption: captionInput,
        error_message: message.slice(0, 500),
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);

    return NextResponse.json({ error: message }, { status: 400 });
  }
}
