"""
One-time backfill script: imports existing posts from rammcodes_posts.xlsx into Supabase,
mirrors available images into Supabase Storage (post-media), and creates Publication rows
marked as 'imported' (excluded from auto-publish).
"""

import argparse
from pathlib import Path

from scrape_facebook import load_existing_posts
from supabase_sync import SupabaseClient, is_unsupported_media, to_iso_utc


def main() -> None:
    parser = argparse.ArgumentParser(description="Backfill Excel posts into Supabase.")
    parser.add_argument("--excel", default="rammcodes_posts.xlsx", help="Path to Excel file")
    parser.add_argument("--source-slug", default="rammcodes", help="Source page slug")
    parser.add_argument("--skip-images", action="store_true", help="Skip mirroring images to Supabase Storage")
    args = parser.parse_args()

    excel_path = Path(args.excel)
    posts = load_existing_posts(excel_path)
    if not posts:
        print(f"No posts found in {excel_path}")
        return

    sb = SupabaseClient()
    src_pages = sb.select("source_pages", {"slug": f"eq.{args.source_slug}", "select": "id"})
    if not src_pages:
        raise RuntimeError(f"Source page '{args.source_slug}' not found in source_pages")
    source_page_id = src_pages[0]["id"]

    target_pages = sb.select("target_pages", {"select": "id", "limit": "1"})
    target_page_id = target_pages[0]["id"] if target_pages else None

    print(f"Importing {len(posts)} posts from {excel_path} into Supabase...")

    imported_count = 0
    mirrored_ok = 0

    for idx, p in enumerate(posts, start=1):
        fb_post_id = p["post_id"]
        orig_urls = p.get("image_urls") or []
        mirrored_urls: list[str] = []

        if not args.skip_images and orig_urls:
            for img_i, u in enumerate(orig_urls, start=1):
                m_url = sb.mirror_image(u, fb_post_id, img_i)
                if m_url:
                    mirrored_urls.append(m_url)
                    mirrored_ok += 1

        views_raw = p.get("views")
        views_val = int(views_raw) if str(views_raw).isdigit() else None
        ts_raw = p.get("upload_timestamp")
        ts_val = int(ts_raw) if str(ts_raw).isdigit() else None

        source_row = {
            "source_page_id": source_page_id,
            "fb_post_id": fb_post_id,
            "post_url": p.get("post_url") or f"https://www.facebook.com/{fb_post_id}",
            "post_type": p.get("post_type") or "Photo",
            "caption": p.get("caption") or "",
            "original_image_urls": orig_urls,
            "mirrored_image_urls": mirrored_urls,
            "upload_timestamp": ts_val,
            "uploaded_at": to_iso_utc(ts_val),
            "views_count": views_val,
            "likes_count": int(p.get("likes") or 0),
            "comments_count": int(p.get("comments") or 0),
            "shares_count": int(p.get("shares") or 0),
            "metadata": p.get("metadata") or {},
        }

        upserted = sb.upsert("source_posts", source_row, on_conflict="fb_post_id")
        sp_id = upserted[0]["id"]

        pub_row = {
            "source_post_id": sp_id,
            "target_page_id": target_page_id,
            "status": "imported",
            "unsupported_media": is_unsupported_media(source_row["post_type"]),
        }
        sb.insert_ignore("publications", pub_row, on_conflict="source_post_id")
        imported_count += 1

        if idx % 20 == 0 or idx == len(posts):
            print(f"  Progress: {idx}/{len(posts)} posts imported ({mirrored_ok} images mirrored)")

    print(f"Done! Imported {imported_count} posts ({mirrored_ok} images mirrored to Supabase Storage).")


if __name__ == "__main__":
    main()
