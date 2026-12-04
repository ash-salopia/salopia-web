// Exercise videos come from three places, all stored in the same
// video_url field so every copy path (library -> session, programmes,
// templates) carries them unchanged:
//  * a link (YouTube, Vimeo...)            "https://youtu.be/..."
//  * a coach's own uploaded file           ".../storage/v1/object/public/exercise-videos/..."
//  * a shared-library exercise (0146)      "musclewiki:123"
// For the shared library only the provider's exercise id is stored,
// never a video address: the player asks our server for the video when
// someone taps play (see /api/athlete-link/exercise-video/*).

export type VideoProvider = "musclewiki";

export const PROVIDER_LABEL: Record<VideoProvider, string> = { musclewiki: "MuscleWiki" };

export interface ProviderRef {
  provider: VideoProvider;
  id: string;
}

const REF_RE = /^(musclewiki):([A-Za-z0-9_-]{1,40})$/;

export function parseVideoRef(url: string | null | undefined): ProviderRef | null {
  const m = REF_RE.exec((url ?? "").trim());
  return m ? { provider: m[1] as VideoProvider, id: m[2] } : null;
}

export function makeVideoRef(provider: VideoProvider, id: string | number): string {
  return `${provider}:${id}`;
}

/** A playable video file (an upload, or a direct .mp4 link) rather than a page. */
export function isDirectVideoFile(url: string | null | undefined): boolean {
  const u = (url ?? "").trim().toLowerCase();
  if (!u) return false;
  if (u.includes("/storage/v1/object/public/exercise-videos/")) return true;
  return /\.(mp4|m4v|mov|webm)(\?|#|$)/.test(u);
}

/** The athlete share token when the page is the athlete app (/a/<token>/...). */
export function athleteTokenFromPath(pathname: string): string | null {
  const m = /^\/a\/([^/?#]+)/.exec(pathname);
  return m ? decodeURIComponent(m[1]) : null;
}

/** The public Home Programme code when the page is a /g/<code> link. */
export function publicCodeFromPath(pathname: string): string | null {
  const m = /^\/g\/([^/?#]+)/.exec(pathname);
  return m ? decodeURIComponent(m[1]) : null;
}

/** How a video_url should be described to a coach (forms, lists). */
export function describeVideo(url: string | null | undefined): string {
  const ref = parseVideoRef(url);
  if (ref) return `${PROVIDER_LABEL[ref.provider]} demo video`;
  if (isDirectVideoFile(url)) return "Your uploaded video";
  return (url ?? "").trim();
}
