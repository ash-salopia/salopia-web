"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { createClient } from "@/lib/supabase-browser";
import { getOrgSettings } from "@/lib/data/settings";
import { generateReport, type ReportData } from "@/lib/data/reports";
import { getMyBranding } from "@/lib/data/branding";
import { getAthleteContact } from "@/lib/data/athlete-contact";
import { listGroupMembers } from "@/lib/data/groups";
import { computeSquadComparison, type SquadComparisonContext } from "@/lib/squad-comparison";
import { reportAiBody } from "@/lib/report-ai-request";
import { claimNextAutoRequest, releaseAutoRequest, requestReportOptions } from "@/lib/data/report-requests";
import { markScheduledReportSent } from "@/lib/data/report-shares";
import type { ReportOptions } from "@/lib/report-options";
import type { ReportRequest } from "@/lib/report-requests";
import type { ResolvedBranding } from "@/types/branding";

// Auto-send for athlete report requests (0135, Settings -> Reports ->
// "Send it automatically"). Reports are built in the browser (the
// charts only draw in a real page), so the coach app does it: while
// any coach page is open, this checks every few minutes for a waiting
// request, claims it (so two open apps can't both send it), builds the
// exact same report a coach would - off screen, using ReportModal
// itself - and sends it to the athlete's app. Anything that fails goes
// back in the queue, and after 3 tries onto the Dashboard to-do list.

// Loaded only when there's a report to build - keeps the 1,900-line
// report out of every coach page's bundle.
const ReportModal = dynamic(() => import("@/components/ReportModal"), { ssr: false });

const CHECK_EVERY_MS = 3 * 60 * 1000;

interface Job {
  req: ReportRequest;
  data: ReportData;
  options: ReportOptions;
  athleteName: string;
  athleteGroup?: string;
  branding: ResolvedBranding;
  emailContact: boolean;
  squad: SquadComparisonContext[] | null;
  ai: { summary: string; themes: string; verdict?: any } | null;
  aiLoading: boolean;
}

export default function AutoReportRunner() {
  const [job, setJob] = useState<Job | null>(null);
  const busy = useRef(false);

  const finish = useCallback(() => {
    busy.current = false;
    setJob(null);
  }, []);

  useEffect(() => {
    const tick = async () => {
      if (busy.current || document.hidden) return;
      busy.current = true;
      let req: ReportRequest | null = null;
      try {
        const settings = await getOrgSettings().catch(() => null);
        if (!settings?.report_requests_enabled || settings.report_request_mode !== "auto") return void (busy.current = false);
        req = await claimNextAutoRequest();
        if (!req) return void (busy.current = false);

        const supabase = createClient();
        const [options, data, branding, athleteRes, contact] = await Promise.all([
          requestReportOptions(req),
          generateReport(req.athlete_id, req.range_start, req.range_end, { visuals: true }),
          getMyBranding(),
          supabase.from("athletes").select("name, group").eq("id", req.athlete_id).single(),
          getAthleteContact(req.athlete_id).catch(() => null),
        ]);
        if (!athleteRes.data) throw new Error("Athlete not found");

        let squad: SquadComparisonContext[] | null = null;
        if (options.squadComparison && options.squadComparisonGroupId) {
          try {
            const members = await listGroupMembers(options.squadComparisonGroupId);
            const memberReports = await Promise.all(
              members.map(async (m) => ({ athleteId: m.athlete_id, data: await generateReport(m.athlete_id, req!.range_start, req!.range_end) }))
            );
            squad = computeSquadComparison(req.athlete_id, memberReports, options.squadComparisonMetrics);
          } catch {
            squad = null;
          }
        }

        const wantsAi = options.aiSummary || options.coachVerdict !== false;
        const base: Job = {
          req,
          data,
          options,
          athleteName: athleteRes.data.name,
          athleteGroup: athleteRes.data.group ?? undefined,
          branding,
          emailContact: settings.report_request_email_contact && !!contact?.hasEmail,
          squad,
          ai: null,
          aiLoading: wantsAi,
        };
        setJob(base);
        if (wantsAi) {
          const claimed = req;
          fetch("/api/training-report-ai", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(reportAiBody(claimed.athlete_id, claimed.range_start, claimed.range_end, options)),
          })
            .then((res) => (res.ok ? res.json() : Promise.reject(new Error("AI request failed"))))
            .then((json) => setJob((j) => (j && j.req.id === claimed.id ? { ...j, ai: { summary: json.summary, themes: json.themes, verdict: json.verdict }, aiLoading: false } : j)))
            .catch(() => setJob((j) => (j && j.req.id === claimed.id ? { ...j, ai: { summary: "", themes: "" }, aiLoading: false } : j)));
        }
      } catch (e) {
        if (req) await releaseAutoRequest(req, e instanceof Error ? e.message : "Could not build the report").catch(() => {});
        finish();
      }
    };
    tick();
    const iv = setInterval(tick, CHECK_EVERY_MS);
    const onVisible = () => { if (!document.hidden) tick(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [finish]);

  const onReady = useCallback(
    async (r: { build: (style: "white" | "colour") => string | null; summary: any; verdictMissing: boolean }) => {
      if (!job) return;
      const { req } = job;
      try {
        // Never send a report with an empty Coach's Verdict (AI down or
        // over its daily limit) - leave it for another try / the coach.
        if (r.verdictMissing) throw new Error("The AI Coach's Verdict wasn't available");
        const html = r.build("colour");
        if (!html) throw new Error("Couldn't read the built report");
        const s = r.summary;
        const res = await fetch("/api/reports/share", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({
            athleteId: req.athlete_id,
            html,
            title: `${job.athleteName} - Training Report (${req.range_label})`,
            rangeLabel: req.range_label,
            style: "colour",
            showInApp: true,
            message: job.emailContact ? `Here's the training report ${job.athleteName.split(" ")[0]} asked for.` : "",
            emailTo: [],
            useSavedContact: job.emailContact,
            summary: s ? { sessionsCompleted: s.sessionsCompleted, sessionsAssigned: s.sessionsAssigned, completionPct: s.completionPct, pbCount: s.pbCount, avgRpe: s.avgRpe } : null,
          }),
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Sending failed");
        markScheduledReportSent(req.athlete_id).catch(() => {});
      } catch (e) {
        await releaseAutoRequest(req, e instanceof Error ? e.message : "Sending failed").catch(() => {});
      } finally {
        finish();
      }
    },
    [job, finish]
  );

  if (!job) return null;
  return (
    // Off screen but laid out (the charts need real sizes). The transform
    // makes this the containing block for the modal's position:fixed
    // overlay, so nothing appears over the coach's page.
    <div
      aria-hidden="true"
      // @ts-expect-error - inert is a valid HTML attribute; React 19 types lag
      inert=""
      style={{ position: "fixed", top: 0, left: 0, width: 1000, height: 900, overflow: "hidden", transform: "translateX(-200vw)", opacity: 0, pointerEvents: "none" }}
    >
      <ReportModal
        key={job.req.id}
        data={job.data}
        athleteName={job.athleteName}
        athleteGroup={job.athleteGroup}
        options={job.options}
        aiSummary={job.ai}
        aiLoading={job.aiLoading}
        squadComparison={job.squad}
        branding={job.branding}
        contentId={`auto-report-${job.req.id}`}
        onReady={onReady}
        onClose={() => {}}
      />
    </div>
  );
}
