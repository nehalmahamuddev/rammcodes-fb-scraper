"""
30-minute automation entrypoint for GitHub Actions (and manual runs).
1. Reads active Source Pages, Target Page config, and App Settings from Supabase.
2. Scrapes recent posts for each active Source Page.
3. Mirrors new post images into Supabase Storage (post-media).
4. Upserts source_posts (refreshing engagement metrics) and creates publications.
5. Publishes any 'approved' posts (auto-published or scheduled_at <= now) to the Target Page.
"""

import argparse
import os
from datetime import datetime, timezone

from scrape_facebook import scrape_facebook_page
from supabase_sync import (
    SupabaseClient,
    apply_caption_template,
    is_unsupported_media,
    publish_to_facebook_page,
    to_iso_utc,
)


def main() -> None:
    parser = argparse.ArgumentParser(description="Scrape active Facebook source pages into Supabase and publish due posts.")
    parser.add_argument("--limit", type=int, default=15, help="Recent posts to check per source page (default: 15)")
    parser.add_argument("--headless", action="store_true", default=True, help="Run Playwright headless (default: True)")
    args = parser.parse_args()

    sb = SupabaseClient()

    source_pages = sb.select("source_pages", {"is_active": "eq.true", "select": "*"})
    if not source_pages:
        print("No active source pages found in Supabase.")
        return

    settings_rows = sb.select("app_settings", {"id": "eq.1", "select": "*"})
    settings = settings_rows[0] if settings_rows else {"auto_publish": False, "caption_template_enabled": False}

    target_rows = sb.select("target_pages", {"select": "*", "limit": "1"})
    target_page = target_rows[0] if target_rows else None
    target_page_id = target_page["id"] if target_page else None

    fb_email = os.environ.get("FB_EMAIL", "")
    fb_password = os.environ.get("FB_PASSWORD", "")

    total_new = 0
    total_updated = 0

    for sp_cfg in source_pages:
        print(f"\n=== Checking Source Page: {sp_cfg['name']} ({sp_cfg['url']}) ===")
        scraped = scrape_facebook_page(
            url=sp_cfg["url"],
            limit=args.limit,
            headless=args.headless,
            email=fb_email,
            password=fb_password,
        )

        if not scraped:
            print(f"[warn] No posts captured for {sp_cfg['slug']}.")
            continue

        fb_ids = [p["post_id"] for p in scraped]
        in_clause = "(" + ",".join(fb_ids) + ")"
        existing_rows = sb.select(
            "source_posts",
            {"fb_post_id": f"in.{in_clause}", "select": "id,fb_post_id,mirrored_image_urls"},
        )
        existing_by_fb = {r["fb_post_id"]: r for r in existing_rows}

        for p in scraped:
            pid = p["post_id"]
            views_raw = p.get("views")
            views_val = int(views_raw) if str(views_raw).isdigit() else None
            ts_raw = p.get("upload_timestamp")
            ts_val = int(ts_raw) if str(ts_raw).isdigit() else None
            orig_urls = p.get("image_urls") or []

            if pid in existing_by_fb:
                existing = existing_by_fb[pid]
                mirrored = existing.get("mirrored_image_urls") or []
                if not mirrored and orig_urls:
                    mirrored = [u for u in (sb.mirror_image(img, pid, i) for i, img in enumerate(orig_urls, 1)) if u]

                sb.update(
                    "source_posts",
                    {
                        "views_count": views_val,
                        "likes_count": int(p.get("likes") or 0),
                        "comments_count": int(p.get("comments") or 0),
                        "shares_count": int(p.get("shares") or 0),
                        "mirrored_image_urls": mirrored,
                        "updated_at": datetime.now(timezone.utc).isoformat(),
                    },
                    {"id": f"eq.{existing['id']}"},
                )
                total_updated += 1
            else:
                mirrored = [u for u in (sb.mirror_image(img, pid, i) for i, img in enumerate(orig_urls, 1)) if u]
                source_row = {
                    "source_page_id": sp_cfg["id"],
                    "fb_post_id": pid,
                    "post_url": p.get("post_url") or f"https://www.facebook.com/{pid}",
                    "post_type": p.get("post_type") or "Photo",
                    "caption": p.get("caption") or "",
                    "original_image_urls": orig_urls,
                    "mirrored_image_urls": mirrored,
                    "upload_timestamp": ts_val,
                    "uploaded_at": to_iso_utc(ts_val),
                    "views_count": views_val,
                    "likes_count": int(p.get("likes") or 0),
                    "comments_count": int(p.get("comments") or 0),
                    "shares_count": int(p.get("shares") or 0),
                    "metadata": p.get("metadata") or {},
                }
                inserted = sb.upsert("source_posts", source_row, on_conflict="fb_post_id")
                sp_id = inserted[0]["id"]
                unsupported = is_unsupported_media(source_row["post_type"])
                initial_status = "approved" if (settings.get("auto_publish") and not unsupported) else "pending_review"

                sb.insert_ignore(
                    "publications",
                    {
                        "source_post_id": sp_id,
                        "target_page_id": target_page_id,
                        "status": initial_status,
                        "unsupported_media": unsupported,
                    },
                    on_conflict="source_post_id",
                )
                total_new += 1

        sb.update(
            "source_pages",
            {"last_scraped_at": datetime.now(timezone.utc).isoformat()},
            {"id": f"eq.{sp_cfg['id']}"},
        )

    print(f"\nSync summary: {total_new} new post(s), {total_updated} metric update(s).")

    # Step 2: Publish any approved / due scheduled posts
    due_pubs = sb.select(
        "publications",
        {
            "status": "eq.approved",
            "select": "*,source_posts(*)",
            "order": "created_at.asc",
        },
    )
    now_iso = datetime.now(timezone.utc).isoformat()
    due_pubs = [
        pub for pub in due_pubs
        if not pub.get("scheduled_at") or pub["scheduled_at"] <= now_iso
    ]

    if not due_pubs:
        print("No approved or scheduled posts due for publishing.")
        return

    if not target_page or not target_page.get("access_token"):
        print("[warn] Due posts found, but Target Page access_token is not configured in Supabase Settings.")
        return

    for pub in due_pubs:
        sp = pub.get("source_posts") or {}
        raw_caption = pub.get("edited_caption") if pub.get("edited_caption") is not None else (sp.get("caption") or "")
        final_caption = raw_caption if pub.get("edited_caption") is not None else apply_caption_template(raw_caption, settings)
        imgs = sp.get("mirrored_image_urls") or sp.get("original_image_urls") or []
        post_type = sp.get("post_type") or "Photo"

        try:
            target_fb_id = publish_to_facebook_page(
                page_id=target_page["page_id"],
                access_token=target_page["access_token"],
                caption=final_caption,
                image_urls=imgs,
                post_type=post_type,
            )
            sb.update(
                "publications",
                {
                    "status": "published",
                    "published_at": datetime.now(timezone.utc).isoformat(),
                    "target_fb_post_id": target_fb_id,
                    "error_message": None,
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                },
                {"id": f"eq.{pub['id']}"},
            )
            print(f"[+] Published post {sp.get('fb_post_id')} -> target FB ID {target_fb_id}")
        except Exception as exc:
            sb.update(
                "publications",
                {
                    "status": "failed",
                    "error_message": str(exc)[:500],
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                },
                {"id": f"eq.{pub['id']}"},
            )
            print(f"[!] Failed to publish {sp.get('fb_post_id')}: {exc}")


if __name__ == "__main__":
    main()
