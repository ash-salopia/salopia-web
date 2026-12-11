"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase-browser";
import { getReviewContext, reviewCounts } from "@/lib/data/review";
import { isForumAdmin, modQueueCount } from "@/lib/data/forum-moderation";
import { getOrgSettings } from "@/lib/data/settings";
import type { ResolvedBranding } from "@/types/branding";
import { DEFAULT_BRANDING } from "@/types/branding";
import Avatar from "@/components/Avatar";
import Icon, { type IconName } from "@/components/ui/Icon";
import { useIsMobile } from "@/lib/use-is-mobile";
import SupportAgentChat from "@/components/SupportAgentChat";
import AutoReportRunner from "@/components/AutoReportRunner";
import { useSelectOnFocus } from "@/lib/use-select-on-focus";
import { CoachPermissionsProvider } from "@/lib/use-coach-permissions";
import { FULL_PERMISSIONS, type CoachPermissions } from "@/lib/coach-permissions";

const NAV_ITEMS: { href: string; label: string; icon: IconName }[] = [
  { href: "/dashboard",   label: "Dashboard",   icon: "dashboard" },
  { href: "/athletes",    label: "Athletes",    icon: "users" },
  { href: "/live",        label: "Live group",  icon: "live" },
  { href: "/community",   label: "Community",   icon: "chat" },
  { href: "/challenges",  label: "Challenges",  icon: "flag" },
  { href: "/documents",   label: "Documents",   icon: "folder" },
  { href: "/testing",     label: "Testing",     icon: "activity" },
  { href: "/sprints",     label: "Sprint Station", icon: "timer" },
  { href: "/templates",   label: "Templates",   icon: "file-text" },
  { href: "/programmes",  label: "Programmes",  icon: "calendar" },
  { href: "/review",      label: "Review",      icon: "clipboard" },
  { href: "/shop",        label: "Online Store", icon: "bag" },
  { href: "/library",     label: "Library",     icon: "dumbbell" },
  { href: "/reporting",   label: "Reporting",   icon: "bar-chart" },
  { href: "/settings",    label: "Settings",    icon: "sliders" },
  { href: "/forum",       label: "Coach Forum", icon: "forum" },
  { href: "/help",        label: "Help & FAQ",  icon: "help" },
];

type BillingBanner =
  | { type: "past_due"; daysLeft: number | null }
  | { type: "canceled" }
  // Free beta ending (lib/billing/beta.ts): "ending" = days until the
  // account goes read-only without a plan; "locked" = it has.
  | { type: "beta_ending"; daysLeft: number; date: string }
  | { type: "beta_locked" }
  | null;

