"""
Shared Supabase REST + Storage + Meta Graph API helper module.
Used by both the one-time Excel backfill and the 30-minute GitHub Action sync.
"""

import json
import os
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

import requests


def load_env_file(path: str = ".env.local") -> None:
    """Load simple KEY=VALUE lines from a local env file if vars aren't already set."""
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in os.environ:
                os.environ[k] = v


class SupabaseClient:
    """Lightweight Supabase PostgREST + Storage client using service_role key."""

    def __init__(self, url: str | None = None, service_key: str | None = None):
        load_env_file(".env.local")
        load_env_file("dashboard/.env.local")
        self.url = (url or os.environ.get("SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or "").rstrip("/")
        self.api_key = os.environ.get("SUPABASE_ANON_KEY") or os.environ.get("NEXT_PUBLIC_SUPABASE_ANON_KEY") or ""
        self.key = service_key or os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SUPABASE_AUTH_TOKEN") or ""
        if not self.key and self.url and self.api_key:
            admin_email = os.environ.get("SUPABASE_ADMIN_EMAIL") or os.environ.get("ADMIN_EMAIL") or ""
            admin_pw = os.environ.get("SUPABASE_ADMIN_PASSWORD") or ""
            if admin_email and admin_pw:
                auth_resp = requests.post(
                    f"{self.url}/auth/v1/token?grant_type=password",
                    headers={"apikey": self.api_key, "Content-Type": "application/json"},
                    json={"email": admin_email, "password": admin_pw},
                    timeout=15,
                )
                auth_resp.raise_for_status()
                self.key = auth_resp.json().get("access_token", "")
        if not self.api_key:
            self.api_key = self.key
        if not self.url or not self.key:
            raise RuntimeError("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY / admin auth")
        self.headers = {
            "apikey": self.api_key,
            "Authorization": f"Bearer {self.key}",
            "Content-Type": "application/json",
        }

    def select(self, table: str, params: dict[str, str] | None = None) -> list[dict]:
        resp = requests.get(f"{self.url}/rest/v1/{table}", headers=self.headers, params=params or {}, timeout=30)
        resp.raise_for_status()
        return resp.json()

    def upsert(self, table: str, rows: list[dict] | dict, on_conflict: str = "") -> list[dict]:
        headers = {**self.headers, "Prefer": "resolution=merge-duplicates,return=representation"}
        params = {"on_conflict": on_conflict} if on_conflict else {}
        payload = rows if isinstance(rows, list) else [rows]
        resp = requests.post(f"{self.url}/rest/v1/{table}", headers=headers, params=params, json=payload, timeout=30)
        resp.raise_for_status()
        return resp.json()

    def insert_ignore(self, table: str, rows: list[dict] | dict, on_conflict: str = "") -> list[dict]:
        headers = {**self.headers, "Prefer": "resolution=ignore-duplicates,return=representation"}
        params = {"on_conflict": on_conflict} if on_conflict else {}
        payload = rows if isinstance(rows, list) else [rows]
        resp = requests.post(f"{self.url}/rest/v1/{table}", headers=headers, params=params, json=payload, timeout=30)
        resp.raise_for_status()
        return resp.json()

    def update(self, table: str, values: dict, filters: dict[str, str]) -> list[dict]:
        headers = {**self.headers, "Prefer": "return=representation"}
        resp = requests.patch(f"{self.url}/rest/v1/{table}", headers=headers, params=filters, json=values, timeout=30)
        resp.raise_for_status()
        return resp.json()

    def mirror_image(self, image_url: str, fb_post_id: str, index: int, bucket: str = "post-media") -> str:
        """Download image from Facebook CDN and upload to Supabase Storage. Returns public URL (or '' on failure)."""
        if not image_url:
            return ""
        # Already mirrored
        if f"{self.url}/storage/v1/object/public/{bucket}/" in image_url:
            return image_url

        try:
            dl = requests.get(image_url, timeout=20)
            if dl.status_code != 200 or not dl.content:
                return ""
            ctype = dl.headers.get("Content-Type", "image/jpeg").split(";")[0].strip()
            ext = ".jpg"
            if "png" in ctype or ".png" in urlparse(image_url).path.lower():
                ext = ".png"
                ctype = "image/png"
            elif "webp" in ctype or ".webp" in urlparse(image_url).path.lower():
                ext = ".webp"
                ctype = "image/webp"

            object_path = f"posts/{fb_post_id}/{index}{ext}"
            upload_headers = {
                "apikey": self.api_key,
                "Authorization": f"Bearer {self.key}",
                "Content-Type": ctype,
                "x-upsert": "true",
            }
            up = requests.post(
                f"{self.url}/storage/v1/object/{bucket}/{object_path}",
                headers=upload_headers,
                data=dl.content,
                timeout=30,
            )
            if up.status_code in (200, 201):
                return f"{self.url}/storage/v1/object/public/{bucket}/{object_path}"
        except Exception as exc:
            print(f"[warn] Could not mirror image for {fb_post_id}_{index}: {exc}")
        return ""


def is_unsupported_media(post_type: str) -> bool:
    pt = (post_type or "").lower()
    return "video" in pt or "reel" in pt


def apply_caption_template(caption: str, settings: dict) -> str:
    if not settings.get("caption_template_enabled"):
        return caption
    prefix = (settings.get("caption_prefix") or "").strip()
    footer = (settings.get("caption_footer") or "").strip()
    parts = [p for p in (prefix, caption.strip(), footer) if p]
    return "\n\n".join(parts)


def publish_to_facebook_page(
    page_id: str,
    access_token: str,
    caption: str,
    image_urls: list[str],
    post_type: str = "Photo",
) -> str:
    """Publish text, single-photo, or multi-photo post to Target Facebook Page. Returns target FB post ID."""
    if is_unsupported_media(post_type):
        raise ValueError("Unsupported media type (Video/Reel requires manual upload)")
    if not page_id or not access_token:
        raise ValueError("Target Page ID or Access Token is missing")

    base = f"https://graph.facebook.com/v21.0/{page_id}"
    valid_imgs = [u for u in image_urls if u]

    if len(valid_imgs) == 0:
        r = requests.post(f"{base}/feed", data={"message": caption, "access_token": access_token}, timeout=30)
        data = r.json()
        if "error" in data:
            raise RuntimeError(data["error"].get("message", str(data["error"])))
        return str(data.get("id", ""))

    if len(valid_imgs) == 1:
        r = requests.post(
            f"{base}/photos",
            data={"url": valid_imgs[0], "caption": caption, "access_token": access_token},
            timeout=45,
        )
        data = r.json()
        if "error" in data:
            raise RuntimeError(data["error"].get("message", str(data["error"])))
        return str(data.get("post_id") or data.get("id") or "")

    # Multi-photo album: upload each unpublished, then attach to /feed
    media_ids: list[dict[str, str]] = []
    for img_url in valid_imgs[:10]:
        r = requests.post(
            f"{base}/photos",
            data={"url": img_url, "published": "false", "access_token": access_token},
            timeout=45,
        )
        data = r.json()
        if "error" in data:
            raise RuntimeError(data["error"].get("message", str(data["error"])))
        if data.get("id"):
            media_ids.append({"media_fbid": str(data["id"])})

    r = requests.post(
        f"{base}/feed",
        data={
            "message": caption,
            "attached_media": json.dumps(media_ids),
            "access_token": access_token,
        },
        timeout=45,
    )
    data = r.json()
    if "error" in data:
        raise RuntimeError(data["error"].get("message", str(data["error"])))
    return str(data.get("id", ""))


def to_iso_utc(ts: Any) -> str | None:
    try:
        num = int(ts)
        if num > 0:
            return datetime.fromtimestamp(num, tz=timezone.utc).isoformat()
    except Exception:
        pass
    return None
