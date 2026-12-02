"""
Facebook Page Post Scraper & Excel Exporter
Scrapes recent posts from a Facebook page (default: https://www.facebook.com/rammcodes)
using Playwright (intercepting GraphQL & SSR JSON responses) and exports them to Excel.

Usage:
    python scrape_facebook.py
    python scrape_facebook.py --url https://www.facebook.com/rammcodes --limit 100 --output rammcodes_posts.xlsx
    python scrape_facebook.py --headless --limit 10
    python scrape_facebook.py --download-images
"""

import argparse
import json
import os
import re
import time
from datetime import datetime
from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from playwright.sync_api import Page, Response, sync_playwright
import requests


def find_stories(obj: Any, out: list[dict]) -> None:
    """Recursively find all Facebook GraphQL Story objects with a post_id."""
    if isinstance(obj, dict):
        if obj.get("__typename") == "Story" and obj.get("post_id"):
            out.append(obj)
        for v in obj.values():
            find_stories(v, out)
    elif isinstance(obj, list):
        for item in obj:
            find_stories(item, out)


def deep_find_first(obj: Any, key_names: set[str]) -> Any:
    """Recursively search for the first non-None scalar/dict value matching any key in key_names."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k in key_names and v is not None:
                return v
        for v in obj.values():
            res = deep_find_first(v, key_names)
            if res is not None:
                return res
    elif isinstance(obj, list):
        for item in obj:
            res = deep_find_first(item, key_names)
            if res is not None:
                return res
    return None


def parse_count(val: Any) -> int | str:
    """Normalize numeric or formatted count strings like '1.2K' or 13."""
    if val is None:
        return 0
    if isinstance(val, (int, float)):
        return int(val)
    if isinstance(val, dict) and "count" in val:
        return parse_count(val["count"])
    if isinstance(val, str):
        s = val.strip().upper().replace(",", "")
        if not s:
            return 0
        m = re.match(r"^([\d.]+)\s*([KMB])?$", s)
        if m:
            num = float(m.group(1))
            mult = {"K": 1_000, "M": 1_000_000, "B": 1_000_000_000}.get(m.group(2) or "", 1)
            return int(num * mult)
        return val
    return 0


def extract_story_data(story: dict) -> dict | None:
    """Extract structured post fields from a raw Facebook GraphQL Story object."""
    post_id = str(story.get("post_id", "")).strip()
    if not post_id:
        return None

    # Upload time
    creation_ts = story.get("creation_time")
    if isinstance(creation_ts, (int, float)) and creation_ts > 0:
        upload_time_str = datetime.fromtimestamp(creation_ts).strftime("%Y-%m-%d %H:%M:%S")
    else:
        creation_ts = ""
        upload_time_str = ""

    # Caption
    caption = ""
    msg = story.get("message")
    if isinstance(msg, dict) and msg.get("text"):
        caption = msg["text"]
    if not caption:
        cs_msg = (
            story.get("comet_sections", {})
            .get("content", {})
            .get("story", {})
            .get("message")
        )
        if isinstance(cs_msg, dict) and cs_msg.get("text"):
            caption = cs_msg["text"]
    if not caption:
        # Fallback: search attached_story or comet_sections.content
        found_msg = deep_find_first(story.get("comet_sections", {}).get("content", {}), {"message"})
        if isinstance(found_msg, dict) and found_msg.get("text"):
            caption = found_msg["text"]

    # Post URL & Author
    permalink_url = story.get("permalink_url") or f"https://www.facebook.com/{post_id}"
    actors = story.get("actors") or []
    author_name = actors[0].get("name", "") if actors and isinstance(actors[0], dict) else ""
    author_id = actors[0].get("id", "") if actors and isinstance(actors[0], dict) else ""

    # Engagement counts from comet_sections.feedback
    fb_section = story.get("comet_sections", {}).get("feedback", {})
    ufi_fb = (
        fb_section.get("story", {})
        .get("story_ufi_container", {})
        .get("story", {})
        .get("feedback_context", {})
        .get("feedback_target_with_context", {})
        .get("comet_ufi_summary_and_actions_renderer", {})
        .get("feedback", {})
    )
    if not ufi_fb:
        ufi_fb = deep_find_first(fb_section, {"reaction_count"}) and fb_section or {}

    # Likes / Reactions
    reaction_obj = deep_find_first(fb_section, {"reaction_count"})
    likes = parse_count(reaction_obj) if reaction_obj is not None else 0
    if likes == 0:
        i18n_react = deep_find_first(fb_section, {"i18n_reaction_count"})
        if i18n_react:
            likes = parse_count(i18n_react)

    # Top reactions breakdown
    top_reactions_raw = deep_find_first(fb_section, {"top_reactions"})
    reactions_breakdown = []
    if isinstance(top_reactions_raw, dict):
        for edge in top_reactions_raw.get("edges", []):
            node = edge.get("node", {})
            r_name = node.get("localized_name") or node.get("reaction_type") or ""
            r_count = edge.get("reaction_count", 0)
            if r_name:
                reactions_breakdown.append(f"{r_name}: {r_count}")

    # Comments
    comments_obj = deep_find_first(fb_section, {"comments_count_summary_renderer"})
    comments = 0
    if isinstance(comments_obj, dict):
        total = deep_find_first(comments_obj, {"total_count"})
        if total is not None:
            comments = parse_count(total)
    if comments == 0:
        comment_inst = deep_find_first(fb_section, {"comment_rendering_instance"})
        if isinstance(comment_inst, dict):
            total = deep_find_first(comment_inst, {"total_count"})
            if total is not None:
                comments = parse_count(total)

    # Shares
    share_obj = deep_find_first(fb_section, {"share_count"})
    shares = parse_count(share_obj) if share_obj is not None else 0
    if shares == 0:
        i18n_share = deep_find_first(fb_section, {"i18n_share_count"})
        if i18n_share:
            shares = parse_count(i18n_share)

    # Views (available for videos/reels; Facebook does not expose view counts on static image/text posts)
    views: int | str = "N/A"
    view_val = deep_find_first(story, {"video_view_count", "play_count", "view_count"})
    if view_val is not None and view_val != 0:
        views = parse_count(view_val)

    # Attachments: images, videos, links, metadata
    image_urls: list[str] = []
    media_types: list[str] = []
    accessibility_captions: list[str] = []
    dimensions: list[str] = []
    attachment_urls: list[str] = []

    def collect_media(node: Any) -> None:
        nonlocal views
        if isinstance(node, dict):
            typename = node.get("__typename", "")
            if typename in ("Photo", "Video", "GenericAttachmentMedia"):
                if typename not in media_types:
                    media_types.append(typename)
                # Image URI
                for img_key in ("photo_image", "image", "viewer_image", "thumbnailImage", "preferred_thumbnail"):
                    img_obj = node.get(img_key)
                    if isinstance(img_obj, dict) and img_obj.get("uri"):
                        uri = img_obj["uri"]
                        if uri not in image_urls:
                            image_urls.append(uri)
                        w, h = img_obj.get("width"), img_obj.get("height")
                        if w and h:
                            dimensions.append(f"{w}x{h}")
                        break
                acc = node.get("accessibility_caption")
                if acc and acc not in accessibility_captions:
                    accessibility_captions.append(acc)
                if node.get("url") and node["url"] not in attachment_urls:
                    attachment_urls.append(node["url"])
                if typename == "Video" and views == "N/A":
                    v_cnt = node.get("play_count") or node.get("video_view_count")
                    if v_cnt is not None:
                        views = parse_count(v_cnt)
            for v in node.values():
                collect_media(v)
        elif isinstance(node, list):
            for item in node:
                collect_media(item)

    collect_media(story.get("attachments", []))

    post_type = ", ".join(media_types) if media_types else "Text/Other"

    metadata = {
        "author": author_name,
        "author_id": author_id,
        "post_type": post_type,
        "reactions_breakdown": reactions_breakdown,
        "accessibility_captions": accessibility_captions,
        "media_dimensions": dimensions,
        "attachment_urls": attachment_urls,
        "is_sponsored": bool(story.get("sponsored_data")),
    }

    return {
        "post_id": post_id,
        "upload_time": upload_time_str,
        "upload_timestamp": creation_ts,
        "post_type": post_type,
        "caption": caption,
        "image_urls": image_urls,
        "views": views,
        "likes": likes,
        "comments": comments,
        "shares": shares,
        "post_url": permalink_url,
        "metadata": metadata,
    }


def download_image(url: str, dest_dir: Path, post_id: str, idx: int) -> str:
    """Download an image URL to dest_dir and return the local file path."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    ext = ".jpg"
    if ".png" in url.lower():
        ext = ".png"
    elif ".webp" in url.lower():
        ext = ".webp"
    filepath = dest_dir / f"{post_id}_{idx}{ext}"
    if filepath.exists():
        return str(filepath)
    try:
        resp = requests.get(url, timeout=15)
        if resp.status_code == 200:
            filepath.write_bytes(resp.content)
            return str(filepath)
    except Exception:
        pass
    return ""


