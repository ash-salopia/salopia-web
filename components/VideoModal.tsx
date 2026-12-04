"use client";

import { useEffect, useState } from "react";
import { extractYouTubeVideoId, youTubeEmbedUrl } from "@/lib/youtube-embed";
import { athleteTokenFromPath, isDirectVideoFile, parseVideoRef, publicCodeFromPath, PROVIDER_LABEL, type ProviderRef } from "@/lib/exercise-video/refs";

export default function VideoModal({
  videoUrl,
  title,
  onClose,
}: {
  videoUrl: string;
  title?: string;
  onClose: () => void;
}) {
  const ref = parseVideoRef(videoUrl);
  const videoId = ref ? null : extractYouTubeVideoId(videoUrl);
  const direct = !ref && !videoId && isDirectVideoFile(videoUrl);

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div style={styles.headerRow}>
          {title && <div style={styles.title}>{title}</div>}
          <button style={styles.closeBtn} onClick={onClose} aria-label="Close video">
            ×
          </button>
        </div>

        {ref ? (
          <ProviderVideo videoRef={ref} title={title} />
        ) : videoId ? (
          <div style={styles.playerWrap}>
            <iframe
              src={youTubeEmbedUrl(videoId)}
              title={title || "Exercise video"}
              style={styles.iframe}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          </div>
        ) : direct ? (
          // A coach's own uploaded video (0146) or a direct video file link.
          <video src={videoUrl} controls autoPlay playsInline style={styles.video} />
        ) : (
          // Not a recognised YouTube link — fall back to a plain
          // "open in new tab" link rather than failing silently or
          // showing a broken embed.
          <div style={styles.fallback}>
            <p style={styles.fallbackText}>
              This video can&apos;t be played inline, but you can open it directly.
            </p>
            <a href={videoUrl} target="_blank" rel="noopener noreferrer" style={styles.fallbackLink}>
              Open video ↗
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

interface Resolved {
  name: string | null;
  steps: string[];
  status: "ok" | "no_video" | "not_enabled" | "not_configured" | "limit" | "error";
  mode?: "stream" | "single_fetch";
  videos: { angle: string; gender: string; src: string }[];
}

const PREF_KEY = "visbuild.exerciseVideo.pref.v1";

function readPref(): { gender: string; angle: string } {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) || "{}");
    return { gender: p.gender === "female" ? "female" : "male", angle: p.angle === "side" ? "side" : "front" };
  } catch {
    return { gender: "male", angle: "front" };
  }
}

function savePref(p: { gender: string; angle: string }) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(p));
  } catch {
    // Private mode etc. - the choice just isn't remembered.
  }
}

const UNAVAILABLE: Record<string, string> = {
  no_video: "There's no demo video for this exercise.",
  not_enabled: "Demo videos aren't switched on for this account.",
  not_configured: "Demo videos aren't available yet.",
  limit: "Demo videos are paused for the rest of this month. Everything else works as normal.",
  error: "The demo video couldn't be loaded. Try again in a moment.",
};

