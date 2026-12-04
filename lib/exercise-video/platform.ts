// Device family of a video play, for measuring API calls per play (0147).
export function platformFromUA(ua: string | null | undefined): string {
  const u = ua ?? "";
  if (/iPhone|iPad|iPod/.test(u) || (/Macintosh/.test(u) && /Mobile\//.test(u))) return "ios";
  if (/Android/.test(u)) return "android";
  if (/Edg\//.test(u)) return "edge";
  if (/Firefox\//.test(u)) return "firefox";
  if (/Chrome\//.test(u)) return "chrome-desktop";
  if (/Safari\//.test(u) && /Macintosh/.test(u)) return "safari-desktop";
  return "other";
}

