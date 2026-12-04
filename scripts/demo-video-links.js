// Demo seed helper: the demo video for each exercise name, so sessions
// the seed scripts add keep showing ▶ in the athlete app. Taken from the
// demo library first (e.g. "musclewiki:8" for Barbell Back Squat), then
// from any existing demo session exercise that has one (names that
// aren't in the library, like "Nordic Hamstring Curl").
async function loadDemoVideoLinks(sb, orgId) {
  const links = new Map();
  const { data: lib } = await sb.from("library_entries").select("name, video_url").eq("organisation_id", orgId);
  for (const l of lib ?? []) if (l.video_url) links.set(l.name.trim().toLowerCase(), l.video_url);
  const { data: aths } = await sb.from("athletes").select("id").eq("organisation_id", orgId);
  const athIds = (aths ?? []).map((a) => a.id);
  if (!athIds.length) return links;
  const sessionIds = [];
  for (let f = 0; ; f += 1000) {
    const { data } = await sb.from("sessions").select("id").in("athlete_id", athIds).range(f, f + 999);
    sessionIds.push(...(data ?? []).map((s) => s.id));
    if (!data || data.length < 1000) break;
  }
  for (let i = 0; i < sessionIds.length; i += 150) {
    for (let f = 0; ; f += 1000) {
      const { data } = await sb.from("session_exercises").select("name, video_url")
        .in("session_id", sessionIds.slice(i, i + 150)).neq("video_url", "").not("video_url", "is", null).range(f, f + 999);
      for (const e of data ?? []) {
        const key = e.name.trim().toLowerCase();
        if (!links.has(key)) links.set(key, e.video_url);
      }
      if (!data || data.length < 1000) break;
    }
  }
  return links;
}

module.exports = { loadDemoVideoLinks };
