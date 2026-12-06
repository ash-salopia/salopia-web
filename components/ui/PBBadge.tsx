// "PB" in a small gold badge - the coach-side mark for a personal best
// (dashboard, profile, community feed, reports, slides), in place of the
// 🏆 emoji, which looked different on every device and doubled as the
// Challenges icon. Gold on purpose rather than the club's accent colour:
// a PB should always read as a PB, never as a button or link. The
// athlete's own PB celebration keeps its trophy.

export const PB_GOLD = "#F2B84B";

export default function PBBadge({ size = "sm", style }: { size?: "sm" | "md" | "lg"; style?: React.CSSProperties }) {
  const fontSize = size === "lg" ? 15 : size === "md" ? 13 : 11;
  return (
    <span
      aria-label="Personal best"
      style={{
        display: "inline-block",
        fontFamily: "'Barlow Condensed', sans-serif",
        fontWeight: 700,
        fontSize,
        letterSpacing: "0.06em",
        lineHeight: 1,
        padding: size === "lg" ? "4px 7px 3px" : "3px 5px 2px",
        borderRadius: 4,
        background: PB_GOLD,
        color: "#2a1d02",
        verticalAlign: "middle",
        flexShrink: 0,
        WebkitPrintColorAdjust: "exact",
        printColorAdjust: "exact",
        ...style,
      }}
    >
      PB
    </span>
  );
}
