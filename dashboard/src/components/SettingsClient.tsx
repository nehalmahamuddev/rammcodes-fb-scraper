"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Plus, Save, ShieldCheck, AlertTriangle } from "lucide-react";

interface SourcePage {
  id: string;
  slug: string;
  name: string;
  url: string;
  is_active: boolean;
  last_scraped_at: string | null;
}

interface Props {
  targetPage: {
    id: string;
    page_id: string;
    name: string;
    has_token: boolean;
    token_status: string;
    token_checked_at: string | null;
  };
  appSettings: {
    auto_publish: boolean;
    caption_template_enabled: boolean;
    caption_prefix: string;
    caption_footer: string;
  };
  initialSources: SourcePage[];
}

export default function SettingsClient({ targetPage, appSettings, initialSources }: Props) {
  const [pageId, setPageId] = useState(targetPage.page_id);
  const [pageName, setPageName] = useState(targetPage.name);
  const [accessToken, setAccessToken] = useState(targetPage.has_token ? "••••••••••••••••••••" : "");
  const [tokenStatus, setTokenStatus] = useState(targetPage.token_status);
  const [connMsg, setConnMsg] = useState("");

  const [autoPublish, setAutoPublish] = useState(appSettings.auto_publish);
  const [templateEnabled, setTemplateEnabled] = useState(appSettings.caption_template_enabled);
  const [prefix, setPrefix] = useState(appSettings.caption_prefix);
  const [footer, setFooter] = useState(appSettings.caption_footer);

  const [sources, setSources] = useState<SourcePage[]>(initialSources);
  const [newName, setNewName] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  async function saveAll(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          app_settings: {
            auto_publish: autoPublish,
            caption_template_enabled: templateEnabled,
            caption_prefix: prefix,
            caption_footer: footer,
          },
          target_page: {
            id: targetPage.id,
            page_id: pageId,
            name: pageName,
            access_token: accessToken,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save settings");
      setFeedback({ ok: true, msg: "Settings saved." });
    } catch (err) {
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : "Error saving" });
    } finally {
      setSaving(false);
    }
  }

  async function testConnection() {
    setTesting(true);
    setConnMsg("");
    try {
      const res = await fetch("/api/settings/test-connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ page_id: pageId, access_token: accessToken }),
      });
      const data = await res.json();
      setTokenStatus(data.status || (res.ok ? "connected" : "error"));
      setConnMsg(data.message || (res.ok ? "Connected!" : "Connection failed"));
    } catch {
      setConnMsg("Network error testing connection");
    } finally {
      setTesting(false);
    }
  }

  async function addSource(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim() || !newUrl.trim()) return;
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newName.trim(), url: newUrl.trim() }),
    });
    const data = await res.json();
    if (res.ok && data.source_page) {
      setSources((prev) => [...prev, data.source_page]);
      setNewName("");
      setNewUrl("");
    }
  }

  async function toggleSource(s: SourcePage) {
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: s.id, is_active: !s.is_active }),
    });
    const data = await res.json();
    if (res.ok && data.source_page) {
      setSources((prev) => prev.map((x) => (x.id === s.id ? data.source_page : x)));
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-950/90">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Dashboard
            </Link>
            <h1 className="text-lg font-semibold text-white">Settings</h1>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 space-y-6">
        {feedback && (
          <div
            className={`rounded-xl border px-4 py-3 text-sm ${
              feedback.ok
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                : "border-red-500/40 bg-red-500/10 text-red-200"
            }`}
          >
            {feedback.msg}
          </div>
        )}

        <form onSubmit={saveAll} className="space-y-6">
          {/* Target Page */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-white">Target Facebook Page</h2>
                <p className="text-xs text-slate-400">
                  Needs a Page Access Token with <code className="text-slate-200">pages_manage_posts</code>
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
                  tokenStatus === "connected"
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                    : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                }`}
              >
                {tokenStatus === "connected" ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" />
                )}
                {tokenStatus}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Page Name</label>
                <input
                  value={pageName}
                  onChange={(e) => setPageName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Page ID</label>
                <input
                  value={pageId}
                  onChange={(e) => setPageId(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Extended Page Access Token
              </label>
              <input
                type="password"
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                placeholder="Paste your extended Page Access Token (EAA...)"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={testing}
                onClick={testConnection}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-700 cursor-pointer"
              >
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                {testing ? "Testing..." : "Test Connection"}
              </button>
              {connMsg && <span className="text-xs text-slate-300">{connMsg}</span>}
            </div>
          </section>

          {/* Automation & Caption Template */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
            <h2 className="text-base font-semibold text-white">Automation &amp; Caption Template</h2>

            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={autoPublish}
                onChange={(e) => setAutoPublish(e.target.checked)}
                className="h-4 w-4 rounded border-slate-700 bg-slate-950"
              />
              <span className="text-sm text-slate-200">
                Auto-Publish newly scraped posts immediately (every 30 min)
              </span>
            </label>

            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={templateEnabled}
                onChange={(e) => setTemplateEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-700 bg-slate-950"
              />
              <span className="text-sm text-slate-200">
                Enable optional Caption Prefix / Footer template
              </span>
            </label>

            {templateEnabled && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Prefix</label>
                  <textarea
                    rows={3}
                    value={prefix}
                    onChange={(e) => setPrefix(e.target.value)}
                    placeholder="Optional text before caption"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Footer</label>
                  <textarea
                    rows={3}
                    value={footer}
                    onChange={(e) => setFooter(e.target.value)}
                    placeholder="e.g. Follow Ntech Solutions for more!"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-xs text-white"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-4 w-4" />
              {saving ? "Saving..." : "Save Settings"}
            </button>
          </section>
        </form>

        {/* Source Pages */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
          <h2 className="text-base font-semibold text-white">Monitored Source Pages</h2>
          <div className="space-y-2">
            {sources.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3"
              >
                <div>
                  <div className="text-sm font-medium text-white">{s.name}</div>
                  <div className="text-xs text-slate-400">
                    {s.url} • Last scraped:{" "}
                    {s.last_scraped_at ? new Date(s.last_scraped_at).toLocaleString() : "Never"}
                  </div>
                </div>
                <button
                  onClick={() => toggleSource(s)}
                  className={`rounded-lg border px-3 py-1 text-xs font-medium cursor-pointer ${
                    s.is_active
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                      : "border-slate-700 bg-slate-900 text-slate-400"
                  }`}
                >
                  {s.is_active ? "Active" : "Paused"}
                </button>
              </div>
            ))}
          </div>

          <form onSubmit={addSource} className="flex flex-col gap-2 sm:flex-row pt-2">
            <input
              placeholder="Page Name (e.g. TechCrunch)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
            <input
              placeholder="https://www.facebook.com/..."
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-700 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Source
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
