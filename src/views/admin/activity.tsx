import Link from "next/link";
import { Download } from "lucide-react";
import { requireUser } from "@/server/auth";
import { can } from "@/server/rbac";
import { activity, RANGES, type Range } from "@/server/activity";
import { GlassCard, Empty } from "@/components/ui";
import { PageFx } from "@/components/motion";
import { Bars } from "@/components/charts";
import { cn, gbp, ukDate } from "@/lib/utils";

/** A change against the previous period, in words a screen reader can say. */
function Change({ now, before }: { now: number; before: number }) {
  if (before === 0) return <span className="text-xs text-mist">{now === 0 ? "no change" : "new this period"}</span>;
  const pct = Math.round(((now - before) / before) * 100);
  return <span className="text-xs text-mist">{pct === 0 ? "no change" : `${pct > 0 ? "up" : "down"} ${Math.abs(pct)}% on the period before`}</span>;
}

function Kpi({ label, value, now, before }: { label: string; value: string; now: number; before: number }) {
  return (
    <GlassCard className="p-5">
      <p className="text-xs uppercase tracking-widest text-mist">{label}</p>
      <p className="mt-2 font-display text-3xl text-ivory-50">{value}</p>
      <p className="mt-1"><Change now={now} before={before} /></p>
    </GlassCard>
  );
}

/** One bar per day, drawn as plain SVG on the server — no script. The same
 *  figures follow in a table for anyone who cannot use the picture. */
function DayColumns({ title, points, format }: { title: string; points: { day: string; value: number }[]; format: (n: number) => string }) {
  const max = Math.max(1, ...points.map((p) => p.value));
  const w = 100 / points.length;
  const total = points.reduce((s, p) => s + p.value, 0);
  return (
    <GlassCard className="p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-lg text-ivory-50">{title}</h3>
        <p className="text-sm text-mist">{format(total)} in total</p>
      </div>
      <svg viewBox="0 0 100 32" preserveAspectRatio="none" role="img" aria-label={`${title}: ${format(total)} over ${points.length} days`} className="mt-4 h-32 w-full text-gold-400">
        {points.map((p, i) => (
          <rect key={p.day} x={i * w + w * 0.15} width={w * 0.7} y={32 - Math.max(p.value ? 0.6 : 0, (p.value / max) * 30)} height={Math.max(p.value ? 0.6 : 0, (p.value / max) * 30)} fill="currentColor">
            <title>{`${ukDate(p.day)}: ${format(p.value)}`}</title>
          </rect>
        ))}
        <line x1="0" x2="100" y1="32" y2="32" stroke="currentColor" strokeOpacity="0.35" strokeWidth="0.3" />
      </svg>
      <div className="mt-2 flex justify-between text-xs text-mist">
        <span>{ukDate(points[0]?.day)}</span><span>{ukDate(points[points.length - 1]?.day)}</span>
      </div>
      <details className="mt-3 text-xs text-mist">
        <summary className="inline-flex min-h-11 cursor-pointer items-center">Show the figures as a table</summary>
        <table className="mt-2 w-full text-left">
          <thead><tr><th scope="col" className="py-1 font-medium">Day</th><th scope="col" className="py-1 font-medium">{title}</th></tr></thead>
          <tbody>{points.map((p) => <tr key={p.day}><td className="py-0.5">{ukDate(p.day)}</td><td className="py-0.5 text-ivory-100">{format(p.value)}</td></tr>)}</tbody>
        </table>
      </details>
    </GlassCard>
  );
}

const List = ({ title, rows, empty }: { title: string; rows: { label: string; value: number }[]; empty: string }) => (
  <GlassCard className="p-6">
    <h3 className="font-display text-lg text-ivory-50">{title}</h3>
    <div className="mt-4">{rows.length ? <Bars data={rows} /> : <p className="text-sm text-mist">{empty}</p>}</div>
  </GlassCard>
);

