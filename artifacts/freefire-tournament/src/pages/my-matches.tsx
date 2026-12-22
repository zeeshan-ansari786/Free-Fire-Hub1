import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { customFetch } from "@workspace/api-client-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Calendar, Clock, Copy, Lock, Swords, Trophy, Unlock, Users } from "lucide-react";
import { ConfirmDialog, EmptyState, ErrorState, PaginationControls, type ConfirmRequest } from "@/components/query-state";
import { useToast } from "@/hooks/use-toast";
import { cancelRegistration, checkIn, isFeatureUnavailable } from "@/lib/api-extras";
import { errorMessage, formatMoney, paginate, roomWindow, shouldShowRoomCredentials } from "@/lib/product";

type MatchEntry = {
  id: number; tournamentId: number; paymentStatus: string; registeredAt: string;
  teamMembers: Array<{ uid: string; name: string }> | null;
  checkedIn?: boolean | null; waitlisted?: boolean | null; waitlistPosition?: number | null;
  tournament: {
    id: number; title: string; status: string; startDateTime: string; mapName: string;
    gameMode: string; prizePool: number; entryFee?: number;
    roomId: string | null; roomPassword: string | null; bannerUrl: string | null;
  } | null;
  leaderboardEntry: { rank: number; kills: number; points: number; prizeWon: number; payoutStatus?: string | null } | null;
};

