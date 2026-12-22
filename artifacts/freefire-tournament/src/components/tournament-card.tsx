import { useEffect, useState } from "react";
import { Link } from "wouter";
import { format } from "date-fns";
import { BadgeCheck, Map as MapIcon, ShieldCheck, Timer, Users } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { getDefaultBanner } from "@/lib/tournament-defaults";
import { formatMoney, type TournamentLike } from "@/lib/product";

export type TournamentCardData = TournamentLike & {
  bannerUrl?: string | null; perKillPrize?: number | null;
  organizerName?: string | null; organizerVerified?: boolean | null;
  organizerReliabilityScore?: number | null; prizeFunded?: boolean | null;
  prizeStatus?: string | null; checkInOpensAt?: string | null;
};

export function Countdown({ startDateTime }: { startDateTime: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const diff = Math.floor((new Date(startDateTime).getTime() - now) / 1000);
  const label = diff <= 0 ? "Starting / started"
    : diff >= 86400 ? `${Math.floor(diff / 86400)}d ${Math.floor((diff % 86400) / 3600)}h`
    : diff >= 3600 ? `${Math.floor(diff / 3600)}h ${Math.floor((diff % 3600) / 60)}m`
    : `${Math.max(0, Math.floor(diff / 60))}m`;
  return (
    <span className="inline-flex items-center gap-1 font-bold tabular text-primary-text">
      <Timer className="h-3.5 w-3.5" aria-hidden />
      <span aria-hidden>{label}</span>
      <span className="sr-only">Starts {format(new Date(startDateTime), "PPP p")}</span>
    </span>
  );
}

export function TrustBadges({ t }: { t: TournamentCardData }) {
  const badges: React.ReactNode[] = [];
  if (t.organizerVerified) badges.push(<Badge key="org" variant="outline" className="border-success/50 text-success"><BadgeCheck className="mr-1 h-3 w-3" aria-hidden />Verified organizer</Badge>);
  if (typeof t.organizerReliabilityScore === "number") badges.push(<Badge key="rel" variant="outline">Reliability {Math.round(t.organizerReliabilityScore)}%</Badge>);
  if (t.prizeFunded === true || t.prizeStatus === "funded" || t.prizeStatus === "locked") badges.push(<Badge key="prize" variant="outline" className="border-success/50 text-success"><ShieldCheck className="mr-1 h-3 w-3" aria-hidden />Prize funded</Badge>);
  if (t.prizeStatus && t.prizeStatus !== "funded" && t.prizeStatus !== "locked") badges.push(<Badge key="ps" variant="outline">Prize: {t.prizeStatus}</Badge>);
  if (!badges.length && !t.organizerName) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {t.organizerName && <span className="text-xs text-muted-foreground">by {t.organizerName}</span>}
      {badges}
    </div>
  );
}

export default function TournamentCard({ t }: { t: TournamentCardData }) {
  const full = t.filledSlots >= t.maxSlots;
  const almostFull = !full && t.maxSlots > 0 && t.filledSlots / t.maxSlots >= 0.8;
  const pct = t.maxSlots > 0 ? Math.min(100, (t.filledSlots / t.maxSlots) * 100) : 0;
  const statusLabel = full && t.status === "upcoming" ? "Waitlist open" : almostFull ? "Almost full" : t.status;
  const statusClass = t.status === "ongoing" ? "border-success/50 bg-success/15 text-success" : full ? "border-warning/50 bg-warning/15 text-warning" : "border-primary/40 bg-primary/15 text-primary-text";
  return (
    <Card className="card-hover group h-full overflow-hidden">
      <Link href={`/tournaments/${t.id}`} className="block rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
        <div className="relative h-32 overflow-hidden bg-surface-2 sm:h-36">
          {t.bannerUrl ? <img src={t.bannerUrl} alt="" loading="lazy" width={800} height={320} className="h-full w-full object-cover opacity-55 transition duration-300 group-hover:scale-105" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} /> : <div className="arena-grid h-full w-full bg-[radial-gradient(circle_at_85%_15%,hsl(var(--primary)/0.38),transparent_46%),linear-gradient(135deg,hsl(var(--surface-2)),hsl(var(--background)))]" aria-hidden><span className="absolute right-5 top-4 font-display text-4xl font-black text-white/[0.07]">{(t.gameMode ?? "match").toUpperCase()}</span></div>}
          <div className="absolute inset-0 bg-gradient-to-t from-card via-card/35 to-transparent" aria-hidden />
          <div className="absolute inset-x-4 bottom-3 flex items-end justify-between gap-3">
            <span className="rounded-full border border-border bg-background/80 px-2.5 py-1 text-[11px] font-bold font-bold">{t.gameMode} · {t.mapName}</span>
            <span className={`rounded-full border px-2.5 py-1 text-[11px] font-bold font-bold ${statusClass}`}>{t.status === "ongoing" && <span className="live-dot mr-1.5" aria-hidden />}{statusLabel}</span>
          </div>
        </div>
        <CardContent className="space-y-4 p-5">
          <div>
            <h2 className="line-clamp-2 font-display text-xl font-black leading-tight group-hover:text-primary-text">{t.title}</h2>
            <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
              <span>{format(new Date(t.startDateTime), "EEE, MMM d · h:mm a")}</span>
              <span>Starts in <Countdown startDateTime={t.startDateTime} /></span>
            </p>
          </div>
          <TrustBadges t={t} />
          <div className="grid grid-cols-3 gap-3 rounded-2xl bg-surface-2/70 p-3 text-sm">
            <div><p className="text-[11px] font-bold font-bold text-muted-foreground">Prize pool</p><p className="mt-1 font-black tabular text-gold">{formatMoney(t.prizePool)}</p></div>
            <div><p className="text-[11px] font-bold font-bold text-muted-foreground">Entry</p><p className="mt-1 font-black tabular text-success">{t.entryFee > 0 ? formatMoney(t.entryFee) : "Free"}</p></div>
            <div><p className="text-[11px] font-bold font-bold text-muted-foreground">Per kill</p><p className="mt-1 font-black tabular">{t.perKillPrize ? formatMoney(t.perKillPrize) : "—"}</p></div>
          </div>
          <div>
            <div className="mb-1.5 flex justify-between text-xs font-semibold text-muted-foreground"><span>{full ? "Room full" : `${Math.max(0,t.maxSlots-t.filledSlots)} slots open`}</span><span className="tabular">{t.filledSlots}/{t.maxSlots}</span></div>
            <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={t.filledSlots} aria-valuemin={0} aria-valuemax={t.maxSlots} aria-label="Slots filled">
              <div className={`h-full rounded-full ${full ? "bg-warning" : "bg-gradient-to-r from-primary to-success"}`} style={{ width: `${pct}%` }} />
            </div>
          </div>
          <span className="flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 font-bold text-primary-foreground transition group-hover:bg-primary/90">{full ? "Join waitlist" : t.status === "completed" ? "View results" : "View and register"}</span>
        </CardContent>
      </Link>
    </Card>
  );
}