export async function ActivityView({ days: requested }: { days?: string }) {
  const viewer = await requireUser("manage_all_memberships");
  const days = (RANGES as readonly number[]).includes(Number(requested)) ? (Number(requested) as Range) : 30;
  const a = await activity(days);
  const c = a.current, p = a.previous;
  const whole = (n: number) => n.toLocaleString("en-GB");
  const funnelTop = Math.max(1, a.funnel[0].value);

  return (
    <PageFx>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-headline text-4xl text-ivory-50 md:text-5xl">Activity</h1>
          <p className="mt-1.5 text-sm text-mist">Registrations, engagement, payments and website visits — the last {days} days against the {days} before.</p>
        </div>
        <nav aria-label="Period" className="flex gap-2">
          {RANGES.map((r) => (
            <Link key={r} href={`/portal/admin/activity?days=${r}`} aria-current={r === days ? "page" : undefined}
              className={cn("inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm transition-colors duration-[var(--duration-quick)] ease-editorial",
                r === days ? "bg-gold-500/20 text-ivory-50" : "text-mist hover:text-ivory-100")}>
              {r} days
            </Link>
          ))}
        </nav>
      </div>

      <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Website visitors" value={whole(c.visitors)} now={c.visitors} before={p.visitors} />
        <Kpi label="New registrations" value={whole(c.registrations)} now={c.registrations} before={p.registrations} />
        <Kpi label="Payments received" value={gbp(c.revenueMinor)} now={c.revenueMinor} before={p.revenueMinor} />
        <Kpi label="Memberships activated" value={whole(c.activations)} now={c.activations} before={p.activations} />
        <Kpi label="Page views" value={whole(c.views)} now={c.views} before={p.views} />
        <Kpi label="Emails verified" value={whole(c.verified)} now={c.verified} before={p.verified} />
        <Kpi label="Agreements signed" value={whole(c.signed)} now={c.signed} before={p.signed} />
        <Kpi label="Sign-ins" value={whole(c.signIns)} now={c.signIns} before={p.signIns} />
      </div>
      <p className="mt-3 text-xs text-mist">{whole(a.activeMembers)} membership{a.activeMembers === 1 ? " is" : "s are"} active right now.</p>

      <h2 className="mt-10 font-display text-xl text-ivory-50">Day by day</h2>
      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <DayColumns title="Visitors" points={a.series.map((s) => ({ day: s.day, value: s.visitors }))} format={whole} />
        <DayColumns title="Registrations" points={a.series.map((s) => ({ day: s.day, value: s.registrations }))} format={whole} />
        <DayColumns title="Payments" points={a.series.map((s) => ({ day: s.day, value: s.revenueMinor }))} format={gbp} />
      </div>

      <h2 className="mt-10 font-display text-xl text-ivory-50">From application to active member</h2>
      <p className="mt-1 text-xs text-mist">Applications started in this period, and how far each has got.</p>
      <GlassCard className="mt-4 p-6">
        {a.funnel[0].value === 0 ? <p className="text-sm text-mist">No applications were started in this period.</p> : (
          <ol className="space-y-3">
            {a.funnel.map((f) => (
              <li key={f.label} className="grid grid-cols-[minmax(0,12rem)_1fr_auto] items-center gap-3 text-sm">
                <span className="text-ivory-100">{f.label}</span>
                <span className="h-2.5 overflow-hidden rounded-full bg-night" aria-hidden="true">
                  <span className="block h-full rounded-full bg-gold-400" style={{ width: `${(f.value / funnelTop) * 100}%` }} />
                </span>
                <span className="w-24 text-right text-mist">{whole(f.value)} · {Math.round((f.value / funnelTop) * 100)}%</span>
              </li>
            ))}
          </ol>
        )}
      </GlassCard>

      <h2 className="mt-10 font-display text-xl text-ivory-50">Website</h2>
      <p className="mt-1 text-xs text-mist">Counted on this site with no cookies. A visitor is counted once a day and cannot be identified.</p>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <List title="Most viewed pages" rows={a.pages} empty="No page views recorded yet." />
        <List title="Where visitors came from" rows={a.referrers} empty="No visits from other sites yet." />
        <List title="Devices" rows={a.devices} empty="No page views recorded yet." />
        <List title="Countries" rows={a.countries} empty="Country is only known on the live host." />
      </div>

      <div className="mt-10 flex flex-wrap items-end justify-between gap-4">
        <h2 className="font-display text-xl text-ivory-50">Latest activity</h2>
        {can(viewer.role, "export_reports_audit") && (
          <div className="flex flex-wrap gap-2">
            {(["payments", "members", "activity"] as const).map((t) => (
              // A file download, not a page: a plain anchor so it is never prefetched.
              <a key={t} href={`/api/admin/export?type=${t}&days=${days}`} download
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm text-ivory-100 transition-colors duration-[var(--duration-quick)] ease-editorial hover:bg-ink-700/40">
                <Download className="h-4 w-4" aria-hidden="true" /> {t[0].toUpperCase() + t.slice(1)} CSV
              </a>
            ))}
          </div>
        )}
      </div>
      <GlassCard className="mt-4 p-2">
        {a.feed.length === 0 ? <Empty title="Nothing yet" /> : (
          <ul className="divide-y divide-line">
            {a.feed.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
                <span className="min-w-0 text-ivory-100"><span className="text-ivory-50">{e.who}</span> — {e.what}</span>
                <time dateTime={e.at.toISOString()} className="shrink-0 text-xs text-mist">{ukDate(e.at, true)}</time>
              </li>
            ))}
          </ul>
        )}
      </GlassCard>
    </PageFx>
  );
}
