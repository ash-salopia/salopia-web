// Keeps an org's logo visible on whatever it's placed on. A white logo
// on a transparent PNG vanishes on a white report; a navy one vanishes
// on a dark header. We look at the logo's own pixels once (on upload,
// stored as branding.logo_tone; or on the fly in the browser for logos
// uploaded before this existed) and put a contrasting backing behind it
// only when it needs one. The owner can override it in Settings ->
// Branding (branding.logo_backdrop).

import type { LogoBackdrop, LogoTone, ResolvedBranding } from "@/types/branding";

export const LOGO_DARK_BACKING = "#151b24";

export const LOGO_BACKDROP_OPTIONS: { value: LogoBackdrop; label: string }[] = [
  { value: "auto", label: "Automatic (based on the logo's colours)" },
  { value: "dark", label: "Always on a dark background" },
  { value: "white", label: "Always on a white background" },
  { value: "none", label: "No background" },
];

/**
 * "light" = mostly light colours on a see-through background (needs a
 * dark backing on white), "dark" = dark colours on see-through (needs a
 * white backing on dark), "opaque" = the image has its own solid
 * background, so it never needs one. null if the image can't be read.
 */
export function detectLogoTone(src: string): Promise<LogoTone | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const W = 64, H = Math.max(1, Math.round((64 * (img.naturalHeight || 64)) / (img.naturalWidth || 64)));
        const c = document.createElement("canvas");
        c.width = W; c.height = H;
        const ctx = c.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, W, H);
        const d = ctx.getImageData(0, 0, W, H).data;
        let see = 0, lum = 0, weight = 0;
        for (let i = 0; i < d.length; i += 4) {
          const a = d[i + 3] / 255;
          if (a < 0.9) see++;
          if (a < 0.1) continue;
          lum += a * ((0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255);
          weight += a;
        }
        const pixels = d.length / 4;
        if (see / pixels < 0.04 || !weight) return resolve("opaque");
        resolve(lum / weight > 0.6 ? "light" : "dark");
      } catch {
        resolve(null); // cross-origin image without CORS - can't read pixels
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

const cache = new Map<string, Promise<LogoTone | null>>();

/** Fills in logoTone for a logo uploaded before tones were stored. Browser only. */
export async function withLogoTone(b: ResolvedBranding): Promise<ResolvedBranding> {
  if (!b.logoUrl || b.logoTone) return b;
  if (!cache.has(b.logoUrl)) cache.set(b.logoUrl, detectLogoTone(b.logoUrl));
  const tone = await cache.get(b.logoUrl)!;
  return tone ? { ...b, logoTone: tone } : b;
}

/**
 * Backing colour to put behind the logo on a light or dark surface, or
 * null for none.
 */
export function logoBacking(b: ResolvedBranding, surface: "light" | "dark"): string | null {
  if (b.logoBackdrop === "dark") return LOGO_DARK_BACKING;
  if (b.logoBackdrop === "white") return "#ffffff";
  if (b.logoBackdrop === "none") return null;
  if (b.logoTone === "light" && surface === "light") return LOGO_DARK_BACKING;
  if (b.logoTone === "dark" && surface === "dark") return "#ffffff";
  return null;
}

/** Inline CSS for the logo <img> in an HTML-string report. */
export function logoBackingCss(b: ResolvedBranding, surface: "light" | "dark"): string {
  const bg = logoBacking(b, surface);
  // print-color-adjust: browsers drop background colours when printing
  // (to save ink), which took the backing away in the print preview and
  // left a white logo invisible on white paper.
  return bg ? `background:${bg};border-radius:8px;padding:6px 10px;-webkit-print-color-adjust:exact;print-color-adjust:exact;` : "";
}