export default function CoachShell({
  coachName,
  coachAvatarUrl = null,
  orgName,
  branding = DEFAULT_BRANDING,
  billingBanner = null,
  canManageStore = true,
  permissions = FULL_PERMISSIONS,
  children,
}: {
  coachName: string;
  coachAvatarUrl?: string | null;
  orgName: string;
  branding?: ResolvedBranding;
  billingBanner?: BillingBanner;
  /** Owner, or a coach given Online Store access (0126). */
  canManageStore?: boolean;
  /** Export / messaging / contact-details rules (0134). */
  permissions?: CoachPermissions;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  // "Need Help?" assistant - on every page except Help itself, which has
  // its own "Speak to an agent" buttons.
  const [helpOpen, setHelpOpen] = useState(false);
  const onHelpPage = pathname?.startsWith("/help");
  useSelectOnFocus();

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--accent", branding.primaryColor);
    root.style.setProperty("--accent-dim", branding.primaryColorDim);
  }, [branding.primaryColor, branding.primaryColorDim]);

  // Below this breakpoint the sidebar becomes an off-canvas drawer
  // (hidden by default, toggled via the header hamburger) rather than
  // an always-visible 220px column eating a third of a phone screen.
  // Desktop behaviour is untouched — isMobile is false until proven
  // otherwise, matching the pre-existing always-visible sidebar.
  const isMobile = useIsMobile();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [challengesEnabled, setChallengesEnabled] = useState(true);

  useEffect(() => {
    getOrgSettings().then((s) => setChallengesEnabled(s.challenges_enabled !== false)).catch(() => {});
  }, []);

  // Coach review (0153): shown once review is switched on for anything
  // this coach reviews or is reviewed on; badge = work waiting for them
  // plus outcomes they haven't read.
  const [review, setReview] = useState<{ show: boolean; count: number }>({ show: false, count: 0 });
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const ctx = await getReviewContext();
        if (!ctx || stop) return;
        const show = ctx.enabled && (ctx.isReviewer || ctx.myMode !== "off");
        const c = show ? await reviewCounts(ctx) : { toReview: 0, mine: 0 };
        if (!stop) setReview({ show, count: c.toReview + c.mine });
      } catch { /* leave as it was */ }
    };
    tick();
    const t = setInterval(() => { if (document.visibilityState === "visible") tick(); }, 60000);
    return () => { stop = true; clearInterval(t); };
  }, [pathname]);

  // Forum moderation (0154): VIS BUILD admins see how many forum posts
  // are waiting on the Coach Forum item.
  const [forumWaiting, setForumWaiting] = useState(0);
  useEffect(() => {
    let stop = false;
    let admin: boolean | null = null;
    const tick = async () => {
      try {
        if (admin === null) admin = await isForumAdmin();
        if (!admin || stop) return;
        const n = await modQueueCount();
        if (!stop) setForumWaiting(n);
      } catch { /* leave as it was */ }
    };
    tick();
    const t = setInterval(() => { if (document.visibilityState === "visible") tick(); }, 60000);
    return () => { stop = true; clearInterval(t); };
  }, [pathname]);

  const navItems = NAV_ITEMS.filter(
    (item) => (item.href !== "/challenges" || challengesEnabled) && (item.href !== "/shop" || canManageStore) && (item.href !== "/review" || review.show)
  );

  // Closing on navigation means the drawer never lingers open over the
  // next page — matches how a mobile nav drawer is expected to behave
  // (unlike the notes/voice review modals, there's no edit-in-progress
  // to protect here, so closing on an outside interaction is fine).
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  const handleSignOut = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  };

  // Inject branding CSS variables
  return (
    <div style={styles.app}>
      <header style={{ ...styles.header, ...(isMobile ? styles.headerMobile : {}) }}>
        <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 10 : 4, minWidth: 0 }}>
          {isMobile && (
            <button
              style={styles.hamburgerBtn}
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label="Toggle navigation"
            >
              ☰
            </button>
          )}
          {/* Logo / brand name */}
          <div style={{ ...styles.brand, ...(isMobile ? { minWidth: 0, flexShrink: 1 } : {}) }}>
            {branding.logoUrl ? (
              <img src={branding.logoUrl} alt={branding.displayName} style={isMobile ? styles.logoMobile : styles.logo} />
            ) : (
              <span style={{ color: "var(--accent)", ...(isMobile ? styles.brandTextMobile : {}) }}>{branding.displayName}</span>
            )}
            {branding.showOrgName && orgName && !isMobile && (
              <span style={styles.orgSeparator}>· {orgName}</span>
            )}
          </div>
        </div>

        <div style={{ ...styles.headerRight, ...(isMobile ? { gap: 10 } : {}) }}>
          {!onHelpPage && (
            <button style={{ ...styles.helpBtn, ...(isMobile ? styles.smallBtn : {}) }} onClick={() => setHelpOpen(true)}>
              {isMobile ? "Help?" : "Need Help?"}
            </button>
          )}
          {!isMobile && <Avatar name={coachName || "Coach"} avatarUrl={coachAvatarUrl} size={28} />}
          {!isMobile && <span style={styles.coachInfo}>{coachName || "Coach"}</span>}
          <button style={{ ...styles.signOutBtn, ...(isMobile ? styles.smallBtn : {}) }} onClick={handleSignOut}>Sign out</button>
        </div>
      </header>

      {billingBanner && (
        <Link href="/settings" style={styles.billingBanner}>
          {billingBanner.type === "canceled"
            ? "Your subscription is cancelled — the account is read-only. Tap to resubscribe."
            : billingBanner.type === "beta_ending"
            ? `The free beta is ending — choose a plan by ${billingBanner.date} (${billingBanner.daysLeft} day${billingBanner.daysLeft === 1 ? "" : "s"}) to keep making changes. Tap to see plans.`
            : billingBanner.type === "beta_locked"
            ? "The free beta has ended — your account is read-only until you choose a plan. Your data is all still here. Tap to choose."
            : billingBanner.daysLeft != null && billingBanner.daysLeft > 0
            ? `Payment failed — update your card within ${billingBanner.daysLeft} day${billingBanner.daysLeft === 1 ? "" : "s"} to avoid losing access. Tap to fix.`
            : "Payment failed — the account is now read-only until this is fixed. Tap to fix."}
        </Link>
      )}

      <div style={styles.body}>
        {isMobile && sidebarOpen && (
          <div style={styles.backdrop} onClick={() => setSidebarOpen(false)} />
        )}
        <aside
          style={{
            ...styles.sidebar,
            ...(isMobile
              ? {
                  ...styles.sidebarMobile,
                  transform: sidebarOpen ? "translateX(0)" : "translateX(-100%)",
                }
              : {}),
          }}
        >
          {navItems.map((item) => {
            const active = pathname?.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                style={{ ...styles.navItem, ...(active ? styles.navItemActive : {}) }}
              >
                <Icon name={item.icon} size={18} style={{ marginRight: 12, color: active ? "var(--accent)" : "var(--mute)" }} />
                {item.label}
                {item.href === "/review" && review.count > 0 && <span style={styles.navBadge}>{review.count}</span>}
                {item.href === "/forum" && forumWaiting > 0 && <span style={styles.navBadge}>{forumWaiting}</span>}
              </Link>
            );
          })}
        </aside>
        <main style={{ ...styles.main, ...(isMobile ? styles.mainMobile : {}) }}>
          <CoachPermissionsProvider value={permissions}>{children}</CoachPermissionsProvider>
          <AutoReportRunner />
        </main>
      </div>

      {helpOpen && (
        <SupportAgentChat
          page={pathname ?? undefined}
          onClose={() => setHelpOpen(false)}
          onOpenArticle={(id) => {
            setHelpOpen(false);
            router.push(`/help#${id}`);
          }}
        />
      )}

      {branding.showPoweredBy && (
        <div style={styles.poweredBy}>Powered by VISBUILD.CO.UK</div>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  app: { display: "flex", flexDirection: "column", minHeight: "100vh" },
  header: {
    height: 56,
    background: "var(--ink)",
    borderBottom: "1px solid var(--line)",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "0 16px",
    flexShrink: 0,
  },
  brand: {
    fontFamily: "'Barlow Condensed', sans-serif",
    fontWeight: 700,
    fontSize: 20,
    letterSpacing: 2,
    display: "flex",
    alignItems: "center",
    gap: 8,
  },
  logo: { height: 42, width: "auto", objectFit: "contain" },
  // Phones: smaller logo and more room between it, Help and Sign out.
  headerMobile: { padding: "0 12px", gap: 14 },
  logoMobile: { height: 38, width: "auto", maxWidth: "min(150px, 100%)", objectFit: "contain", display: "block" },
  brandTextMobile: { fontSize: 16, letterSpacing: 1, whiteSpace: "nowrap" },
  smallBtn: { padding: "6px 10px", fontSize: 12, whiteSpace: "nowrap" },
  orgSeparator: { fontSize: 14, fontWeight: 400, color: "var(--mute)", letterSpacing: 0 },
  headerRight: { display: "flex", alignItems: "center", gap: 12 },
  coachInfo: { fontSize: 13, color: "var(--mute)" },
  hamburgerBtn: {
    background: "transparent",
    border: "1px solid var(--line)",
    color: "var(--text)",
    borderRadius: 8,
    width: 34,
    height: 34,
    fontSize: 16,
    cursor: "pointer",
    flexShrink: 0,
  },
  billingBanner: {
    display: "block",
    background: "#2a1e00",
    color: "#F59E0B",
    fontSize: 13,
    fontWeight: 600,
    textAlign: "center",
    padding: "8px 16px",
    textDecoration: "none",
    borderBottom: "1px solid #F59E0B44",
    flexShrink: 0,
  },
  helpBtn: {
    background: "var(--accent-dim)",
    border: "1px solid var(--accent)",
    color: "var(--accent)",
    borderRadius: 8,
    padding: "6px 12px",
    fontSize: 13,
    fontWeight: 700,
    cursor: "pointer",
  },
  signOutBtn: {
    background: "transparent",
    border: "1px solid var(--line)",
    color: "var(--mute)",
    borderRadius: 8,
    padding: "6px 12px",
    fontSize: 13,
    cursor: "pointer",
  },
  body: { display: "flex", flex: 1, minHeight: 0 },
  sidebar: {
    width: 220,
    borderRight: "1px solid var(--line)",
    background: "var(--panel)",
    padding: 14,
    display: "flex",
    flexDirection: "column",
    gap: 4,
    flexShrink: 0,
  },
  navItem: {
    display: "flex",
    alignItems: "center",
    padding: "10px 12px",
    borderRadius: 9,
    color: "var(--mute)",
    textDecoration: "none",
    fontSize: 14,
    fontWeight: 600,
  },
  navBadge: {
    marginLeft: "auto",
    minWidth: 20,
    height: 20,
    padding: "0 6px",
    borderRadius: 999,
    background: "var(--accent)",
    color: "#0a1420",
    fontSize: 11,
    fontWeight: 800,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
  },
  navItemActive: {
    background: "var(--panel2)",
    color: "var(--text)",
    boxShadow: "inset 3px 0 0 var(--accent)",
  },
  // Off-canvas drawer on mobile — fixed over the content rather than an
  // in-flow flex sibling, so it doesn't eat width from `main` at all
  // while hidden. Slides via transform (set inline, alongside these
  // base styles) rather than being unmounted, so the slide animates.
  sidebarMobile: {
    position: "fixed",
    top: 56, // below the header
    left: 0,
    bottom: 0,
    zIndex: 50,
    boxShadow: "2px 0 16px rgba(0,0,0,.4)",
    transition: "transform 0.2s ease-out",
    overflowY: "auto",
  },
  backdrop: {
    position: "fixed",
    top: 56,
    left: 0,
    right: 0,
    bottom: 0,
    background: "rgba(6,9,12,.6)",
    zIndex: 40,
  },
  main: { flex: 1, minWidth: 0, overflowY: "auto", padding: 24 },
  // No minWidth:0 here — that's what let flexbox squeeze this column
  // down to whatever was left after the sidebar on a phone, wrapping
  // and overlapping content instead of just needing a sideways scroll.
  // Dropping it lets `main` keep its content's natural width and
  // overflow horizontally instead, which overflowX below then scrolls.
  mainMobile: { minWidth: undefined, overflowX: "auto", padding: 14 },
  poweredBy: { textAlign: "center", fontSize: 11, color: "var(--mute)", padding: "8px 0", borderTop: "1px solid var(--line)" },
};
