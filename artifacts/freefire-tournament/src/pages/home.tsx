import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useGetTournaments, useGetGlobalLeaderboard, getGetTournamentsQueryKey, getGetGlobalLeaderboardQueryKey, customFetch } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Trophy, Users, ArrowRight, Crosshair, ShieldCheck, Timer, ListOrdered } from "lucide-react";
import TournamentCard from "@/components/tournament-card";
import { EmptyState, ErrorState } from "@/components/query-state";
import { formatMoney } from "@/lib/product";

export default function Home() {
  const tournaments = useGetTournaments(
    { status: "upcoming", limit: 6 },
    { query: { queryKey: getGetTournamentsQueryKey({ status: "upcoming", limit: 6 }), refetchInterval: 60_000 } }
  );
  const leaderboard = useGetGlobalLeaderboard(
    { limit: 3 },
    { query: { queryKey: getGetGlobalLeaderboardQueryKey({ limit: 3 }) } }
  );
  const stats = useQuery<{ totalPlayers: number; topKiller: { userId: number; totalKills: number; user: { inGameName: string; freeFireUid: string } } | null }>({
    queryKey: ["leaderboard-stats"],
    queryFn: () => customFetch("/api/leaderboard/stats"),
    staleTime: 60_000,
  });

  return (
    <div className="space-y-12 pb-12">
      <section className="relative overflow-hidden rounded-[2rem] border border-border bg-card px-5 py-10 shadow-[0_24px_70px_rgba(0,0,0,0.35)] sm:px-8 lg:px-12 lg:py-14">
        <div className="arena-grid pointer-events-none absolute inset-0 opacity-60" aria-hidden />
        <div className="pointer-events-none absolute -right-24 -top-32 h-80 w-80 rounded-full bg-primary/25 blur-3xl" aria-hidden />
        <div className="relative grid items-center gap-10 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="space-y-6">
            <p className="eyebrow inline-flex items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-3 py-1.5"><span className="live-dot" aria-hidden /> Custom rooms · Transparent points</p>
            <h1 className="font-display text-4xl font-black leading-[0.98] tracking-tight sm:text-6xl">Your next room is<br /><span className="text-primary-text">ready when you are.</span></h1>
            <p className="max-w-2xl text-base leading-7 text-muted-foreground sm:text-lg">Discover Free Fire tournaments with the format, map, slots, entry and points rules visible before you register. Room credentials stay locked until the release window.</p>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Button asChild size="lg" className="min-h-12 w-full font-bold sm:w-auto"><Link href="/tournaments">Browse tournaments <ArrowRight className="ml-2 h-5 w-5" aria-hidden /></Link></Button>
              <Button asChild size="lg" variant="outline" className="min-h-12 w-full font-bold sm:w-auto"><Link href="/looking-for-team">Find teammates</Link></Button>
            </div>
            <ul className="grid gap-3 text-sm sm:grid-cols-3">
              <li className="rounded-2xl border border-border bg-background/45 p-4"><ShieldCheck className="mb-2 h-5 w-5 text-success" aria-hidden /><strong className="block">Clear before entry</strong><span className="text-muted-foreground">Prize, per-kill and payout status on every listing.</span></li>
              <li className="rounded-2xl border border-border bg-background/45 p-4"><Timer className="mb-2 h-5 w-5 text-primary-text" aria-hidden /><strong className="block">Timed room release</strong><span className="text-muted-foreground">Credentials only for registered players, at the right time.</span></li>
              <li className="rounded-2xl border border-border bg-background/45 p-4"><ListOrdered className="mb-2 h-5 w-5 text-success" aria-hidden /><strong className="block">Open points table</strong><span className="text-muted-foreground">Placement and kill points published with results.</span></li>
            </ul>
          </div>
          <div className="rounded-3xl border border-border bg-background/55 p-5 backdrop-blur">
            <p className="eyebrow">Next up</p>
            {tournaments.isLoading ? <div className="mt-4 h-44 animate-pulse rounded-2xl bg-muted" role="status" aria-label="Loading next tournament" />
            : tournaments.data?.tournaments?.[0] ? <>
              <h2 className="mt-3 font-display text-2xl font-black leading-tight">{tournaments.data.tournaments[0].title}</h2>
              <p className="mt-2 text-sm capitalize text-muted-foreground">{tournaments.data.tournaments[0].gameMode} · {tournaments.data.tournaments[0].mapName}</p>
              <div className="mt-5 grid grid-cols-3 gap-3 text-center">
                <div className="rounded-2xl bg-surface-2 p-3"><p className="text-[11px] font-bold font-bold text-muted-foreground">Entry</p><p className="mt-1 font-bold text-success">{tournaments.data.tournaments[0].entryFee > 0 ? formatMoney(tournaments.data.tournaments[0].entryFee) : "Free"}</p></div>
                <div className="rounded-2xl bg-surface-2 p-3"><p className="text-[11px] font-bold font-bold text-muted-foreground">Prize</p><p className="mt-1 font-bold text-gold">{formatMoney(tournaments.data.tournaments[0].prizePool)}</p></div>
                <div className="rounded-2xl bg-surface-2 p-3"><p className="text-[11px] font-bold font-bold text-muted-foreground">Slots</p><p className="mt-1 font-bold tabular">{tournaments.data.tournaments[0].filledSlots}/{tournaments.data.tournaments[0].maxSlots}</p></div>
              </div>
              <Button asChild className="mt-5 min-h-12 w-full font-bold"><Link href={`/tournaments/${tournaments.data.tournaments[0].id}`}>View tournament</Link></Button>
            </> : <p className="mt-4 text-muted-foreground">No upcoming tournament is scheduled yet. Browse completed events and rankings while the next room is prepared.</p>}
          </div>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-3" aria-label="How FREARENA works">
        {[["1","Pick your room","Compare mode, map, start time, slots and rules in one scan."],["2","Register and check in","Confirm your game ID, squad details and check-in before the room opens."],["3","Play, verify, rank","Room access, screenshot results, points and standings stay in one flow."]].map(([n,t,d])=>(
          <article key={n} className="surface-panel card-hover p-5"><span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary font-display font-black text-primary-foreground">{n}</span><h2 className="mt-4 font-display text-xl font-bold">{t}</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">{d}</p></article>
        ))}
      </section>

      <section className="space-y-6" aria-labelledby="upcoming-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="upcoming-heading" className="font-display text-2xl font-black tracking-tight sm:text-3xl">Upcoming tournaments</h2>
          <Link href="/tournaments" className="inline-flex min-h-11 items-center gap-1 font-mono text-sm font-bold text-primary-text hover:text-success">
            View all <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
        {tournaments.isLoading ? (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-label="Loading tournaments">
            {[1,2,3].map(i => <div key={i} className="h-72 animate-pulse rounded-xl border border-border bg-card" />)}
          </div>
        ) : tournaments.isError ? (
          <ErrorState error={tournaments.error} onRetry={() => tournaments.refetch()} retrying={tournaments.isFetching} />
        ) : !tournaments.data?.tournaments?.length ? (
          <EmptyState title="No upcoming tournaments" description="Nothing is scheduled right now. Check the tournaments page for ongoing and completed events." />
        ) : (
          <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {tournaments.data.tournaments.map(t => <li key={t.id}><TournamentCard t={t} /></li>)}
          </ul>
        )}
      </section>

      <section className="space-y-6" aria-labelledby="rankings-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="rankings-heading" className="flex items-center gap-3 font-display text-2xl font-black tracking-tight sm:text-3xl">
            <Trophy className="h-7 w-7 text-success" aria-hidden /> Top players
          </h2>
          <Link href="/leaderboard" className="inline-flex min-h-11 items-center gap-1 font-mono text-sm font-bold text-success hover:text-primary-text">
            Full rankings <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Card className="border-primary/30 bg-card/60"><CardContent className="flex items-center gap-4 p-5">
            <Users className="h-8 w-8 shrink-0 text-primary-text" aria-hidden />
            <div>
              <p className="font-mono text-xs font-bold text-muted-foreground">Registered players</p>
              <p className="font-display text-3xl font-black leading-none text-primary-text">
                {stats.isLoading ? "…" : stats.isError ? "Unavailable" : (stats.data?.totalPlayers ?? "—")}
              </p>
              {stats.isError && <button type="button" onClick={() => stats.refetch()} className="mt-1 min-h-11 text-sm text-primary-text underline">Retry</button>}
            </div>
          </CardContent></Card>
          <Card className="border-destructive/30 bg-card/60"><CardContent className="flex items-center gap-4 p-5">
            <Crosshair className="h-8 w-8 shrink-0 text-destructive" aria-hidden />
            <div className="min-w-0">
              <p className="font-mono text-xs font-bold text-muted-foreground">Most kills</p>
              {stats.isLoading ? <p className="font-display text-2xl font-black">…</p>
                : stats.isError ? <p className="font-display text-2xl font-black text-muted-foreground">Unavailable</p>
                : stats.data?.topKiller ? <>
                    <p className="truncate font-display text-2xl font-black uppercase leading-none">{stats.data.topKiller.user.inGameName}</p>
                    <p className="mt-1 font-mono text-sm text-muted-foreground">{stats.data.topKiller.totalKills} total kills</p>
                  </>
                : <p className="font-display text-2xl font-black text-muted-foreground">No results yet</p>}
            </div>
          </CardContent></Card>
        </div>

        {leaderboard.isLoading ? (
          <div className="grid gap-6 md:grid-cols-3" role="status" aria-label="Loading rankings">{[1,2,3].map(i => <div key={i} className="h-32 animate-pulse rounded-xl border border-border bg-card" />)}</div>
        ) : leaderboard.isError ? (
          <ErrorState error={leaderboard.error} onRetry={() => leaderboard.refetch()} retrying={leaderboard.isFetching} />
        ) : !leaderboard.data?.players?.length ? (
          <EmptyState title="Rankings are empty" description="Once tournament results are published, the top players will appear here." />
        ) : (
          <ul className="grid gap-6 md:grid-cols-3">
            {leaderboard.data.players.map(player => (
              <li key={player.user.id}>
                <Card className="border-border/60 bg-card/80 transition-colors hover:border-success/50">
                  <Link href={`/profile/${player.user.id}`} className="block p-6" aria-label={`View profile of ${player.user.inGameName}, rank ${player.rank}`}>
                    <div className="flex items-center gap-4">
                      <span className="font-display text-4xl font-black text-muted-foreground">#{player.rank}</span>
                      <span className="min-w-0">
                        <span className="block truncate font-display text-xl font-bold font-bold">{player.user.inGameName}</span>
                        <span className="mt-1 flex flex-wrap gap-x-4 font-mono text-sm">
                          <span className="text-primary-text">{player.totalKills} kills</span>
                          <span className="text-success">{formatMoney(player.totalEarnings)} earned</span>
                        </span>
                      </span>
                    </div>
                  </Link>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
