import { createClient } from "@/lib/supabase-browser";
import { getMyOrganisationId } from "@/lib/data/athletes";
import { makeVideoRef, type VideoProvider } from "@/lib/exercise-video/refs";
import type { LibraryEntry } from "@/types";

// The shared exercise library (0146), read straight from our own
// exercise_catalogue table - browsing and searching never use the
// provider's API. RLS only returns rows to organisations that have the
// library switched on (organisations.exercise_video_provider).

export interface CatalogueExercise {
  provider: VideoProvider;
  provider_id: string;
  name: string;
  category: string | null;
  primary_muscles: string[];
  difficulty: string | null;
  video_count: number | null;
}

let providerCache: Promise<VideoProvider | null> | null = null;
let catalogueCache: Promise<CatalogueExercise[]> | null = null;

/** The organisation's video provider, or null (every organisation from before 0146). */
export function getMyVideoProvider(): Promise<VideoProvider | null> {
  if (!providerCache) {
    providerCache = (async () => {
      const supabase = createClient();
      const orgId = await getMyOrganisationId();
      const { data, error } = await supabase.from("organisations").select("exercise_video_provider").eq("id", orgId).maybeSingle();
      if (error) return null; // e.g. 0146 not run yet
      return (data?.exercise_video_provider as VideoProvider | null) ?? null;
    })().catch(() => null);
  }
  return providerCache;
}

/** Every exercise in the shared library (about 2,000 short rows), cached for the page's life. */
export function listCatalogue(): Promise<CatalogueExercise[]> {
  if (!catalogueCache) {
    catalogueCache = (async () => {
      if (!(await getMyVideoProvider())) return [];
      const supabase = createClient();
      const rows: CatalogueExercise[] = [];
      for (let from = 0; from < 20000; from += 1000) {
        const { data, error } = await supabase
          .from("exercise_catalogue")
          .select("provider, provider_id, name, category, primary_muscles, difficulty, video_count")
          .order("name", { ascending: true })
          .range(from, from + 999);
        if (error) throw error;
        rows.push(...((data ?? []) as CatalogueExercise[]));
        if (!data || data.length < 1000) break;
      }
      return rows;
    })().catch((e) => {
      catalogueCache = null;
      throw e;
    });
  }
  return catalogueCache;
}

export function catalogueRef(ex: Pick<CatalogueExercise, "provider" | "provider_id">): string {
  return makeVideoRef(ex.provider, ex.provider_id);
}

/**
 * Adds shared-library exercises to the coach's own library, with the
 * demo video linked by id. An exercise already in the library (same
 * name) is kept as it is - it only gains the demo video if it has no
 * video yet, so a coach's own video is never replaced.
 */
export async function addCatalogueToLibrary(
  exercises: CatalogueExercise[],
  library: LibraryEntry[]
): Promise<{ added: LibraryEntry[]; linked: LibraryEntry[]; skipped: number }> {
  const supabase = createClient();
  const organisation_id = await getMyOrganisationId();
  const byName = new Map(library.map((l) => [l.name.trim().toLowerCase(), l]));
  const toInsert: Record<string, unknown>[] = [];
  const linked: LibraryEntry[] = [];
  let skipped = 0;
  const seen = new Set<string>();

  for (const ex of exercises) {
    const key = ex.name.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const ref = catalogueRef(ex);
    const existing = byName.get(key);
    if (existing) {
      if (existing.video_url?.trim()) {
        skipped++;
        continue;
      }
      const { data, error } = await supabase
        .from("library_entries")
        .update({ video_url: ref, catalogue_ref: ref })
        .eq("id", existing.id)
        .select()
        .single();
      if (error) throw error;
      linked.push(data as LibraryEntry);
      continue;
    }
    toInsert.push({
      organisation_id,
      name: ex.name.trim(),
      types: [],
      video_url: ref,
      catalogue_ref: ref,
      sets: "",
      reps: "",
      time: "",
      rest: "",
      target_load: "",
      tempo: "2-0-2",
      notes: "",
      is_bodyweight: (ex.category ?? "").toLowerCase() === "bodyweight",
      each_side: false,
      use_percent_1rm: false,
    });
  }

  const added: LibraryEntry[] = [];
  for (let i = 0; i < toInsert.length; i += 200) {
    const { data, error } = await supabase.from("library_entries").insert(toInsert.slice(i, i + 200)).select();
    if (error) throw error;
    added.push(...((data ?? []) as LibraryEntry[]));
  }
  return { added, linked, skipped };
}

/** Points a library entry at a new video (the coach's own), optionally updating sessions from today. */
export async function replaceLibraryVideo(
  entry: LibraryEntry,
  newUrl: string,
  alsoProgrammed: boolean
): Promise<{ entry: LibraryEntry; sessionsUpdated: number }> {
  const supabase = createClient();
  // Remember where the shared-library video came from so the coach can switch back.
  const patch: Record<string, unknown> = { video_url: newUrl };
  if (!entry.catalogue_ref && entry.video_url && /^musclewiki:/.test(entry.video_url)) patch.catalogue_ref = entry.video_url;
  const { data, error } = await supabase.from("library_entries").update(patch).eq("id", entry.id).select().single();
  if (error) throw error;
  let sessionsUpdated = 0;
  if (alsoProgrammed) {
    const { data: n, error: rpcError } = await supabase.rpc("replace_programmed_video", {
      p_name: entry.name,
      p_old_url: entry.video_url ?? "",
      p_new_url: newUrl,
    });
    if (rpcError) throw rpcError;
    sessionsUpdated = Number(n) || 0;
  }
  return { entry: data as LibraryEntry, sessionsUpdated };
}

/** Sends one of the coach's own videos straight to Storage; returns its public link. */
export async function uploadExerciseVideo(file: File, onProgress?: (msg: string) => void): Promise<string> {
  onProgress?.(`Uploading ${file.name}…`);
  const res = await fetch("/api/exercise-videos/upload-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileName: file.name, size: file.size, type: file.type || guessVideoType(file.name) }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not start the upload");
  const supabase = createClient();
  const { error } = await supabase.storage.from("exercise-videos").uploadToSignedUrl(body.path, body.token, file, {
    contentType: file.type || guessVideoType(file.name),
  });
  if (error) throw new Error(error.message);
  return body.publicUrl as string;
}

export function guessVideoType(name: string): string {
  const ext = name.toLowerCase().split(".").pop();
  return ext === "mov" ? "video/quicktime" : ext === "webm" ? "video/webm" : ext === "m4v" ? "video/x-m4v" : "video/mp4";
}

/** Starter-library exercises this organisation doesn't have yet (Library page button). */
export async function standardLibraryMissingCount(): Promise<number> {
  const { missingStandardEntries } = await import("@/lib/standard-library-seed");
  return (await missingStandardEntries(createClient(), await getMyOrganisationId())).length;
}

/** Adds the missing starter-library exercises; never changes existing entries. */
export async function addStandardLibraryToMine(): Promise<{ added: number; alreadyHad: number }> {
  const { addStandardLibrary } = await import("@/lib/standard-library-seed");
  return addStandardLibrary(createClient(), await getMyOrganisationId(), { providerOn: !!(await getMyVideoProvider()) });
}
