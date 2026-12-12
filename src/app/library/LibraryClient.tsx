"use client";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { authFetch, clearAuth, ensureSession } from "@/lib/client-auth";
import { uploadMediaFile } from "@/lib/client-upload";

type F = {
  url: string; pathname: string; size: number; uploadedAt: string; contentType: string;
  album?: string; expiresAt?: string | null;
};

function isHtmlFile(f: any) {
  return /html/i.test(f.contentType || "") || /\.html?$/i.test(f.pathname || "") || /\.html?$/i.test(f.url || "");
}
function shareLink(f: F) {
  if (!isHtmlFile(f)) return f.url;
  return "/api/render?u=" + encodeURIComponent(f.url);
}
function fmt(n: number) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / (1024 * 1024)).toFixed(1) + " MB";
}
function nm(f: F) {
  const p = f.pathname || f.url;
  return decodeURIComponent(p.split("/").pop() || "file");
}

export default function LibraryClient() {
  const router = useRouter();
  const ref = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<F[]>([]);
  const [albums, setAlbums] = useState<string[]>(["general", "nobg", "upscaled", "trash"]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, name: "" });
  const [folderFilter, setFolderFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [menuOpen, setMenuOpen] = useState(false);
  const [pending, setPending] = useState<File[] | null>(null);
  const [modalAlbum, setModalAlbum] = useState("general");
  const [modalExpiry, setModalExpiry] = useState("never");

  const load = useCallback(async () => {
    setLoading(true);
    await ensureSession();
    const res = await authFetch("/api/list");
    if (res.status === 401) { clearAuth(); router.replace("/login"); return; }
    const d = await res.json().catch(() => ({ files: [] }));
    if (!res.ok) setError(d.error || "Could not load library");
    setFiles(d.files || []);
    const set = new Set<string>(["general", "nobg", "upscaled", "trash"]);
    (d.files || []).forEach((f: F) => { if (f.album) set.add(f.album); });
    (d.albums || []).forEach((a: string) => set.add(a));
    setAlbums(Array.from(set).sort());
    setLoading(false);
  }, [router]);

  useEffect(() => { load(); }, [load]);

  const openUploadModal = (list: FileList | File[] | null) => {
    if (!list || (list as any).length === 0) return;
    setPending(Array.isArray(list) ? list : Array.from(list as FileList));
    setModalAlbum(folderFilter !== "all" ? folderFilter : "general");
    setModalExpiry("never");
    setError("");
  };

  const confirmUpload = async () => {
    if (!pending?.length) return;
    setUploading(true); setError("");
    const list = [...pending];
    setProgress({ done: 0, total: list.length, name: "" });
    let ok = 0, failed = 0, aborted = false, index = 0;
    let lastErr = "";
    const worker = async () => {
      while (index < list.length && !aborted) {
        const file = list[index++];
        setProgress({ done: ok + failed, total: list.length, name: file.name });
        try {
          await uploadMediaFile(file, { album: modalAlbum || "general", expiry: modalExpiry });
          ok++;
        } catch (e: any) {
          const msg = e?.message || ("Failed: " + file.name);
          if (/login required/i.test(msg)) { aborted = true; clearAuth(); router.replace("/login"); return; }
          failed++; lastErr = msg;
        }
        setProgress({ done: ok + failed, total: list.length, name: file.name });
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, list.length) }, () => worker()));
    setUploading(false); setPending(null); if (ref.current) ref.current.value = "";
    if (ok) await load();
    if (failed) setError(lastErr || `Uploaded ${ok}/${list.length}, failed ${failed}`);
    else setError("");
  };

  const del = async (urls: string[]) => {
    if (!urls.length) return;
    const hard = folderFilter === "trash";
    if (!confirm(hard ? "Permanently delete?" : "Move to trash?")) return;
    const res = await authFetch("/api/delete", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls, permanent: hard }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error || "Delete failed"); return; }
    await load();
    setSelected(new Set());
  };

  const isImg = (t: string) => t.startsWith("image/");
  const isVid = (t: string) => t.startsWith("video/");
  const isAud = (t: string) => t.startsWith("audio/");

  const filtered = useMemo(() => files.filter((f) => {
    if (folderFilter !== "all" && (f.album || "general") !== folderFilter) return false;
    if (typeFilter === "image" && !isImg(f.contentType)) return false;
    if (typeFilter === "video" && !isVid(f.contentType)) return false;
    if (typeFilter === "audio" && !isAud(f.contentType)) return false;
    if (typeFilter === "html" && !isHtmlFile(f)) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const hay = (nm(f) + " " + (f.album || "") + " " + (f.contentType || "")).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }), [files, typeFilter, folderFilter, search]);

  const totalBytes = useMemo(() => files.reduce((s, f) => s + (f.size || 0), 0), [files]);

  return (
    <div className="mh-mesh min-h-screen">
      <header className="mh-nav-glass relative sticky top-0 z-40">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link href="/" className="flex min-w-0 items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-bold text-white" style={{ background: "linear-gradient(135deg,#0F4C81,#3BACB6)" }}>MH</div>
            <span className="truncate text-sm font-semibold" style={{ color: "#1A2B3C" }}>Library</span>
          </Link>
          <button type="button" className="rounded-xl border border-[rgba(15,76,129,0.15)] bg-white/70 px-3 py-2 text-sm font-semibold sm:hidden" style={{ color: "#0F4C81" }} onClick={() => setMenuOpen((v) => !v)} aria-label="Menu">
            {menuOpen ? "Close" : "Menu"}
          </button>
          <nav className={"mh-nav-links text-sm " + (menuOpen ? "absolute left-0 right-0 top-14 z-40 flex flex-col gap-1 border-b bg-white/95 p-4 shadow sm:static sm:flex-row sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none" : "hidden sm:flex")}>
            <Link href="/tools/remove-bg" className="rounded-xl px-3 py-2" style={{ color: "#0F4C81" }} onClick={() => setMenuOpen(false)}>Remove BG</Link>
            <Link href="/tools/upscale" className="rounded-xl px-3 py-2" style={{ color: "#5b4bb4" }} onClick={() => setMenuOpen(false)}>Upscale</Link>
            <Link href="/profile" className="rounded-xl px-3 py-2" style={{ color: "#5a6f82" }} onClick={() => setMenuOpen(false)}>Profile</Link>
            <Link href="/gallery" className="rounded-xl px-3 py-2" style={{ color: "#5a6f82" }} onClick={() => setMenuOpen(false)}>Gallery</Link>
            <button type="button" className="rounded-xl px-3 py-2 text-left" onClick={() => { clearAuth(); router.replace("/login"); }} style={{ color: "#b91c1c" }}>Sign out</button>
          </nav>
        </div>
      </header>

      <main className="mh-page mx-auto max-w-6xl overflow-x-hidden px-4 sm:px-6">
        <div className="mb-5">
          <h1 className="text-xl font-bold" style={{ color: "#1A2B3C" }}>Your library</h1>
          <p className="mt-1.5 text-xs leading-relaxed" style={{ color: "#5a6f82" }}>
            {files.length} files · {fmt(totalBytes)} used · max 500 MB each
          </p>
        </div>

        <div
          className="mh-dropzone-glass relative py-12 text-center"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); openUploadModal(e.dataTransfer.files); }}
        >
          <input
            ref={ref}
            type="file"
            accept="image/*,video/*,audio/*,.html,.htm"
            multiple
            className="absolute inset-0 cursor-pointer opacity-0"
            disabled={uploading || !!pending}
            onChange={(e) => openUploadModal(e.target.files)}
          />
          <p className="text-sm font-semibold" style={{ color: "#1A2B3C" }}>
            {uploading ? `Uploading ${progress.done}/${progress.total}…` : "Drop files here or click to upload"}
          </p>
          <p className="mt-2 text-xs" style={{ color: "#5a6f82" }}>
            {uploading && progress.name ? progress.name : "Image · Video · Audio · HTML"}
          </p>
        </div>

        {error && <p className="mh-alert mt-4 break-words text-sm text-red-700 bg-red-50/90 border border-red-200">{error}</p>}

        <div className="mh-toolbar">
          <input value={search} onChange={(e) => setSearch(e.target.value)} className="mh-input max-w-xs" placeholder="Search by name…" />
          <select value={folderFilter} onChange={(e) => setFolderFilter(e.target.value)} className="mh-input max-w-[10rem]">
            <option value="all">All folders</option>
            {albums.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="mh-input max-w-[10rem]">
            <option value="all">All types</option>
            <option value="image">Image</option>
            <option value="video">Video</option>
            <option value="audio">Audio</option>
            <option value="html">HTML</option>
          </select>
          {selected.size > 0 && (
            <button type="button" className="mh-btn mh-btn-outline px-3 py-1 text-xs" onClick={() => del(Array.from(selected))}>
              {folderFilter === "trash" ? "Purge" : "Trash"} {selected.size}
            </button>
          )}
        </div>

        {loading ? (
          <p className="py-12 text-center text-sm" style={{ color: "#5a6f82" }}>Loading…</p>
        ) : filtered.length === 0 ? (
          <p className="py-12 text-center text-sm" style={{ color: "#5a6f82" }}>
            {files.length === 0 ? "No files yet — upload something above." : "No files match filters."}
          </p>
        ) : (
          <div className="mh-grid-media mt-6">
            {filtered.map((file) => (
              <div key={file.url} className={"mh-media-card overflow-hidden " + (selected.has(file.url) ? "is-selected" : "")}>
                <div className="relative">
                  <input
                    type="checkbox"
                    className="absolute left-2 top-2 z-10 h-4 w-4 cursor-pointer"
                    checked={selected.has(file.url)}
                    onChange={() => setSelected((prev) => {
                      const n = new Set(prev);
                      if (n.has(file.url)) n.delete(file.url); else n.add(file.url);
                      return n;
                    })}
                  />
                  <div className="block aspect-video w-full bg-white/40">
                    {isImg(file.contentType) ? (
                      <img src={file.url} alt="" className="h-full w-full object-cover" loading="lazy" />
                    ) : isVid(file.contentType) ? (
                      <video src={file.url} className="h-full w-full object-cover" muted preload="metadata" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs" style={{ color: "#5a6f82" }}>
                        {isHtmlFile(file) ? "HTML" : isAud(file.contentType) ? "AUDIO" : "FILE"}
                      </div>
                    )}
                  </div>
                </div>
                <div className="mh-card-body p-3.5">
                  <p className="truncate text-sm font-medium leading-snug">{nm(file)}</p>
                  <p className="mt-1.5 text-[11px] leading-relaxed" style={{ color: "#5a6f82" }}>
                    {"📁 " + (file.album || "general") + " · " + fmt(file.size)}
                  </p>
                  <div className="mh-card-actions mt-2.5 flex flex-wrap gap-1.5">
                    <button type="button" className="cursor-pointer rounded-full border bg-white/60 px-2 py-1 text-xs" onClick={() => navigator.clipboard.writeText(shareLink(file))}>Copy</button>
                    {isImg(file.contentType) && (
                      <>
                        <a href={"/tools/remove-bg?url=" + encodeURIComponent(file.url)} className="rounded-full border bg-white/60 px-2 py-1 text-xs" style={{ color: "#0F4C81" }}>BG</a>
                        <a href={"/tools/upscale?url=" + encodeURIComponent(file.url)} className="rounded-full border bg-white/60 px-2 py-1 text-xs" style={{ color: "#5b4bb4" }}>Upscale</a>
                      </>
                    )}
                    <button type="button" className="cursor-pointer rounded-full border border-red-100 bg-white/60 px-2 py-1 text-xs text-red-500" onClick={() => del([file.url])}>
                      {folderFilter === "trash" ? "Purge" : "Trash"}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {pending && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="mh-glass-strong w-full max-w-md p-6">
            <h2 className="text-lg font-semibold" style={{ color: "#1A2B3C" }}>{`Upload ${pending.length} file(s)`}</h2>
            <label className="mt-4 block text-sm">Folder
              <select className="mh-input mt-1" value={modalAlbum} onChange={(e) => setModalAlbum(e.target.value)}>
                {albums.filter((a) => a !== "trash").map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </label>
            <label className="mt-3 block text-sm">Expiry
              <select className="mh-input mt-1" value={modalExpiry} onChange={(e) => setModalExpiry(e.target.value)}>
                <option value="never">Never</option>
                <option value="1d">1 day</option>
                <option value="7d">7 days</option>
                <option value="30d">30 days</option>
              </select>
            </label>
            <div className="mt-5 flex flex-wrap gap-2">
              <button type="button" className="mh-btn mh-btn-primary px-4 py-2" disabled={uploading} onClick={confirmUpload}>
                {uploading ? "Uploading…" : "Upload"}
              </button>
              <button type="button" className="mh-btn mh-btn-outline px-4 py-2" disabled={uploading} onClick={() => setPending(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
