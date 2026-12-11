// Where to send a coach after a sign-in link: only paths on this site.
// "//evil.com" or "@evil.com" after the origin would land a freshly
// signed-in coach on another website.
export function safeNext(next: string | null): string {
  return next && /^\/(?![/\\])/.test(next) ? next : "/";
}
