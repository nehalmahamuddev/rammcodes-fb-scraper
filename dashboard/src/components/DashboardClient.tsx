"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Download,
  ExternalLink,
  Heart,
  LogOut,
  MessageSquare,
  RotateCcw,
  Search,
  Send,
  Settings,
  Share2,
  SkipForward,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";

export interface PostItem {
  id: string;
  fb_post_id: string;
  post_url: string;
  post_type: string;
  caption: string;
  original_image_urls: string[];
  mirrored_image_urls: string[];
  upload_timestamp: number | null;
  uploaded_at: string | null;
  views_count: number | null;
  likes_count: number;
  comments_count: number;
  shares_count: number;
  source_page: { name: string; slug: string } | null;
  publication: {
    id: string;
    status: "imported" | "pending_review" | "approved" | "published" | "skipped" | "failed";
    unsupported_media: boolean;
    edited_caption: string | null;
    scheduled_at: string | null;
    published_at: string | null;
    target_fb_post_id: string | null;
    error_message: string | null;
  };
}

interface Props {
  initialPosts: PostItem[];
  initialAutoPublish: boolean;
  targetPageName: string;
  targetTokenStatus: string;
}

const STATUS_TABS = [
  { key: "all", label: "All" },
  { key: "pending_review", label: "Pending Review" },
  { key: "approved", label: "Scheduled" },
  { key: "published", label: "Published" },
  { key: "imported", label: "Imported" },
  { key: "skipped", label: "Skipped" },
  { key: "failed", label: "Failed" },
] as const;

function statusBadge(status: string) {
  switch (status) {
    case "pending_review":
      return "bg-amber-500/15 text-amber-300 border-amber-500/30";
    case "approved":
      return "bg-sky-500/15 text-sky-300 border-sky-500/30";
    case "published":
      return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
    case "failed":
      return "bg-red-500/15 text-red-300 border-red-500/30";
    case "skipped":
      return "bg-slate-700/40 text-slate-400 border-slate-600/40";
    default:
      return "bg-indigo-500/15 text-indigo-300 border-indigo-500/30";
  }
}

