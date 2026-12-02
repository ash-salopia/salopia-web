"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase-browser";

// First-run checklist for a new coach (job 10, Dec 2026), at the top of the
// Dashboard. Each step ticks itself off from real data, so it disappears on
// its own once the account is up and running - existing clubs never see it.
// "Send their link" can't be detected (athletes have no log-in), so it ticks
// when the coach copies a link from here, or once an athlete has logged.
// Dismissing it is remembered per coach, per browser. It also goes once an
// athlete has logged anything - by then the account is clearly up and running.

type Step = { key: string; title: string; detail: string; done: boolean; href?: string; action?: React.ReactNode };

const DISMISS_KEY = "vb-getting-started-dismissed";
const LINK_KEY = "vb-getting-started-link-sent";

function readFlag(key: string): boolean {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}
function writeFlag(key: string) {
  try { localStorage.setItem(key, "1"); } catch { /* private mode - fine */ }
}

export default function GettingStarted() {
  const [state, setState] = useState<{
    branded: boolean;
    firstAthlete: { id: string; name: string; share_token: string } | null;
    hasSession: boolean;
    hasLogged: boolean;
  } | null>(null);
  const [dismissed, setDismissed] = useState(true);
  const [linkSent, setLinkSent] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setDismissed(readFlag(DISMISS_KEY));
    setLinkSent(readFlag(LINK_KEY));
    const supabase = createClient();
    (async () => {
      const [org, athletes, sessions, rpe, pbs, logs] = await Promise.all([
        supabase.from("organisations").select("branding").maybeSingle(),
        supabase.from("athletes").select("id, name, share_token").eq("archived", false).order("created_at").limit(1),
        supabase.from("sessions").select("id").limit(1),
        supabase.from("sessions").select("id").not("rpe", "is", null).limit(1),
        supabase.from("personal_bests").select("id").limit(1),
        supabase.from("session_exercises").select("log").not("log", "is", null).order("created_at", { ascending: false }).limit(200),
      ]);
      const b = (org.data?.branding ?? {}) as { logo_url?: string; primary_color?: string };
      const loggedSet = (logs.data ?? []).some((r) => Array.isArray(r.log) && (r.log as { done?: boolean }[]).some((x) => x?.done));
      setState({
        branded: !!(b.logo_url || b.primary_color),
        firstAthlete: athletes.data?.[0] ?? null,
        hasSession: !!sessions.data?.length,
        hasLogged: !!rpe.data?.length || !!pbs.data?.length || loggedSet,
      });
    })().catch(() => setState(null));
  }, []);

  if (!state || dismissed) return null;

  const copyLink = async () => {
    if (!state.firstAthlete) return;
    const url = `${window.location.origin}/a/${state.firstAthlete.share_token}`;
    try { await navigator.clipboard.writeText(url); } catch { window.prompt("Copy this link and send it to your athlete:", url); }
    writeFlag(LINK_KEY);
    setLinkSent(true);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const steps: Step[] = [
    {
      key: "brand",
      title: "Add your logo and colours",
      detail: "Your athletes and reports see your branding.",
      done: state.branded,
      href: "/settings",
    },
    {
      key: "athlete",
      title: "Add your first athlete",
      detail: "Name is all you need to start. Date of birth unlocks age-matched testing norms.",
      done: !!state.firstAthlete,
      href: "/athletes",
    },
    {
      key: "session",
      title: "Give them a session",
      detail: "Build one on their calendar - type it, say it, or load a programme or template.",
      done: state.hasSession,
      href: state.firstAthlete ? `/athletes/${state.firstAthlete.id}` : "/athletes",
    },
    {
      key: "link",
      title: "Send them their private link",
      detail: "No password or app store - they open the link and add it to their home screen.",
      done: linkSent || state.hasLogged,
      action: state.firstAthlete ? (
        <button style={s.actionBtn} onClick={copyLink}>{copied ? "✓ Copied" : `Copy ${state.firstAthlete.name.split(" ")[0]}'s link`}</button>
      ) : undefined,
    },
    {
      key: "logged",
      title: "Your athlete logs their first set",
      detail: "You'll see it on this Dashboard, with any PBs and their session RPE.",
      done: state.hasLogged,
    },
  ];

  const doneCount = steps.filter((x) => x.done).length;
  // Athletes already logging = past onboarding, even if branding was skipped
  // (established clubs shouldn't suddenly get a checklist).
  if (doneCount === steps.length || state.hasLogged) return null;
  const next = steps.find((x) => !x.done)?.key;

  return (
    <div style={s.card}>
      <div style={s.head}>
        <div>
          <div style={s.title}>Getting started</div>
          <div style={s.sub}>{doneCount} of {steps.length} done</div>
        </div>
        <button style={s.hideBtn} onClick={() => { writeFlag(DISMISS_KEY); setDismissed(true); }}>Hide</button>
      </div>
      <div style={s.bar}><div style={{ ...s.barFill, width: `${(doneCount / steps.length) * 100}%` }} /></div>
      <ol style={s.list}>
        {steps.map((step) => {
          const isNext = step.key === next;
          const body = (
            <>
              <span style={{ ...s.tick, ...(step.done ? s.tickDone : isNext ? s.tickNext : {}) }}>{step.done ? "✓" : ""}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ ...s.stepTitle, ...(step.done ? s.stepTitleDone : {}) }}>{step.title}</span>
                {!step.done && <span style={s.stepDetail}>{step.detail}</span>}
              </span>
            </>
          );
          return (
            <li key={step.key} style={{ ...s.step, ...(isNext ? s.stepNext : {}) }}>
              {step.href && !step.done ? <Link href={step.href} style={s.stepLink}>{body}<span style={s.arrow}>→</span></Link> : <div style={s.stepLink}>{body}</div>}
              {!step.done && step.action}
            </li>
          );
        })}
      </ol>
      <div style={s.foot}>Stuck? <Link href="/help" style={s.footLink}>Help &amp; FAQ</Link> or the Need Help? button, top right.</div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  card: { background: "var(--panel)", border: "1px solid var(--accent)", borderRadius: 14, padding: 16, marginBottom: 18 },
  head: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 },
  title: { fontFamily: "'Barlow Condensed', sans-serif", fontSize: 20, fontWeight: 700, color: "var(--text)" },
  sub: { fontSize: 12, color: "var(--mute)", marginTop: 2 },
  hideBtn: { background: "transparent", border: "1px solid var(--line)", color: "var(--mute)", borderRadius: 8, padding: "5px 10px", fontSize: 12, cursor: "pointer", flexShrink: 0 },
  bar: { height: 6, background: "var(--ink)", borderRadius: 3, margin: "12px 0 6px", overflow: "hidden" },
  barFill: { height: "100%", background: "var(--accent)", borderRadius: 3, transition: "width 0.3s" },
  list: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 4 },
  step: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", borderRadius: 10, padding: "6px 8px" },
  stepNext: { background: "var(--ink)" },
  stepLink: { display: "flex", alignItems: "center", gap: 10, flex: 1, minWidth: 220, color: "inherit", textDecoration: "none" },
  tick: { width: 22, height: 22, borderRadius: "50%", border: "2px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 800, flexShrink: 0 },
  tickDone: { background: "var(--accent)", borderColor: "var(--accent)", color: "#0a1420" },
  tickNext: { borderColor: "var(--accent)" },
  stepTitle: { display: "block", fontSize: 14, fontWeight: 600, color: "var(--text)" },
  stepTitleDone: { color: "var(--mute)", fontWeight: 500, textDecoration: "line-through" },
  stepDetail: { display: "block", fontSize: 12, color: "var(--mute)", marginTop: 2, lineHeight: 1.4 },
  arrow: { color: "var(--accent)", fontWeight: 700, flexShrink: 0 },
  actionBtn: { background: "var(--accent)", color: "#0a1420", border: "none", borderRadius: 8, padding: "7px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer" },
  foot: { fontSize: 12, color: "var(--mute)", marginTop: 10 },
  footLink: { color: "var(--accent)", textDecoration: "none", fontWeight: 600 },
};