def export_to_excel(posts: list[dict], output_path: Path, download_images: bool = False) -> None:
    """Write scraped posts to a formatted Excel (.xlsx) workbook."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Facebook Posts"

    headers = [
        "#",
        "Post ID",
        "Upload Time (Local)",
        "Upload Timestamp (Unix)",
        "Post Type",
        "Caption",
        "Post Image URL(s)",
        "Views",
        "Likes / Reactions",
        "Comments",
        "Shares",
        "Post URL",
        "Metadata (JSON)",
    ]
    if download_images:
        headers.insert(7, "Local Image Path(s)")

    header_fill = PatternFill(start_color="1B365D", end_color="1B365D", fill_type="solid")
    header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
    header_align = Alignment(horizontal="center", vertical="center", wrap_text=True)

    ws.append(headers)
    ws.row_dimensions[1].height = 28
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = header_align

    img_dir = output_path.parent / "downloaded_images"

    for idx, post in enumerate(posts, start=1):
        img_urls_str = "\n".join(post["image_urls"]) if post["image_urls"] else ""
        row = [
            idx,
            post["post_id"],
            post["upload_time"],
            post["upload_timestamp"],
            post["post_type"],
            post["caption"],
            img_urls_str,
            post["views"],
            post["likes"],
            post["comments"],
            post["shares"],
            post["post_url"],
            json.dumps(post["metadata"], ensure_ascii=False),
        ]
        if download_images:
            local_paths = []
            for img_i, u in enumerate(post["image_urls"], start=1):
                lp = download_image(u, img_dir, post["post_id"], img_i)
                if lp:
                    local_paths.append(lp)
            row.insert(7, "\n".join(local_paths))

        ws.append(row)
        r_idx = idx + 1
        for c_idx in range(1, len(headers) + 1):
            c = ws.cell(row=r_idx, column=c_idx)
            c.alignment = Alignment(vertical="top", wrap_text=True)

    # Set column widths
    widths = {
        "#": 6,
        "Post ID": 22,
        "Upload Time (Local)": 20,
        "Upload Timestamp (Unix)": 18,
        "Post Type": 14,
        "Caption": 55,
        "Post Image URL(s)": 45,
        "Local Image Path(s)": 35,
        "Views": 12,
        "Likes / Reactions": 16,
        "Comments": 12,
        "Shares": 12,
        "Post URL": 40,
        "Metadata (JSON)": 50,
    }
    for col_idx, h in enumerate(headers, start=1):
        ws.column_dimensions[get_column_letter(col_idx)].width = widths.get(h, 20)

    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{len(posts) + 1}"

    output_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(output_path)


def load_existing_posts(excel_path: Path) -> list[dict]:
    """Load previously scraped posts from an existing Excel workbook."""
    if not excel_path.exists():
        return []
    wb = openpyxl.load_workbook(excel_path, read_only=True, data_only=True)
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    wb.close()
    if len(rows) < 2:
        return []

    headers = [str(h or "").strip() for h in rows[0]]
    col_idx = {name: i for i, name in enumerate(headers)}

    def get_val(row: tuple, name: str, default: Any = "") -> Any:
        i = col_idx.get(name)
        return row[i] if i is not None and i < len(row) and row[i] is not None else default

    existing: list[dict] = []
    for row in rows[1:]:
        pid = str(get_val(row, "Post ID", "")).strip()
        if not pid:
            continue
        raw_meta = get_val(row, "Metadata (JSON)", "{}")
        try:
            metadata = json.loads(raw_meta) if isinstance(raw_meta, str) and raw_meta.strip() else {}
        except json.JSONDecodeError:
            metadata = {}
        img_str = str(get_val(row, "Post Image URL(s)", ""))
        image_urls = [u.strip() for u in img_str.splitlines() if u.strip()]
        existing.append({
            "post_id": pid,
            "upload_time": str(get_val(row, "Upload Time (Local)", "")),
            "upload_timestamp": get_val(row, "Upload Timestamp (Unix)", ""),
            "post_type": str(get_val(row, "Post Type", "")),
            "caption": str(get_val(row, "Caption", "")),
            "image_urls": image_urls,
            "views": get_val(row, "Views", "N/A"),
            "likes": get_val(row, "Likes / Reactions", 0),
            "comments": get_val(row, "Comments", 0),
            "shares": get_val(row, "Shares", 0),
            "post_url": str(get_val(row, "Post URL", "")),
            "metadata": metadata,
        })
    return existing


def merge_posts(existing: list[dict], incoming: list[dict]) -> tuple[list[dict], int, int]:
    """Merge incoming posts into existing posts by post_id. Returns (merged_list, new_count, updated_count)."""
    by_id: dict[str, dict] = {p["post_id"]: p for p in existing}
    new_count = 0
    updated_count = 0

    for post in incoming:
        pid = post["post_id"]
        if pid not in by_id:
            by_id[pid] = post
            new_count += 1
        else:
            old = by_id[pid]
            changed = False
            for key in ("views", "likes", "comments", "shares"):
                if post[key] != old[key]:
                    old[key] = post[key]
                    changed = True
            if post["image_urls"] and not old["image_urls"]:
                old["image_urls"] = post["image_urls"]
                changed = True
            if post["caption"] and not old["caption"]:
                old["caption"] = post["caption"]
                changed = True
            if changed:
                updated_count += 1

    merged = list(by_id.values())
    merged.sort(key=lambda x: int(x["upload_timestamp"]) if str(x["upload_timestamp"]).isdigit() else 0, reverse=True)
    return merged, new_count, updated_count


def dismiss_login_popup(page: Page) -> bool:
    """Attempt to close an optional login modal if it has a Close button. Returns True if closed."""
    close_btn = page.locator('[aria-label="Close"]')
    if close_btn.count() > 0:
        try:
            close_btn.first.click(timeout=2000)
            page.wait_for_timeout(800)
            return True
        except Exception:
            pass
    return False


def is_login_wall_blocking(page: Page) -> bool:
    """Return True if a non-dismissible login dialog is blocking scrolling."""
    dialogs = page.locator('[role="dialog"]')
    if dialogs.count() > 0:
        close_in_dialog = page.locator('[role="dialog"] [aria-label="Close"]')
        if close_in_dialog.count() == 0:
            return True
    return False


def is_logged_in(page: Page) -> bool:
    """Return True if the browser context has a Facebook c_user session cookie."""
    try:
        cookies = page.context.cookies("https://www.facebook.com")
        return any(c.get("name") == "c_user" and c.get("value") for c in cookies)
    except Exception:
        return False


def login_facebook(page: Page, email: str, password: str) -> bool:
    """Log in to Facebook via the standard login form. Returns True if logged in."""
    print("Logging in to Facebook...")
    page.goto("https://www.facebook.com/login", wait_until="domcontentloaded", timeout=45000)
    page.wait_for_timeout(2000)

    if is_logged_in(page):
        print("[+] Already logged in.")
        return True

    # Accept cookie banner if present
    for btn_text in ("Allow all cookies", "Accept All", "Allow essential and optional cookies"):
        btn = page.locator(f'button:has-text("{btn_text}")')
        if btn.count() > 0:
            try:
                btn.first.click(timeout=2000)
                page.wait_for_timeout(800)
                break
            except Exception:
                pass

    email_input = page.locator('input[name="email"]')
    pass_input = page.locator('input[name="pass"]')
    if email_input.count() == 0 or pass_input.count() == 0:
        print("[!] Could not find Facebook login inputs.")
        return False

    email_input.first.fill(email)
    pass_input.first.fill(password)

    login_btn = page.locator('button[name="login"], button[type="submit"]')
    if login_btn.count() > 0:
        login_btn.first.click()
    else:
        pass_input.first.press("Enter")

    # Wait up to 20s for login redirect / c_user cookie
    for _ in range(20):
        page.wait_for_timeout(1000)
        if is_logged_in(page):
            print("[+] Facebook login successful!")
            return True
        cur_url = page.url.lower()
        if "checkpoint" in cur_url or "two_step_verification" in cur_url:
            print(f"[!] Facebook requested verification/checkpoint at: {page.url}")
            return False

    print(f"[!] Login did not complete automatically (current URL: {page.url}).")
    return is_logged_in(page)


def scrape_facebook_page(
    url: str,
    limit: int = 100,
    headless: bool = False,
    profile_dir: Path = Path("fb_profile"),
    max_scrolls: int = 120,
    email: str = "",
    password: str = "",
) -> list[dict]:
    """Scrape up to `limit` recent posts from a Facebook page."""
    posts_by_id: dict[str, dict] = {}
    ordered_ids: list[str] = []

    def ingest_stories(raw_stories: list[dict]) -> int:
        added = 0
        for s in raw_stories:
            parsed = extract_story_data(s)
            if not parsed:
                continue
            pid = parsed["post_id"]
            if pid not in posts_by_id:
                posts_by_id[pid] = parsed
                ordered_ids.append(pid)
                added += 1
        return added

    def on_response(resp: Response) -> None:
        if "graphql" in resp.url and resp.status == 200:
            try:
                text = resp.text()
                for line in text.splitlines():
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        data = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    found: list[dict] = []
                    find_stories(data, found)
                    if found:
                        ingest_stories(found)
            except Exception:
                pass

    profile_dir.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        context = p.chromium.launch_persistent_context(
            user_data_dir=str(profile_dir.resolve()),
            headless=headless,
            viewport={"width": 1280, "height": 900},
            locale="en-US",
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
        )
        page = context.pages[0] if context.pages else context.new_page()

        if email and password and not is_logged_in(page):
            login_facebook(page, email, password)

        page.on("response", on_response)

        print(f"Opening {url} ...")
        page.goto(url, wait_until="domcontentloaded", timeout=45000)
        page.wait_for_timeout(4000)
        dismiss_login_popup(page)

        # Parse initial SSR <script type="application/json"> tags
        ssr_scripts = page.evaluate(
            """() => Array.from(document.querySelectorAll('script[type="application/json"]'))
                .map(s => s.textContent)
                .filter(t => t && t.includes('timeline_list_feed_units'))"""
        )
        for s_text in ssr_scripts:
            try:
                data = json.loads(s_text)
                found: list[dict] = []
                find_stories(data, found)
                ingest_stories(found)
            except Exception:
                pass

        print(f"Initial posts captured: {len(ordered_ids)}")

        stagnant_scrolls = 0
        login_prompted = False

        for scroll_idx in range(1, max_scrolls + 1):
            if len(ordered_ids) >= limit:
                break

            prev_count = len(ordered_ids)
            page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
            page.wait_for_timeout(2500)

            dismiss_login_popup(page)

            if is_login_wall_blocking(page):
                if headless:
                    print(
                        "\n[!] Facebook is showing a login wall after ~10 posts in headless mode.\n"
                        "    Run without --headless so you can log in once in the browser window:\n"
                        "    python scrape_facebook.py\n"
                    )
                    break
                if not login_prompted:
                    print(
                        "\n[!] Facebook requires login to load more posts.\n"
                        "    Please log in to Facebook in the opened browser window.\n"
                        "    Waiting up to 180 seconds for you to log in...\n"
                    )
                    login_prompted = True
                # Wait for user to complete login and dialog to disappear
                waited = 0
                while waited < 180 and is_login_wall_blocking(page):
                    time.sleep(2)
                    waited += 2
                if is_login_wall_blocking(page):
                    print("[!] Timed out waiting for login. Exporting posts collected so far.")
                    break
                print("[+] Login detected! Resuming scrape...")
                page.goto(url, wait_until="domcontentloaded", timeout=45000)
                page.wait_for_timeout(4000)
                continue

            cur_count = len(ordered_ids)
            if cur_count > prev_count:
                stagnant_scrolls = 0
                print(f"Scroll {scroll_idx}: collected {cur_count}/{limit} posts")
            else:
                stagnant_scrolls += 1
                if stagnant_scrolls >= 6:
                    print(f"No new posts after {stagnant_scrolls} scrolls. Stopping.")
                    break

        context.close()

    # Sort by upload_timestamp descending (most recent first) and slice to limit
    result = [posts_by_id[pid] for pid in ordered_ids]
    result.sort(key=lambda x: int(x["upload_timestamp"]) if str(x["upload_timestamp"]).isdigit() else 0, reverse=True)
    return result[:limit]


def main() -> None:
    parser = argparse.ArgumentParser(description="Scrape recent Facebook page posts into an Excel sheet.")
    parser.add_argument("--url", default="https://www.facebook.com/rammcodes", help="Facebook page URL")
    parser.add_argument("--limit", type=int, default=100, help="Number of recent posts to scrape (default: 100)")
    parser.add_argument("--output", default="rammcodes_posts.xlsx", help="Output Excel filename")
    parser.add_argument("--headless", action="store_true", help="Run browser in headless mode")
    parser.add_argument("--profile-dir", default="fb_profile", help="Browser profile directory for persistent login")
    parser.add_argument("--download-images", action="store_true", help="Download post images locally")
    parser.add_argument("--email", default=os.environ.get("FB_EMAIL", ""), help="Facebook login email (or FB_EMAIL env)")
    parser.add_argument("--password", default=os.environ.get("FB_PASSWORD", ""), help="Facebook login password (or FB_PASSWORD env)")
    parser.add_argument("--incremental", action="store_true", help="Merge new posts into existing Excel file instead of overwriting")
    args = parser.parse_args()

    posts = scrape_facebook_page(
        url=args.url,
        limit=args.limit,
        headless=args.headless,
        profile_dir=Path(args.profile_dir),
        email=args.email,
        password=args.password,
    )

    if not posts:
        print("No posts were collected.")
        return

    out_path = Path(args.output).resolve()
    if args.incremental and out_path.exists():
        existing = load_existing_posts(out_path)
        merged, new_count, updated_count = merge_posts(existing, posts)
        print(f"\nIncremental check: {new_count} new post(s), {updated_count} updated post(s), {len(merged)} total.")
        if new_count == 0 and updated_count == 0:
            print("No changes detected. Skipping Excel rewrite.")
            return
        posts = merged

    export_to_excel(posts, out_path, download_images=args.download_images)
    print(f"\nDone! Saved {len(posts)} posts to: {out_path}")


if __name__ == "__main__":
    main()
