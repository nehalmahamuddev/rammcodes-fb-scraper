import { requireAdminPage } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import DashboardClient, { PostItem } from "@/components/DashboardClient";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  await requireAdminPage();
  const sb = await createAdminClient();

  const [{ data: posts }, { data: settings }, { data: targetPage }] = await Promise.all([
    sb
      .from("source_posts")
      .select(
        "id, fb_post_id, post_url, post_type, caption, original_image_urls, mirrored_image_urls, upload_timestamp, uploaded_at, views_count, likes_count, comments_count, shares_count, source_pages(name, slug), publications(id, status, unsupported_media, edited_caption, scheduled_at, published_at, target_fb_post_id, error_message)"
      )
      .order("upload_timestamp", { ascending: false }),
    sb.from("app_settings").select("*").eq("id", 1).single(),
    sb.from("target_pages").select("id, page_id, name, token_status").limit(1).single(),
  ]);

  const formatted: PostItem[] = (posts || []).map((row) => {
    const pub = Array.isArray(row.publications) ? row.publications[0] : row.publications;
    const sp = Array.isArray(row.source_pages) ? row.source_pages[0] : row.source_pages;
    return {
      id: row.id,
      fb_post_id: row.fb_post_id,
      post_url: row.post_url,
      post_type: row.post_type,
      caption: row.caption,
      original_image_urls: Array.isArray(row.original_image_urls) ? row.original_image_urls : [],
      mirrored_image_urls: Array.isArray(row.mirrored_image_urls) ? row.mirrored_image_urls : [],
      upload_timestamp: row.upload_timestamp,
      uploaded_at: row.uploaded_at,
      views_count: row.views_count,
      likes_count: row.likes_count || 0,
      comments_count: row.comments_count || 0,
      shares_count: row.shares_count || 0,
      source_page: sp || null,
      publication: pub || {
        id: "",
        status: "pending_review",
        unsupported_media: false,
        edited_caption: null,
        scheduled_at: null,
        published_at: null,
        target_fb_post_id: null,
        error_message: null,
      },
    };
  });

  return (
    <DashboardClient
      initialPosts={formatted}
      initialAutoPublish={Boolean(settings?.auto_publish)}
      targetPageName={targetPage?.name || "Ntech Solutions"}
      targetTokenStatus={targetPage?.token_status || "unverified"}
    />
  );
}
