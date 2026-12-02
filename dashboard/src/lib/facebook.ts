export interface CaptionSettings {
  caption_template_enabled?: boolean;
  caption_prefix?: string;
  caption_footer?: string;
}

export function applyCaptionTemplate(caption: string, settings: CaptionSettings): string {
  if (!settings.caption_template_enabled) return caption;
  const parts = [
    (settings.caption_prefix || "").trim(),
    caption.trim(),
    (settings.caption_footer || "").trim(),
  ].filter(Boolean);
  return parts.join("\n\n");
}

export function isUnsupportedMedia(postType: string): boolean {
  const pt = (postType || "").toLowerCase();
  return pt.includes("video") || pt.includes("reel");
}

export async function publishToFacebookPage(params: {
  pageId: string;
  accessToken: string;
  caption: string;
  imageUrls: string[];
  postType: string;
}): Promise<string> {
  const { pageId, accessToken, caption, imageUrls, postType } = params;

  if (isUnsupportedMedia(postType)) {
    throw new Error("Unsupported media type (Video/Reel requires manual upload)");
  }
  if (!pageId || !accessToken) {
    throw new Error("Target Page ID or Access Token is not configured in Settings.");
  }

  const base = `https://graph.facebook.com/v21.0/${pageId}`;
  const validImgs = imageUrls.filter(Boolean);

  if (validImgs.length === 0) {
    const body = new URLSearchParams({ message: caption, access_token: accessToken });
    const res = await fetch(`${base}/feed`, { method: "POST", body });
    const data = await res.json();
    if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
    return String(data.id || "");
  }

  if (validImgs.length === 1) {
    const body = new URLSearchParams({
      url: validImgs[0],
      caption,
      access_token: accessToken,
    });
    const res = await fetch(`${base}/photos`, { method: "POST", body });
    const data = await res.json();
    if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
    return String(data.post_id || data.id || "");
  }

  // Multi-photo album
  const mediaIds: Array<{ media_fbid: string }> = [];
  for (const imgUrl of validImgs.slice(0, 10)) {
    const body = new URLSearchParams({
      url: imgUrl,
      published: "false",
      access_token: accessToken,
    });
    const res = await fetch(`${base}/photos`, { method: "POST", body });
    const data = await res.json();
    if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
    if (data.id) mediaIds.push({ media_fbid: String(data.id) });
  }

  const feedBody = new URLSearchParams({
    message: caption,
    attached_media: JSON.stringify(mediaIds),
    access_token: accessToken,
  });
  const feedRes = await fetch(`${base}/feed`, { method: "POST", body: feedBody });
  const feedData = await feedRes.json();
  if (feedData.error) throw new Error(feedData.error.message || JSON.stringify(feedData.error));
  return String(feedData.id || "");
}

export async function testFacebookConnection(pageId: string, accessToken: string) {
  if (!pageId || !accessToken) {
    return { ok: false, status: "missing_credentials", message: "Page ID and Access Token are required." };
  }

  const pageUrl = new URL(`https://graph.facebook.com/v21.0/${pageId}`);
  pageUrl.searchParams.set("fields", "id,name");
  pageUrl.searchParams.set("access_token", accessToken);

  const pageRes = await fetch(pageUrl.toString());
  const pageData = await pageRes.json();
  if (pageData.error) {
    return { ok: false, status: "invalid_token", message: pageData.error.message || "Token check failed" };
  }

  // Check granted permissions when available
  const permUrl = new URL("https://graph.facebook.com/v21.0/me/permissions");
  permUrl.searchParams.set("access_token", accessToken);
  let hasManagePosts = false;
  let grantedPerms: string[] = [];
  try {
    const permRes = await fetch(permUrl.toString());
    const permData = await permRes.json();
    if (Array.isArray(permData.data)) {
      grantedPerms = permData.data
        .filter((p: { status: string }) => p.status === "granted")
        .map((p: { permission: string }) => p.permission);
      hasManagePosts = grantedPerms.includes("pages_manage_posts");
    }
  } catch {
    // Page tokens don't always expose /me/permissions; treat page lookup success as connected.
    hasManagePosts = true;
  }

  if (grantedPerms.length > 0 && !hasManagePosts) {
    return {
      ok: false,
      status: "needs_pages_manage_posts",
      pageName: pageData.name,
      message: `Connected to "${pageData.name}", but token is missing the 'pages_manage_posts' permission.`,
    };
  }

  return {
    ok: true,
    status: "connected",
    pageName: pageData.name,
    message: `Connected to "${pageData.name}" (${pageData.id}). Ready to publish.`,
  };
}
