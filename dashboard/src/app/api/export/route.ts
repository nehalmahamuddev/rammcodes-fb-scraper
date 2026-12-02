import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { getAdminUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET() {
  const adminUser = await getAdminUser();
  if (!adminUser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sb = await createAdminClient();
  const { data: rows, error } = await sb
    .from("source_posts")
    .select("*, source_pages(slug, name), publications(status, edited_caption, scheduled_at, published_at, target_fb_post_id, unsupported_media)")
    .order("upload_timestamp", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const sheetRows = (rows || []).map((row, index) => {
    const pub = Array.isArray(row.publications) ? row.publications[0] : row.publications;
    const srcPage = Array.isArray(row.source_pages) ? row.source_pages[0] : row.source_pages;
    const imgs =
      Array.isArray(row.mirrored_image_urls) && row.mirrored_image_urls.length > 0
        ? row.mirrored_image_urls
        : Array.isArray(row.original_image_urls)
          ? row.original_image_urls
          : [];

    return {
      "#": index + 1,
      "Source Page": srcPage?.name || srcPage?.slug || "",
      "Post ID": row.fb_post_id,
      "Upload Time (UTC)": row.uploaded_at || "",
      "Upload Timestamp (Unix)": row.upload_timestamp || "",
      "Post Type": row.post_type,
      "Publication Status": pub?.status || "pending_review",
      "Target FB Post ID": pub?.target_fb_post_id || "",
      "Published At": pub?.published_at || "",
      "Caption": pub?.edited_caption ?? row.caption ?? "",
      "Image URL(s)": imgs.join("\n"),
      "Views": row.views_count ?? "N/A",
      "Likes / Reactions": row.likes_count ?? 0,
      "Comments": row.comments_count ?? 0,
      "Shares": row.shares_count ?? 0,
      "Post URL": row.post_url,
      "Metadata (JSON)": JSON.stringify(row.metadata || {}),
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(sheetRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Facebook Posts");
  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="facebook_posts_export.xlsx"',
    },
  });
}