export default function MyMatches() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [historyPage, setHistoryPage] = useState(1);
  const query = useQuery({
    queryKey: ["my-matches"],
    queryFn: () => customFetch<{ matches: MatchEntry[] }>("/api/my-matches", { method: "GET" }),
    refetchInterval: 60_000,
  });

  const action = useMutation({
    mutationFn: ({ kind, tournamentId }: { kind: "cancel" | "checkin"; tournamentId: number }) =>
      kind === "cancel" ? cancelRegistration(tournamentId) : checkIn(tournamentId),
    onSuccess: (data, vars) => {
      toast({ title: vars.kind === "cancel" ? "Registration cancelled" : "Checked in", description: data.message });
      qc.invalidateQueries({ queryKey: ["my-matches"] });
      qc.invalidateQueries({ queryKey: ["wallet"] });
    },
    onError: (err, vars) => toast({
      title: vars.kind === "cancel" ? "Cancellation unavailable" : "Check-in unavailable",
      description: isFeatureUnavailable(err) ? "This action is not available yet on the server. Open the tournament page or contact support." : errorMessage(err),
      variant: "destructive",
    }),
  });

  const matches = useMemo(() => query.data?.matches ?? [], [query.data]);
  const upcoming = matches.filter(m => m.tournament && m.tournament.status !== "completed")
    .sort((a, b) => +new Date(a.tournament!.startDateTime) - +new Date(b.tournament!.startDateTime));
  const history = matches.filter(m => m.tournament?.status === "completed");
  const { items: historyItems, totalPages, total, page: safePage } = paginate(history, historyPage, 10);
  const now = new Date();

  const copy = async (label: string, value: string) => {
    try { await navigator.clipboard.writeText(value); toast({ title: `${label} copied` }); }
    catch { toast({ title: "Copy failed", description: "Select the text and copy it manually.", variant: "destructive" }); }
  };

  if (query.isError) {
    return (
      <div className="mx-auto max-w-4xl space-y-8 pb-12">
        <h1 className="font-display text-3xl font-black font-bold text-primary-text">My matches</h1>
        <ErrorState error={query.error} title="Your matches could not be loaded" onRetry={() => query.refetch()} retrying={query.isFetching} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-10 pb-12">
      <div className="border-b border-primary/20 pb-4">
        <h1 className="flex items-center gap-3 font-display text-3xl font-black font-bold text-primary-text">
          <Swords className="h-8 w-8" aria-hidden /> My matches
        </h1>
        <p className="mt-1 font-mono text-sm text-muted-foreground">Next action first: check in, then join the room when it opens.</p>
      </div>

      <section className="space-y-4" aria-labelledby="upcoming-heading">
        <h2 id="upcoming-heading" className="flex items-center gap-2 font-display text-xl font-bold font-bold">
          <Clock className="h-5 w-5 text-primary-text" aria-hidden /> Upcoming & ongoing
        </h2>
        {query.isLoading ? (
          <div className="space-y-3" role="status" aria-label="Loading your matches">{[1,2].map(i => <div key={i} className="h-36 animate-pulse rounded-xl border border-border bg-card" />)}</div>
        ) : upcoming.length === 0 ? (
          <EmptyState title="No upcoming matches" description="You have not joined any upcoming tournament yet."
            action={<Button asChild className="min-h-11"><Link href="/tournaments">Browse tournaments</Link></Button>} />
        ) : (
          <ul className="space-y-4">
            {upcoming.map(m => {
              const t = m.tournament!;
              const eligible = m.paymentStatus === "verified" || m.paymentStatus === "free";
              const room = roomWindow(t.startDateTime, now);
              const showRoom = eligible && shouldShowRoomCredentials(t.startDateTime, t.roomId, t.roomPassword, now);
              const nextAction = !eligible ? "Payment/registration verification pending"
                : m.waitlisted ? `Waitlisted${m.waitlistPosition ? ` at #${m.waitlistPosition}` : ""} — watch for promotion`
                : showRoom ? "Room is open — join now with your registered UID"
                : !m.checkedIn && t.status === "upcoming" ? "Check in, then wait for room release"
                : room.state === "too-early" ? `Room opens ${format(room.opensAt, "MMM d, h:mm a")}`
                : "Waiting for room details";
              return (
                <li key={m.id}>
                  <Card className="overflow-hidden border-primary/20 bg-card/80">
                    <CardContent className="space-y-4 p-5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <h3 className="min-w-0 break-words font-display text-lg font-bold font-bold">
                          <Link href={`/tournaments/${t.id}`} className="hover:text-primary-text">{t.title}</Link>
                        </h3>
                        <div className="flex flex-wrap gap-2 font-mono text-xs">
                          <span className="rounded border border-primary/30 px-2 py-1 uppercase text-primary-text">{t.status}</span>
                          <span className={`rounded border px-2 py-1 uppercase ${eligible ? "border-success/40 text-success" : "border-yellow-500/40 text-warning"}`}>
                            {m.paymentStatus}
                          </span>
                          {m.checkedIn && <span className="rounded border border-success/40 px-2 py-1 uppercase text-success">Checked in</span>}
                        </div>
                      </div>
                      <p className="rounded border border-primary/25 bg-primary/5 px-3 py-2 text-sm"><strong>Next:</strong> {nextAction}</p>
                      <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1"><Calendar className="h-3.5 w-3.5" aria-hidden />{format(new Date(t.startDateTime), "MMM d, h:mm a")}</span>
                        <span className="inline-flex items-center gap-1 uppercase"><Users className="h-3.5 w-3.5" aria-hidden />{t.gameMode} · {t.mapName}</span>
                        <span>Prize {formatMoney(t.prizePool)}</span>
                      </div>
                      {m.teamMembers && m.teamMembers.length > 0 && (
                        <ul className="flex flex-wrap gap-2" aria-label="Registered team">
                          {m.teamMembers.map((mem, i) => (
                            <li key={i} className="rounded border border-border/50 bg-background/50 px-2 py-1 font-mono text-xs">
                              {mem.name} <span className="text-muted-foreground">({mem.uid})</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {eligible && (
                        showRoom ? (
                          <div className="space-y-2 rounded border border-success/30 bg-success/5 p-3 font-mono text-sm">
                            <p className="flex items-center gap-2 font-bold text-success"><Unlock className="h-4 w-4" aria-hidden /> Room open</p>
                            {[["Room ID", t.roomId!], ["Password", t.roomPassword!]].map(([label, value]) => (
                              <div key={label} className="flex flex-wrap items-center justify-between gap-2">
                                <span className="break-all">{label}: <strong className="tracking-widest">{value}</strong></span>
                                <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => copy(label, value)} aria-label={`Copy ${label} for ${t.title}`}>
                                  <Copy className="mr-1 h-4 w-4" aria-hidden /> Copy
                                </Button>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="flex items-start gap-2 rounded border border-border/40 bg-background/40 p-3 font-mono text-sm text-muted-foreground">
                            <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                            {room.state === "too-early"
                              ? `Room details unlock at ${format(room.opensAt, "MMM d, h:mm a")} (15 minutes before start).`
                              : room.state === "closed" ? "Room release window has closed."
                              : "Room details are not posted yet — they will appear here in the release window."}
                          </p>
                        )
                      )}
                      <div className="flex flex-wrap gap-3">
                        {t.status === "upcoming" && eligible && !m.checkedIn && (
                          <Button type="button" className="min-h-11" disabled={action.isPending} onClick={() => action.mutate({ kind: "checkin", tournamentId: t.id })}>
                            Check in
                          </Button>
                        )}
                        <Button asChild variant="outline" className="min-h-11"><Link href={`/tournaments/${t.id}`}>Tournament page</Link></Button>
                        {t.status === "upcoming" && (
                          <Button type="button" variant="outline" className="min-h-11 border-destructive/50 text-destructive" disabled={action.isPending}
                            onClick={() => setConfirm({
                              title: `Cancel ${t.title}?`,
                              description: "Your slot will be released. Any entry-fee refund follows the tournament policy and is confirmed by the server.",
                              confirmLabel: "Cancel registration", destructive: true,
                              onConfirm: async () => { await action.mutateAsync({ kind: "cancel", tournamentId: t.id }).catch(() => {}); setConfirm(null); },
                            })}>
                            Cancel registration
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-4" aria-labelledby="history-heading">
        <h2 id="history-heading" className="flex items-center gap-2 font-display text-xl font-bold font-bold">
          <Trophy className="h-5 w-5 text-success" aria-hidden /> Match history
        </h2>
        {query.isLoading ? (
          <div className="space-y-3" role="status" aria-label="Loading match history">{[1,2].map(i => <div key={i} className="h-24 animate-pulse rounded-xl border border-border bg-card" />)}</div>
        ) : history.length === 0 ? (
          <EmptyState title="No completed matches yet" description="Published results from your tournaments will appear here." />
        ) : (
          <>
            <ul className="space-y-3">
              {historyItems.map(m => {
                const t = m.tournament!;
                const lb = m.leaderboardEntry;
                return (
                  <li key={m.id}>
                    <Card className="border-border/50 bg-card/50">
                      <CardContent className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
                        <div className="min-w-0">
                          <Link href={`/tournaments/${t.id}`} className="break-words font-display font-bold font-bold hover:text-primary-text">{t.title}</Link>
                          <p className="mt-1 font-mono text-xs text-muted-foreground">{format(new Date(t.startDateTime), "MMM d, yyyy")} · {t.mapName} · {t.gameMode}</p>
                        </div>
                        {lb ? (
                          <dl className="flex flex-wrap gap-6 text-center">
                            <div><dt className="font-mono text-[11px] uppercase text-muted-foreground">Rank</dt><dd className="font-display text-2xl font-bold text-success">#{lb.rank}</dd></div>
                            <div><dt className="font-mono text-[11px] uppercase text-muted-foreground">Kills</dt><dd className="font-display text-2xl font-bold">{lb.kills}</dd></div>
                            <div><dt className="font-mono text-[11px] uppercase text-muted-foreground">Points</dt><dd className="font-display text-2xl font-bold">{lb.points}</dd></div>
                            <div><dt className="font-mono text-[11px] uppercase text-muted-foreground">Prize</dt>
                              <dd className="font-display text-2xl font-bold text-success">{lb.prizeWon > 0 ? formatMoney(lb.prizeWon) : "—"}</dd>
                              {lb.prizeWon > 0 && <dd className="font-mono text-[11px] uppercase text-muted-foreground">{lb.payoutStatus ?? "payout pending"}</dd>}
                            </div>
                          </dl>
                        ) : <span className="rounded border border-border px-3 py-1 font-mono text-xs text-muted-foreground">Results pending</span>}
                      </CardContent>
                    </Card>
                  </li>
                );
              })}
            </ul>
            <PaginationControls page={safePage} totalPages={totalPages} total={total} onPage={setHistoryPage} label="Match history pages" />
          </>
        )}
      </section>
      <ConfirmDialog request={confirm} pending={action.isPending} onClose={() => setConfirm(null)} />
    </div>
  );
}