export default function DashboardClient({
  initialPosts,
  initialAutoPublish,
  targetPageName,
  targetTokenStatus,
}: Props) {
  const router = useRouter();
  const [posts, setPosts] = useState<PostItem[]>(initialPosts);
  const [autoPublish, setAutoPublish] = useState(initialAutoPublish);
  const [tab, setTab] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"newest" | "likes" | "shares">("newest");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  // Modal state for Edit / Publish / Schedule
  const [editing, setEditing] = useState<PostItem | null>(null);
  const [draftCaption, setDraftCaption] = useState("");
  const [scheduleInput, setScheduleInput] = useState("");

  function notify(type: "ok" | "err", msg: string) {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 5000);
  }

  const kpis = useMemo(() => {
    const counts = { total: posts.length, pending_review: 0, approved: 0, published: 0, failed: 0 };
    for (const p of posts) {
      const s = p.publication.status;
      if (s === "pending_review") counts.pending_review++;
      else if (s === "approved") counts.approved++;
      else if (s === "published") counts.published++;
      else if (s === "failed") counts.failed++;
    }
    return counts;
  }, [posts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = posts.filter((p) => {
      if (tab !== "all" && p.publication.status !== tab) return false;
      if (q) {
        const cap = (p.publication.edited_caption ?? p.caption ?? "").toLowerCase();
        if (!cap.includes(q) && !p.fb_post_id.includes(q)) return false;
      }
      return true;
    });
    list.sort((a, b) => {
      if (sortBy === "likes") return b.likes_count - a.likes_count;
      if (sortBy === "shares") return b.shares_count - a.shares_count;
      return (b.upload_timestamp || 0) - (a.upload_timestamp || 0);
    });
    return list;
  }, [posts, tab, search, sortBy]);

  async function toggleAutoPublish() {
    const nextVal = !autoPublish;
    setAutoPublish(nextVal);
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app_settings: { auto_publish: nextVal } }),
    });
    if (!res.ok) {
      setAutoPublish(!nextVal);
      notify("err", "Failed to update Auto-Publish setting.");
    } else {
      notify("ok", `Auto-Publish turned ${nextVal ? "ON" : "OFF"}.`);
    }
  }

  async function updateStatus(post: PostItem, status: PostItem["publication"]["status"], extra: Record<string, unknown> = {}) {
    setBusyId(post.publication.id);
    try {
      const res = await fetch(`/api/publications/${post.publication.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Update failed");
      setPosts((prev) =>
        prev.map((item) =>
          item.publication.id === post.publication.id
            ? { ...item, publication: { ...item.publication, ...data.publication } }
            : item
        )
      );
      notify("ok", `Updated post status to ${status}.`);
    } catch (e) {
      notify("err", e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  }

  async function publishNow(post: PostItem, customCaption?: string) {
    setBusyId(post.publication.id);
    try {
      const res = await fetch(`/api/publications/${post.publication.id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(customCaption !== undefined ? { edited_caption: customCaption } : {}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Publish failed");
      setPosts((prev) =>
        prev.map((item) =>
          item.publication.id === post.publication.id
            ? { ...item, publication: { ...item.publication, ...data.publication } }
            : item
        )
      );
      setEditing(null);
      notify("ok", `Published to ${targetPageName}!`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Publish failed";
      notify("err", msg);
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function saveSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!editing || !scheduleInput) return;
    const iso = new Date(scheduleInput).toISOString();
    await updateStatus(editing, "approved", {
      edited_caption: draftCaption,
      scheduled_at: iso,
      clear_error: true,
    });
    setEditing(null);
  }

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  function openModal(post: PostItem) {
    setEditing(post);
    setDraftCaption(post.publication.edited_caption ?? post.caption ?? "");
    if (post.publication.scheduled_at) {
      const d = new Date(post.publication.scheduled_at);
      setScheduleInput(new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16));
    } else {
      const d = new Date();
      d.setHours(d.getHours() + 1);
      setScheduleInput(new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16));
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-lg font-semibold text-white">Page Auto Poster</h1>
              <span className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-xs text-slate-300">
                Target: {targetPageName}
              </span>
              {targetTokenStatus !== "connected" && (
                <Link
                  href="/settings"
                  className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-xs text-amber-300 hover:bg-amber-500/20"
                >
                  <AlertTriangle className="h-3 w-3" />
                  Token setup needed
                </Link>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              30-minute GitHub Action syncs Source Posts to Supabase &amp; publishes approved posts
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={toggleAutoPublish}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                autoPublish
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600"
              }`}
            >
              <span className={`h-2 w-2 rounded-full ${autoPublish ? "bg-emerald-400" : "bg-slate-500"}`} />
              Auto-Publish: {autoPublish ? "ON" : "OFF"}
            </button>

            <a
              href="/api/export"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition"
            >
              <Download className="h-3.5 w-3.5" />
              Export .xlsx
            </a>

            <Link
              href="/settings"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition"
            >
              <Settings className="h-3.5 w-3.5" />
              Settings
            </Link>

            <button
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs font-medium text-slate-400 hover:text-white transition cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 space-y-6">
        {toast && (
          <div
            className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between ${
              toast.type === "ok"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                : "border-red-500/40 bg-red-500/10 text-red-200"
            }`}
          >
            <span>{toast.msg}</span>
            <button onClick={() => setToast(null)} className="cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[
            { label: "Total Posts", val: kpis.total, accent: "text-white" },
            { label: "Pending Review", val: kpis.pending_review, accent: "text-amber-300" },
            { label: "Scheduled", val: kpis.approved, accent: "text-sky-300" },
            { label: "Published", val: kpis.published, accent: "text-emerald-300" },
            { label: "Failed", val: kpis.failed, accent: "text-red-300" },
          ].map((k) => (
            <div key={k.label} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="text-xs text-slate-400">{k.label}</div>
              <div className={`mt-1 text-2xl font-semibold ${k.accent}`}>{k.val}</div>
            </div>
          ))}
        </div>

        {/* Filters */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {STATUS_TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  tab === t.key
                    ? "bg-blue-600 text-white"
                    : "bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-700"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
              <input
                type="text"
                placeholder="Search caption or ID..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-56 rounded-lg border border-slate-800 bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "newest" | "likes" | "shares")}
              className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
            >
              <option value="newest">Newest First</option>
              <option value="likes">Most Liked</option>
              <option value="shares">Most Shared</option>
            </select>
          </div>
        </div>

        {/* Posts Grid */}
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-12 text-center text-sm text-slate-400">
            No posts match the current filter.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filtered.map((post) => {
              const imgUrl = post.mirrored_image_urls?.[0] || post.original_image_urls?.[0] || "";
              const imgCount = Math.max(post.mirrored_image_urls?.length || 0, post.original_image_urls?.length || 0);
              const displayCaption = post.publication.edited_caption ?? post.caption;
              const isBusy = busyId === post.publication.id;

              return (
                <article
                  key={post.id}
                  className="flex flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60"
                >
                  {imgUrl && (
                    <div className="relative aspect-[16/10] w-full bg-slate-950 overflow-hidden">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={imgUrl}
                        alt={post.fb_post_id}
                        className="h-full w-full object-cover"
                      />
                      {imgCount > 1 && (
                        <span className="absolute right-2 top-2 rounded-md bg-slate-950/80 px-2 py-0.5 text-[11px] font-medium text-white">
                          +{imgCount - 1} more
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex flex-1 flex-col p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusBadge(
                            post.publication.status
                          )}`}
                        >
                          {post.publication.status === "approved" ? "scheduled" : post.publication.status}
                        </span>
                        <span className="rounded-full border border-slate-700 bg-slate-800/70 px-2 py-0.5 text-[11px] text-slate-300">
                          {post.post_type}
                        </span>
                        {post.publication.unsupported_media && (
                          <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300">
                            Manual Only
                          </span>
                        )}
                      </div>

                      <a
                        href={post.post_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-slate-400 hover:text-white"
                        title="Open Source Post"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>

                    <p className="text-sm text-slate-200 line-clamp-4 whitespace-pre-line flex-1">
                      {displayCaption || "(No caption)"}
                    </p>

                    {post.publication.scheduled_at && post.publication.status === "approved" && (
                      <div className="text-xs text-sky-300 flex items-center gap-1.5">
                        <Calendar className="h-3.5 w-3.5" />
                        Scheduled: {new Date(post.publication.scheduled_at).toLocaleString()}
                      </div>
                    )}

                    {post.publication.published_at && post.publication.status === "published" && (
                      <div className="text-xs text-emerald-300 flex items-center gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Published {new Date(post.publication.published_at).toLocaleString()}
                      </div>
                    )}

                    {post.publication.error_message && (
                      <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-300">
                        {post.publication.error_message}
                      </div>
                    )}

                    <div className="flex items-center justify-between border-t border-slate-800 pt-2.5 text-xs text-slate-400">
                      <div className="flex items-center gap-3">
                        <span className="inline-flex items-center gap-1">
                          <Heart className="h-3.5 w-3.5 text-rose-400" />
                          {post.likes_count}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MessageSquare className="h-3.5 w-3.5 text-sky-400" />
                          {post.comments_count}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Share2 className="h-3.5 w-3.5 text-emerald-400" />
                          {post.shares_count}
                        </span>
                      </div>
                      <span>
                        {post.uploaded_at ? new Date(post.uploaded_at).toLocaleDateString() : ""}
                      </span>
                    </div>

                    {/* Actions */}
                    <div className="flex flex-wrap gap-2 pt-1">
                      {!post.publication.unsupported_media && post.publication.status !== "published" && (
                        <>
                          <button
                            disabled={isBusy}
                            onClick={() => openModal(post)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
                          >
                            <Send className="h-3.5 w-3.5" />
                            Edit / Publish
                          </button>
                          {post.publication.status !== "skipped" ? (
                            <button
                              disabled={isBusy}
                              onClick={() => updateStatus(post, "skipped")}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                            >
                              <SkipForward className="h-3.5 w-3.5" />
                              Skip
                            </button>
                          ) : (
                            <button
                              disabled={isBusy}
                              onClick={() => updateStatus(post, "pending_review")}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Restore
                            </button>
                          )}
                        </>
                      )}
                      {post.publication.status === "published" && post.publication.target_fb_post_id && (
                        <a
                          href={`https://www.facebook.com/${post.publication.target_fb_post_id}`}
                          target="_blank"
                          rel="noreferrer"
                          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          View on {targetPageName}
                        </a>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Edit / Publish / Schedule Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-xl rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">
                Prepare Publication to {targetPageName}
              </h2>
              <button onClick={() => setEditing(null)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Caption</label>
              <textarea
                rows={6}
                value={draftCaption}
                onChange={(e) => setDraftCaption(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm text-white focus:border-blue-500 focus:outline-none"
              />
            </div>

            <form onSubmit={saveSchedule} className="space-y-3 border-t border-slate-800 pt-3">
              <label className="block text-xs font-medium text-slate-300">
                Or Schedule for Later (checked every 30 min)
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="datetime-local"
                  value={scheduleInput}
                  onChange={(e) => setScheduleInput(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busyId === editing.publication.id}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-xs font-medium text-sky-200 hover:bg-sky-500/25 cursor-pointer"
                >
                  <Calendar className="h-3.5 w-3.5" />
                  Schedule Post
                </button>
              </div>
            </form>

            <div className="flex justify-end gap-2 border-t border-slate-800 pt-3">
              <button
                onClick={() => setEditing(null)}
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                disabled={busyId === editing.publication.id}
                onClick={() => publishNow(editing, draftCaption)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                {busyId === editing.publication.id ? "Publishing..." : "Publish Now"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