// Shared-library exercise (0146/0147). Nothing is requested until play is
// pressed (opening this player is that press): then our server returns
// the steps and video links, and the chosen video streams through our
// server, which keeps the API key and counts every call. No thumbnails,
// no preloading of other angles, and no looping in normal streaming
// (each replay can cost calls) - the coach/athlete replays with the
// controls. In "single fetch" mode (only if MuscleWiki agrees) the clip
// is fetched once into memory while the player is open and loops free.
// The steps always show, so a missing video never stops anyone training.
function ProviderVideo({ videoRef, title }: { videoRef: ProviderRef; title?: string }) {
  const [data, setData] = useState<Resolved | null>(null);
  const [pref, setPref] = useState(readPref);
  const [failed, setFailed] = useState(false);
  const [retried, setRetried] = useState(false);
  const [reload, setReload] = useState(0);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Athletes and public Home Programme links have no login, so the page's
    // own token/code goes along to say who's watching.
    const token = athleteTokenFromPath(window.location.pathname);
    const code = publicCodeFromPath(window.location.pathname);
    const qs = new URLSearchParams({ ref: `${videoRef.provider}:${videoRef.id}` });
    if (token) qs.set("t", token);
    else if (code) qs.set("g", code);
    if (reload) qs.set("refresh", "1");
    fetch(`/api/athlete-link/exercise-video/resolve?${qs}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((body) => {
        if (cancelled) return;
        setFailed(false);
        setData({
          name: body.name ?? null,
          steps: Array.isArray(body.steps) ? body.steps : [],
          status: body.status ?? "error",
          mode: body.mode === "single_fetch" ? "single_fetch" : "stream",
          videos: Array.isArray(body.videos) ? body.videos : [],
        });
      })
      .catch(() => !cancelled && setData({ name: null, steps: [], status: "error", videos: [] }));
    return () => {
      cancelled = true;
    };
  }, [videoRef.provider, videoRef.id, reload]);

  const videos = data?.videos ?? [];
  const genders = [...new Set(videos.map((v) => v.gender))];
  const angles = [...new Set(videos.filter((v) => v.gender === pref.gender || !genders.includes(pref.gender)).map((v) => v.angle))];
  const video =
    videos.find((v) => v.gender === pref.gender && v.angle === pref.angle) ??
    videos.find((v) => v.gender === pref.gender) ??
    videos.find((v) => v.angle === pref.angle) ??
    videos[0];
  const singleFetch = data?.mode === "single_fetch";

  // Single fetch: one request for the whole clip, held in memory only
  // while this player shows it, released on close or when switching.
  useEffect(() => {
    if (!singleFetch || !video) return;
    let url: string | null = null;
    let cancelled = false;
    setBlobUrl(null);
    fetch(video.src, { cache: "no-store" })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((b) => {
        if (cancelled) return;
        url = URL.createObjectURL(b);
        setBlobUrl(url);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [singleFetch, video?.src]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return <div style={styles.loading}>Loading…</div>;

  const choose = (patch: Partial<typeof pref>) => {
    const next = { ...pref, ...patch };
    setPref(next);
    savePref(next);
    setFailed(false);
  };
  // A stored video link can go out of date: ask once for fresh links.
  const onVideoError = () => {
    if (!retried) {
      setRetried(true);
      setReload((n) => n + 1);
    } else setFailed(true);
  };
  const message = failed ? UNAVAILABLE.error : data.status === "ok" && video ? null : UNAVAILABLE[data.status] ?? UNAVAILABLE.error;

  return (
    <div>
      {message ? (
        <div style={styles.unavailable}>{message}</div>
      ) : singleFetch && !blobUrl ? (
        <div style={styles.loading}>Loading video…</div>
      ) : (
        <>
          <video
            key={singleFetch ? blobUrl! : video!.src}
            src={singleFetch ? blobUrl! : video!.src}
            controls
            autoPlay
            muted
            playsInline
            loop={singleFetch}
            preload="auto"
            onError={onVideoError}
            style={styles.video}
            aria-label={`${title || data.name || "Exercise"} demo video`}
          />
          {(genders.length > 1 || angles.length > 1) && (
            <div style={styles.choiceRow}>
              {genders.length > 1 &&
                genders.map((g) => (
                  <button key={g} style={{ ...styles.choice, ...(video!.gender === g ? styles.choiceOn : {}) }} onClick={() => choose({ gender: g })}>
                    {g === "female" ? "Female" : "Male"}
                  </button>
                ))}
              {angles.length > 1 &&
                angles.map((a) => (
                  <button key={a} style={{ ...styles.choice, ...(video!.angle === a ? styles.choiceOn : {}) }} onClick={() => choose({ angle: a })}>
                    {a === "side" ? "Side" : "Front"}
                  </button>
                ))}
            </div>
          )}
        </>
      )}
      {data.steps.length > 0 && (
        <ol style={styles.steps}>
          {data.steps.map((s, i) => (
            <li key={i} style={styles.step}>{s}</li>
          ))}
        </ol>
      )}
      <div style={styles.credit}>
        Exercise data and videos provided by{" "}
        <a href="https://musclewiki.com" target="_blank" rel="noopener noreferrer" style={styles.creditLink}>
          {PROVIDER_LABEL[videoRef.provider]}.com
        </a>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  overlay: {
    position: "fixed",
    inset: 0,
    background: "rgba(6,9,12,.85)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 70,
    padding: 16,
  },
  modal: {
    background: "var(--panel)",
    border: "1px solid var(--line)",
    borderRadius: 16,
    padding: 14,
    width: "100%",
    maxWidth: 720,
    maxHeight: "92vh",
    overflowY: "auto",
  },
  headerRow: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  title: { fontSize: 14, fontWeight: 700, color: "var(--text)" },
  closeBtn: { background: "transparent", border: "none", color: "var(--mute)", fontSize: 22, cursor: "pointer" },
  playerWrap: {
    position: "relative",
    width: "100%",
    paddingBottom: "56.25%", // 16:9 aspect ratio
    borderRadius: 10,
    overflow: "hidden",
    background: "#000",
  },
  iframe: { position: "absolute", inset: 0, width: "100%", height: "100%", border: "none" },
  video: { width: "100%", maxHeight: "60vh", borderRadius: 10, background: "#000", display: "block" },
  loading: { padding: "40px 0", textAlign: "center", color: "var(--mute)", fontSize: 13 },
  unavailable: {
    padding: "18px 14px",
    borderRadius: 10,
    background: "var(--panel-2, rgba(255,255,255,.04))",
    border: "1px dashed var(--line)",
    color: "var(--mute)",
    fontSize: 13,
    textAlign: "center",
  },
  choiceRow: { display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 },
  choice: {
    background: "transparent",
    border: "1px solid var(--line)",
    color: "var(--mute)",
    borderRadius: 999,
    padding: "4px 12px",
    fontSize: 12,
    cursor: "pointer",
  },
  choiceOn: { borderColor: "var(--accent)", color: "var(--accent)", fontWeight: 700 },
  steps: { margin: "12px 0 0", paddingLeft: 20, color: "var(--text)", fontSize: 13, lineHeight: 1.5 },
  step: { marginBottom: 6 },
  credit: { marginTop: 10, fontSize: 11, color: "var(--mute)" },
  creditLink: { color: "var(--mute)", textDecoration: "underline" },
  fallback: { textAlign: "center", padding: "30px 0" },
  fallbackText: { fontSize: 13, color: "var(--mute)", marginBottom: 12 },
  fallbackLink: {
    display: "inline-block",
    background: "var(--accent)",
    color: "#0a1420",
    borderRadius: 10,
    padding: "10px 18px",
    fontSize: 14,
    fontWeight: 700,
    textDecoration: "none",
  },
};
