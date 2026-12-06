"use client";

import Link from "next/link";
import { featurePlanName, type Feature } from "@/lib/billing/features";
import { UPGRADE_HREF } from "@/lib/billing/live-group-limits";
import Icon from "@/components/ui/Icon";

// "Available on the Squad plan" note shown in place of a feature the
// organisation's plan doesn't include (lib/billing/features.ts).
export default function PlanLock({ feature, what }: { feature: Feature; what?: string }) {
  return (
    <div style={s.box}>
      <span style={s.badge}><Icon name="lock" size={11} style={{ marginRight: 4 }} />{featurePlanName(feature)}</span>
      <span style={s.text}>
        {what ? `${what} is` : "This is"} available on the {featurePlanName(feature)} plan and above.
      </span>
      <Link href={UPGRADE_HREF} style={s.link}>See plans</Link>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  box: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: "var(--panel)", border: "1px dashed var(--line)", borderRadius: 10, padding: "10px 12px" },
  badge: { fontSize: 11, fontWeight: 700, color: "var(--accent)", background: "var(--accent-dim)", borderRadius: 6, padding: "3px 8px" },
  text: { fontSize: 13, color: "var(--mute)", flex: 1, minWidth: 180 },
  link: { fontSize: 13, fontWeight: 700, color: "var(--accent)", textDecoration: "none" },
};
