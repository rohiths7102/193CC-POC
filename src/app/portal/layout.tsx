import { requireUser } from "@/server/auth";
import { paymentsLive } from "@/server/payments/stripe";
import { PortalShell, type NavItem } from "@/components/sidebar";
import { titleCase } from "@/lib/utils";
import { unreadCount } from "@/server/notify";

const NAV: Record<string, NavItem[]> = {
  MEMBER: [
    { href: "/portal/dashboard", label: "Dashboard", icon: "dashboard" },
    { href: "/portal/membership", label: "Membership & wallet", icon: "membership" },
    { href: "/portal/mentoring", label: "Mentoring", icon: "mentoring" },
    { href: "/portal/summit", label: "Summit", icon: "summit" },
    { href: "/portal/content", label: "Article & video", icon: "content" },
    { href: "/portal/pitch", label: "Investor pitch", icon: "pitch" },
    { href: "/portal/profile", label: "Public profile", icon: "profile" },
    { href: "/portal/news", label: "News & networking", icon: "news" },
  ],
  ADMIN: [
    { href: "/portal/admin", label: "Overview", icon: "overview" },
    { href: "/portal/admin/activity", label: "Activity", icon: "activity" },
    { href: "/portal/admin/verification", label: "Verification", icon: "verification" },
    { href: "/portal/admin/members", label: "Members", icon: "members" },
    { href: "/portal/admin/payments", label: "Payments & wallet", icon: "payments" },
    { href: "/portal/admin/summit", label: "Summit console", icon: "summit-console" },
    { href: "/portal/admin/dealflow", label: "Deal-flow", icon: "dealflow" },
    { href: "/portal/admin/approvals", label: "Approvals", icon: "approvals" },
    { href: "/portal/admin/gallery", label: "Gallery", icon: "gallery" },
    { href: "/portal/admin/reports", label: "Reports", icon: "reports" },
    { href: "/portal/admin/audit", label: "Audit log", icon: "audit" },
    { href: "/portal/admin/emails", label: "Email log", icon: "emails" },
    { href: "/portal/admin/assistant", label: "AI assistant", icon: "assistant" },
    { href: "/portal/admin/settings", label: "Settings", icon: "settings" },
  ],
  SALES_REP: [
    { href: "/portal/sales", label: "Pipeline", icon: "pipeline" },
    { href: "/portal/admin/verification", label: "Verification", icon: "verification" },
    { href: "/portal/admin/summit", label: "Summit console", icon: "summit-console" },
    { href: "/portal/sales/enrol", label: "Manual enrolment", icon: "enrol" },
  ],
  MENTOR: [{ href: "/portal/mentor", label: "My members", icon: "sessions" }],
  INVESTOR: [{ href: "/portal/investor", label: "Deal-flow", icon: "dealflow" }],
  CONSULTANT: [
    { href: "/portal/consultant", label: "My members", icon: "sessions" },
    { href: "/portal/consultant/articles", label: "Article drafts", icon: "content" },
  ],
};

// Each console page names itself in the browser tab; none is ever indexed.
export const metadata = {
  title: { default: "Member portal", template: "%s · 193 CC portal" },
  robots: { index: false, follow: false },
};

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  // Everyone has the bell; the count is how many they have not read.
  const nav: NavItem[] = [
    ...(NAV[user.role] ?? []),
    { href: "/portal/notifications", label: "Notifications", icon: "notifications", badge: await unreadCount(user.id) },
  ];
  return (
    <PortalShell
      nav={nav}
      user={{ name: user.name, email: user.email }}
      roleLabel={titleCase(user.role)}
      // Shown only while it is true: staff must never mistake a simulated
      // payment for money received.
      notice={paymentsLive() ? undefined : "Payments are simulated — no money is being taken"}
    >
      {children}
    </PortalShell>
  );
}
