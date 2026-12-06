// Label for a feature shown ahead of release as a preview (0148
// organisations.feature_previews - the demo account's load monitoring /
// return to play). Plain hex colours so it reads the same in the dark app,
// the light report and print.

const TEXT = "Coming soon: training load and return-to-play monitoring is in the pipeline for a future release and isn't currently active. Shown here as a preview.";

export default function ComingSoonNote({ compact = false, style }: { compact?: boolean; style?: React.CSSProperties }) {
  if (compact) {
    return (
      <span title={TEXT} style={{ display: "inline-block", fontSize: 10, fontWeight: 700, letterSpacing: "0.04em", color: "#b45309", background: "#fef3c7", border: "1px solid #f59e0b", borderRadius: 999, padding: "1px 7px", marginLeft: 8, verticalAlign: "middle", textTransform: "uppercase", ...style }}>
        Coming soon · preview
      </span>
    );
  }
  return (
    <div style={{ fontSize: 12, lineHeight: 1.45, color: "#92400e", background: "#fef3c7", border: "1px solid #f59e0b", borderRadius: 8, padding: "8px 12px", margin: "6px 0 10px", ...style }}>
      <b>Coming soon</b> - training load and return-to-play monitoring is in the pipeline for a future release and isn&apos;t currently active. Shown here as a preview.
    </div>
  );
}
