import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "wouter";
import { format } from "date-fns";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useGetTournament, getGetTournamentQueryKey, useRegisterForTournament,
  useGetTournamentLeaderboard, getGetTournamentLeaderboardQueryKey, getGetMeQueryKey,
  getGetTournamentsQueryKey,
} from "@workspace/api-client-react";
import { getDefaultBanner } from "@/lib/tournament-defaults";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConfirmDialog, DisabledReason, EmptyState, ErrorState, LoadingState, SuccessNote, type ConfirmRequest } from "@/components/query-state";
import { TrustBadges, type TournamentCardData } from "@/components/tournament-card";
import { cancelRegistration, checkIn, fetchPaymentConfig, isFeatureUnavailable, joinWaitlist, disputeResult } from "@/lib/api-extras";
import {
  depositAvailability, errorMessage, formatMoney, placementPoints, roomWindow,
  shouldShowRoomCredentials, teamSizeForMode, validateTeamMembers,
} from "@/lib/product";
import { AlertTriangle, CalendarClock, CheckCircle2, ChevronLeft, Copy, Crown, Flag, Lock, Map as MapIcon, Swords, Unlock, Users, Wallet } from "lucide-react";

type TeamMember = { uid: string; name: string };
type Detail = TournamentCardData & {
  description?: string | null; isRegistered: boolean; registrationStatus?: string | null;
  roomId?: string | null; roomPassword?: string | null; createdAt?: string;
  rules?: string | null; registrationDeadline?: string | null; checkInDeadline?: string | null;
  checkedIn?: boolean | null; waitlisted?: boolean | null; waitlistPosition?: number | null;
  scheduleConflict?: string | boolean | null; refundPolicy?: string | null;
  prizePayoutStatus?: string | null; resultsVerified?: boolean | null; disputeDeadline?: string | null;
};

export default function TournamentDetail() {
  const { id } = useParams<{ id: string }>();
  const tournamentId = Number.parseInt(id || "0", 10);
  const validId = Number.isInteger(tournamentId) && tournamentId > 0;
  const { user, isLoading: authLoading } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();

  const detail = useGetTournament(tournamentId, {
    query: { enabled: validId, queryKey: getGetTournamentQueryKey(tournamentId), refetchInterval: 60_000 },
  });
  const tournament = detail.data as Detail | undefined;
  const results = useGetTournamentLeaderboard(tournamentId, {
    query: { enabled: validId && tournament?.status === "completed", queryKey: getGetTournamentLeaderboardQueryKey(tournamentId) },
  });
  const paymentConfig = useQuery({ queryKey: ["payment-config"], queryFn: fetchPaymentConfig, staleTime: 60_000, retry: false });
  const register = useRegisterForTournament();

  const [registerOpen, setRegisterOpen] = useState(false);
  const [waitlistMode, setWaitlistMode] = useState(false);
  const [insufficient, setInsufficient] = useState<{ required: number; balance: number } | null>(null);
  const [playerInfo, setPlayerInfo] = useState<TeamMember>({ uid: "", name: "" });
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [acceptedRules, setAcceptedRules] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportText, setReportText] = useState("");
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const teamSize = teamSizeForMode(tournament?.gameMode);
  useEffect(() => {
    if (!tournament) return;
    setTeamMembers(prev => {
      const needed = Math.max(0, teamSize - 1);
      if (prev.length === needed) return prev;
      return Array.from({ length: needed }, (_, i) => prev[i] ?? { uid: "", name: "" });
    });
  }, [tournament?.gameMode, teamSize]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (registerOpen && user) {
      setPlayerInfo(prev => ({ uid: prev.uid || user.freeFireUid || "", name: prev.name || user.inGameName || "" }));
    }
  }, [registerOpen, user]);

  // Dynamic SEO for shareable detail pages.
  useEffect(() => {
    if (!tournament) return;
    const prevTitle = document.title;
    document.title = `${tournament.title} — FREARENA`;
    const setMeta = (selector: string, attr: string, value: string) => {
      document.querySelector(selector)?.setAttribute(attr, value);
    };
    const desc = `${tournament.gameMode} on ${tournament.mapName}, prize ${formatMoney(tournament.prizePool)}, entry ${tournament.entryFee > 0 ? formatMoney(tournament.entryFee) : "free"}, starts ${format(new Date(tournament.startDateTime), "PPP p")}.`;
    setMeta('meta[name="description"]', "content", desc);
    setMeta('meta[property="og:title"]', "content", `${tournament.title} — FREARENA`);
    setMeta('meta[property="og:description"]', "content", desc);
    if (tournament.bannerUrl) setMeta('meta[property="og:image"]', "content", tournament.bannerUrl);
    return () => { document.title = prevTitle; };
  }, [tournament?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: getGetTournamentQueryKey(tournamentId) });
    qc.invalidateQueries({ queryKey: getGetMeQueryKey() });
    qc.invalidateQueries({ queryKey: ["wallet"] });
    qc.invalidateQueries({ queryKey: ["my-matches"] });
    qc.invalidateQueries({ queryKey: getGetTournamentsQueryKey({ status: "upcoming", limit: 50, page: 1 }) });
  };

  const action = useMutation({
    mutationFn: async (kind: "cancel" | "checkin" | "waitlist") =>
      kind === "cancel" ? cancelRegistration(tournamentId)
        : kind === "checkin" ? checkIn(tournamentId)
        : joinWaitlist(tournamentId, [playerInfo, ...teamMembers].map((m, i) => ({ uid: m.uid.trim(), name: m.name.trim(), self: i === 0 }))),
    onSuccess: (data, kind) => {
      toast({ title: kind === "cancel" ? "Registration cancelled" : kind === "checkin" ? "Checked in" : "Added to waitlist", description: data.message });
      invalidateAll();
    },
    onError: (err, kind) => toast({
      title: kind === "cancel" ? "Cancellation unavailable" : kind === "checkin" ? "Check-in unavailable" : "Waitlist unavailable",
      description: isFeatureUnavailable(err)
        ? "This action is not available yet on the server. Contact support if you need help with this tournament."
        : errorMessage(err),
      variant: "destructive",
    }),
  });

  const report = useMutation({
    mutationFn: () => disputeResult(tournamentId, reportText.trim()),
    onSuccess: () => { toast({ title: "Dispute submitted", description: "Support will review it with the tournament evidence." }); setReportOpen(false); setReportText(""); },
    onError: (err) => toast({ title: "Could not submit report", description: isFeatureUnavailable(err) ? "Use the support page for this dispute." : errorMessage(err), variant: "destructive" }),
  });

  const payable = (tournament?.entryFee ?? 0) * teamSize;
  const walletBalance = user?.walletBalance ?? null;
  const realMoney = depositAvailability(paymentConfig.data, { isError: paymentConfig.isError, isLoading: paymentConfig.isLoading });
  const paidBlocked = payable > 0 && !realMoney.enabled && !paymentConfig.isLoading;
  const conflict = useMemo(() => {
    const c = tournament?.scheduleConflict;
    if (!c) return null;
    return typeof c === "string" ? c : "You may already be registered for another tournament at this time. Check My Matches before paying.";
  }, [tournament?.scheduleConflict]);

  if (!validId) return <ErrorState error={{ status: 404 }} title="Tournament not found" />;
  if (detail.isLoading) return <LoadingState label="Loading tournament…" />;
  if (detail.isError) return <ErrorState error={detail.error} title="Tournament could not be loaded" onRetry={() => detail.refetch()} retrying={detail.isFetching} />;
  if (!tournament) return <ErrorState error={{ status: 404 }} title="Tournament not found" />;

  const isFull = tournament.filledSlots >= tournament.maxSlots;
  const registered = tournament.isRegistered;
  const eligibleStatus = tournament.registrationStatus === "verified" || tournament.registrationStatus === "free";
  const room = roomWindow(tournament.startDateTime, now);
  const showRoom = registered && eligibleStatus && shouldShowRoomCredentials(tournament.startDateTime, tournament.roomId, tournament.roomPassword, now);
  const deadlinePassed = tournament.registrationDeadline ? new Date(tournament.registrationDeadline) < now : new Date(tournament.startDateTime) <= now;
  const canRegister = !registered && tournament.status === "upcoming" && !isFull && !deadlinePassed && !!user && !paidBlocked;
  const modeLabel = tournament.gameMode === "squad" ? "Squad (4 players)" : tournament.gameMode === "duo" ? "Duo (2 players)" : "Solo";

  const copyText = async (label: string, value: string) => {
    try { await navigator.clipboard.writeText(value); toast({ title: `${label} copied` }); }
    catch { toast({ title: "Copy failed", description: "Select the text and copy it manually.", variant: "destructive" }); }
  };

  const handleRegister = () => {
    const members = [playerInfo, ...teamMembers].map(m => ({ uid: m.uid.trim(), name: m.name.trim() }));
    const validation = validateTeamMembers(members, teamSize);
    if (validation) { setFormError(validation); return; }
    if (!acceptedRules) { setFormError("Please confirm the rules and eligibility before registering."); return; }
    if (paidBlocked) { setFormError(realMoney.reason); return; }
    setFormError(null);
    const allMembers = members.map((m, i) => ({ ...m, self: i === 0 }));
    if (waitlistMode) {
      action.mutate("waitlist", {
        onSuccess: () => { setRegisterOpen(false); setWaitlistMode(false); },
      });
      return;
    }
    register.mutate({ id: tournamentId, data: { teamMembers: allMembers } }, {
      onSuccess: (data: unknown) => {
        const warning = (data as { scheduleConflict?: string } | null)?.scheduleConflict;
        toast({
          title: "Registered successfully",
          description: `${payable > 0 ? `${formatMoney(payable)} deducted from your wallet. ` : ""}Check My Matches for check-in and room release.${warning ? ` Note: ${warning}` : ""}`,
        });
        setRegisterOpen(false);
        invalidateAll();
      },
      onError: (err: unknown) => {
        const e = err as { status?: number; data?: { code?: string; required?: number; balance?: number; scheduleConflict?: string } };
        if (e.data?.code === "INSUFFICIENT_BALANCE" || e.status === 402) {
          setInsufficient({ required: e.data?.required ?? payable, balance: e.data?.balance ?? walletBalance ?? 0 });
          setRegisterOpen(false);
        } else {
          setFormError(errorMessage(err, "Registration failed. Please try again."));
        }
      },
    });
  };

  const entries = Array.isArray(results.data) ? (results.data as Array<Record<string, any>>) : [];

  return (
    <div className="space-y-8 pb-12">
      <Button asChild variant="ghost" className="-ml-2 min-h-11 gap-1 text-muted-foreground">
        <Link href="/tournaments"><ChevronLeft className="h-4 w-4" aria-hidden /> Back to tournaments</Link>
      </Button>

      <div className="relative overflow-hidden rounded-xl border border-primary/20">
        {tournament.bannerUrl ? <img src={tournament.bannerUrl} alt="" width={1280} height={420} className="h-52 w-full object-cover sm:h-64 md:h-72" onError={e => { e.currentTarget.style.display = "none"; }} /> : <div className="arena-grid h-52 w-full bg-[radial-gradient(circle_at_85%_10%,hsl(var(--primary)/0.42),transparent_45%),linear-gradient(135deg,hsl(var(--surface-2)),hsl(var(--background)))] sm:h-64 md:h-72" aria-hidden><span className="absolute right-6 top-5 font-display text-6xl font-black text-white/[0.06]">{modeLabel.toUpperCase()}</span></div>}
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/60 to-transparent" />
        <div className="absolute bottom-0 left-0 right-0 space-y-2 p-5 sm:p-6">
          <div className="flex flex-wrap gap-2">
            <span className="rounded border border-primary/40 bg-background/80 px-3 py-1 text-xs font-bold uppercase text-primary-text">{tournament.status}</span>
            <span className="rounded border border-border bg-background/80 px-3 py-1 text-xs uppercase text-muted-foreground">{modeLabel}</span>
            {isFull && <span className="rounded border border-destructive/50 bg-background/80 px-3 py-1 text-xs font-bold uppercase text-destructive">Full</span>}
          </div>
          <h1 className="break-words font-display text-3xl font-black font-bold sm:text-4xl">{tournament.title}</h1>
          <TrustBadges t={tournament} />
        </div>
      </div>

      <section aria-label="Tournament facts" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Prize pool", formatMoney(tournament.prizePool)],
          ["Entry fee", tournament.entryFee === 0 ? "FREE" : `${formatMoney(tournament.entryFee)} / player`],
          ["Slots", `${tournament.filledSlots}/${tournament.maxSlots}`],
          ["Map", tournament.mapName ?? "—"],
          ["Starts", format(new Date(tournament.startDateTime), "MMM d, h:mm a")],
          ["Per-kill prize", tournament.perKillPrize ? formatMoney(tournament.perKillPrize) : "—"],
          ["Team total", payable === 0 ? "FREE" : formatMoney(payable)],
          ["Room opens", format(room.opensAt, "MMM d, h:mm a")],
        ].map(([label, value]) => (
          <Card key={label} className="border-border/50 bg-card/50"><CardContent className="p-4">
            <p className="text-xs uppercase text-muted-foreground">{label}</p>
            <p className="mt-1 break-words font-display text-lg font-bold sm:text-xl">{value}</p>
          </CardContent></Card>
        ))}
      </section>

      {conflict && <DisabledReason>{conflict}</DisabledReason>}
      {paidBlocked && !registered && <DisabledReason>{realMoney.reason} Paid registration for this tournament is disabled until payment configuration is restored.</DisabledReason>}

      <section aria-label="Registration" className="space-y-4">
        {registered ? (
          <Card className="border-success/30 bg-card/50"><CardContent className="space-y-4 p-5">
            <h2 className="flex items-center gap-2 font-display text-xl font-bold font-bold text-success">
              <CheckCircle2 className="h-5 w-5" aria-hidden /> You are registered
            </h2>
            <p className="text-sm text-muted-foreground">
              Status: <strong className="uppercase text-foreground">{tournament.registrationStatus ?? "registered"}</strong>
              {tournament.checkedIn ? " · Checked in" : ""}
              {tournament.waitlisted ? ` · Waitlist${tournament.waitlistPosition ? ` #${tournament.waitlistPosition}` : ""}` : ""}
            </p>
            {showRoom ? (
              <div className="space-y-3 rounded border border-success/30 bg-success/5 p-4">
                <p className="flex items-center gap-2 font-bold text-success"><Unlock className="h-4 w-4" aria-hidden /> Room open — join now</p>
                {[["Room ID", tournament.roomId!], ["Password", tournament.roomPassword!]].map(([label, value]) => (
                  <div key={label} className="flex flex-wrap items-center justify-between gap-2">
                    <p className="break-all">{label}: <strong className="tracking-widest">{value}</strong></p>
                    <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => copyText(label, value)} aria-label={`Copy ${label}`}>
                      <Copy className="mr-1 h-4 w-4" aria-hidden /> Copy
                    </Button>
                  </div>
                ))}
                <p className="text-xs text-muted-foreground">Do not share room credentials. Players whose UID is not registered may be removed.</p>
              </div>
            ) : eligibleStatus ? (
              <p className="flex items-start gap-2 rounded border border-border/40 bg-background/50 p-3 text-sm text-muted-foreground">
                <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                {room.state === "too-early"
                  ? `Room details appear here at ${format(room.opensAt, "MMM d, h:mm a")} (15 minutes before start), only for registered players.`
                  : room.state === "closed"
                    ? "The room release window has closed. If you could not join, contact support with your UID."
                    : "Room details are not posted yet. They will appear here inside the release window."}
              </p>
            ) : (
              <DisabledReason>Your registration is not verified yet, so room details are unavailable. If payment is pending, wait for verification or contact support.</DisabledReason>
            )}
            <div className="flex flex-wrap gap-3">
              {tournament.status === "upcoming" && !tournament.checkedIn && (
                <Button type="button" className="min-h-11" disabled={action.isPending} onClick={() => action.mutate("checkin")}>
                  {action.isPending ? "Checking in…" : "Check in"}
                </Button>
              )}
              <Button asChild variant="outline" className="min-h-11"><Link href="/my-matches">Open My Matches</Link></Button>
              {tournament.status === "upcoming" && (
                <Button type="button" variant="outline" className="min-h-11 border-destructive/50 text-destructive" disabled={action.isPending}
                  onClick={() => setConfirm({
                    title: "Cancel your registration?",
                    description: payable > 0
                      ? `Your slot will be released. Refund of ${formatMoney(payable)} follows the tournament refund policy${tournament.refundPolicy ? `: ${tournament.refundPolicy}` : " and is confirmed by the server response"}.`
                      : "Your slot will be released for another player.",
                    confirmLabel: "Cancel registration", destructive: true,
                    onConfirm: async () => { await action.mutateAsync("cancel").catch(() => {}); setConfirm(null); },
                  })}>
                  Cancel registration
                </Button>
              )}
            </div>
          </CardContent></Card>
        ) : tournament.status === "upcoming" ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            {authLoading ? <LoadingState label="Checking session…" />
              : !user ? (
                <Button asChild size="lg" className="min-h-12 flex-1 font-bold font-bold">
                  <Link href={`/login?returnTo=${encodeURIComponent(`/tournaments/${tournamentId}`)}`}><Swords className="mr-2 h-5 w-5" aria-hidden /> Log in to join</Link>
                </Button>
              ) : isFull ? (
                <>
                  <Button type="button" size="lg" disabled className="min-h-12 flex-1 font-bold font-bold">Tournament full</Button>
                  <Button type="button" size="lg" variant="outline" className="min-h-12 font-bold font-bold" onClick={() => { setWaitlistMode(true); setRegisterOpen(true); }}>
                    Join waitlist
                  </Button>
                </>
              ) : deadlinePassed ? (
                <DisabledReason>Registration for this tournament has closed.</DisabledReason>
              ) : (
                <Button type="button" size="lg" disabled={!canRegister} onClick={() => setRegisterOpen(true)} className="min-h-12 flex-1 font-bold font-bold">
                  <Swords className="mr-2 h-5 w-5" aria-hidden /> Join tournament{payable > 0 ? ` · ${formatMoney(payable)}` : " · Free"}
                </Button>
              )}
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => copyText("Tournament link", window.location.href)}>
              <Copy className="mr-2 h-4 w-4" aria-hidden /> Share link
            </Button>
          </div>
        ) : (
          <DisabledReason>{tournament.status === "ongoing" ? "This tournament has started. Registration is closed." : "This tournament is completed. See the final results below."}</DisabledReason>
        )}
      </section>

      <section aria-labelledby="rules-heading" className="grid gap-4 lg:grid-cols-2">
        <Card className="border-border/50 bg-card/40">
          <CardHeader><CardTitle id="rules-heading" className="font-display text-lg font-bold">Rules & eligibility</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            {tournament.description && <p className="whitespace-pre-line">{tournament.description}</p>}
            {tournament.rules && <p className="whitespace-pre-line">{tournament.rules}</p>}
            <ul className="list-disc space-y-1.5 pl-5">
              <li>Join with the exact UID and IGN you register. Wrong UID may mean removal without refund.</li>
              <li>No hacks, panels, teaming with other squads, or emulator use where the tournament bans it.</li>
              <li>Room credentials are for registered players only and appear 15 minutes before start.</li>
              <li>Check in before the deadline when check-in is open; no-shows can lose their slot to the waitlist.</li>
              {tournament.refundPolicy && <li>Refunds: {tournament.refundPolicy}</li>}
              {tournament.registrationDeadline && <li>Registration closes {format(new Date(tournament.registrationDeadline), "PPP p")}.</li>}
              {tournament.checkInDeadline && <li>Check-in closes {format(new Date(tournament.checkInDeadline), "PPP p")}.</li>}
            </ul>
          </CardContent>
        </Card>
        <Card className="border-border/50 bg-card/40">
          <CardHeader><CardTitle className="font-display text-lg font-bold">Points & prize trust</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p>Placement points: 1st 12 · 2nd 8 · 3rd 6 · 4th–6th 4 · 7th–10th 2 · 11th–15th 1. Each kill adds 1 point. Ties are decided by the published result order.</p>
            <dl className="space-y-1.5">
              <div className="flex justify-between gap-3"><dt>Prize pool</dt><dd className="font-bold text-foreground">{formatMoney(tournament.prizePool)}</dd></div>
              <div className="flex justify-between gap-3"><dt>Per-kill prize</dt><dd className="font-bold text-foreground">{tournament.perKillPrize ? formatMoney(tournament.perKillPrize) : "—"}</dd></div>
              {(tournament.prizeStatus || tournament.prizePayoutStatus) && (
                <div className="flex justify-between gap-3"><dt>Prize status</dt><dd className="font-bold uppercase text-foreground">{tournament.prizePayoutStatus ?? tournament.prizeStatus}</dd></div>
              )}
              {tournament.resultsVerified != null && (
                <div className="flex justify-between gap-3"><dt>Results verified</dt><dd className="font-bold text-foreground">{tournament.resultsVerified ? "Yes" : "Pending"}</dd></div>
              )}
              {tournament.disputeDeadline && (
                <div className="flex justify-between gap-3"><dt>Dispute by</dt><dd className="font-bold text-foreground">{format(new Date(tournament.disputeDeadline), "MMM d, h:mm a")}</dd></div>
              )}
            </dl>
            <TrustBadges t={tournament} />
            <Button type="button" variant="outline" className="min-h-11" onClick={() => user ? setReportOpen(true) : toast({ title: "Log in to report", variant: "destructive" })}>
              <Flag className="mr-2 h-4 w-4" aria-hidden /> Report a problem / dispute
            </Button>
          </CardContent>
        </Card>
      </section>

      {tournament.status === "completed" && (
        <Card className="border-success/20 bg-card/50">
          <CardHeader><CardTitle className="flex items-center gap-2 font-display font-bold text-success">
            <Crown className="h-5 w-5" aria-hidden /> Final results
          </CardTitle></CardHeader>
          <CardContent>
            {results.isLoading ? <LoadingState label="Loading results…" />
              : results.isError ? <ErrorState error={results.error} title="Results could not be loaded" onRetry={() => results.refetch()} retrying={results.isFetching} />
              : entries.length === 0 ? <EmptyState title="Results not posted yet" description="The organizer has not published verified results for this tournament yet." />
              : (
                <div className="overflow-x-auto">
                  <Table className="min-w-[620px]">
                    <caption className="sr-only">Final tournament results with placement, kills, points breakdown and prize</caption>
                    <TableHeader><TableRow>
                      <TableHead scope="col">Rank</TableHead><TableHead scope="col">Player</TableHead>
                      <TableHead scope="col" className="text-right">Placement</TableHead><TableHead scope="col" className="text-right">Kills</TableHead>
                      <TableHead scope="col" className="text-right">Points (place + kills)</TableHead><TableHead scope="col" className="text-right">Prize</TableHead>
                      <TableHead scope="col">Payout</TableHead>
                    </TableRow></TableHeader>
                    <TableBody>
                      {entries.map((entry, i) => {
                        const placement = Number(entry.placement ?? 0);
                        const kills = Number(entry.kills ?? 0);
                        const total = Number(entry.totalPoints ?? entry.points ?? placementPoints(placement) + kills);
                        const prize = Number(entry.prize ?? entry.prizeWon ?? 0);
                        return (
                          <TableRow key={entry.id ?? i} className={placement === 1 ? "bg-success/5" : ""}>
                            <TableCell className="font-bold">#{entry.rank ?? i + 1}</TableCell>
                            <TableCell className="font-bold">
                              {entry.user?.id ? <Link href={`/profile/${entry.user.id}`} className="underline-offset-4 hover:underline">{entry.user?.inGameName ?? "Player"}</Link> : (entry.user?.inGameName ?? "—")}
                              {placement === 1 && <span className="ml-2 rounded border border-yellow-400/40 bg-yellow-400/10 px-2 py-0.5 text-xs font-bold text-yellow-300">BOOYAH</span>}
                            </TableCell>
                            <TableCell className="text-right">#{placement || "—"}</TableCell>
                            <TableCell className="text-right">{kills}</TableCell>
                            <TableCell className="text-right font-bold text-primary-text">{total} <span className="font-normal text-muted-foreground">({placementPoints(placement)} + {kills})</span></TableCell>
                            <TableCell className="text-right font-bold text-success">{prize > 0 ? formatMoney(prize) : "—"}</TableCell>
                            <TableCell className="text-xs uppercase">{entry.payoutStatus ?? entry.prizeStatus ?? (prize > 0 ? "pending" : "—")}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
          </CardContent>
        </Card>
      )}

      <Dialog open={registerOpen} onOpenChange={open => { if (!register.isPending) setRegisterOpen(open); }}>
        <DialogContent className="max-w-lg border-primary/30 bg-card">
          <DialogHeader>
            <DialogTitle className="font-display font-bold text-primary-text">{waitlistMode ? "Join waitlist" : "Join tournament"}</DialogTitle>
            <DialogDescription>{tournament.title} · {modeLabel} · {format(new Date(tournament.startDateTime), "PPP p")} · {tournament.mapName}</DialogDescription>
          </DialogHeader>
          <div className="space-y-5">
            {conflict && <DisabledReason>{conflict}</DisabledReason>}
            <fieldset className="space-y-3">
              <legend className="text-xs uppercase text-muted-foreground">Player details ({teamSize} player{teamSize === 1 ? "" : "s"})</legend>
              {[{ member: playerInfo, label: "Player 1 — You", set: (m: TeamMember) => setPlayerInfo(m) },
                ...teamMembers.map((member, i) => ({
                  member, label: `Player ${i + 2} — Teammate ${i + 1}`,
                  set: (m: TeamMember) => setTeamMembers(prev => prev.map((x, j) => j === i ? m : x)),
                }))].map(({ member, label, set }, i) => (
                <div key={label} className="space-y-2 rounded border border-border/40 bg-background/40 p-3">
                  <p className="text-xs font-bold font-bold text-muted-foreground">{label}</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor={`reg-uid-${i}`}>Free Fire UID</Label>
                      <Input id={`reg-uid-${i}`} inputMode="numeric" autoComplete="off" value={member.uid}
                        onChange={e => set({ ...member, uid: e.target.value })} placeholder="1234567890" className="font-mono" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`reg-ign-${i}`}>In-game name</Label>
                      <Input id={`reg-ign-${i}`} autoComplete="off" value={member.name}
                        onChange={e => set({ ...member, name: e.target.value })} placeholder="IGN" className="font-mono" />
                    </div>
                  </div>
                </div>
              ))}
              <p className="text-xs text-muted-foreground">Every UID must be different. Use the exact account that will enter the room.</p>
            </fieldset>

            {payable > 0 ? (
              <div className="space-y-2 rounded border border-primary/20 bg-primary/5 p-4 text-sm">
                <div className="flex justify-between"><span className="text-muted-foreground">Fee per player</span><span className="font-bold">{formatMoney(tournament.entryFee)}</span></div>
                {teamSize > 1 && <div className="flex justify-between text-xs"><span className="text-muted-foreground">Team size</span><span>× {teamSize}</span></div>}
                <div className="flex justify-between border-t border-border/30 pt-2"><span className="font-bold text-muted-foreground">Total payable</span><span className="font-bold text-primary-text">{formatMoney(payable)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Your wallet</span><span className="font-bold">{walletBalance == null ? "Unavailable" : formatMoney(walletBalance)}</span></div>
                {walletBalance != null && walletBalance < payable && (
                  <p className="flex items-center gap-1 text-xs text-destructive"><AlertTriangle className="h-3.5 w-3.5" aria-hidden /> You need {formatMoney(payable - walletBalance)} more.</p>
                )}
              </div>
            ) : <SuccessNote>Free tournament — no payment needed.</SuccessNote>}

            <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm text-muted-foreground">
              <input type="checkbox" checked={acceptedRules} onChange={e => setAcceptedRules(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-cyan-400" />
              <span>I confirm all UIDs/IGNs are correct and eligible, we accept the rules above (no hacks/teaming), and I understand the refund policy{payable > 0 ? ` and that ${formatMoney(payable)} will be deducted from my wallet` : ""}.</span>
            </label>
            {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}

            {payable > 0 && walletBalance != null && walletBalance < payable ? (
              <Button asChild className="min-h-12 w-full font-bold font-bold">
                <Link href="/wallet"><Wallet className="mr-2 h-4 w-4" aria-hidden /> Deposit to join</Link>
              </Button>
            ) : (
              <Button type="button" onClick={handleRegister} disabled={register.isPending || action.isPending || (paidBlocked && !waitlistMode)} className="min-h-12 w-full font-bold font-bold">
                {register.isPending || action.isPending ? "Working…" : waitlistMode ? "Join waitlist" : payable > 0 ? `Confirm and pay ${formatMoney(payable)}` : "Confirm registration"}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!insufficient} onOpenChange={open => { if (!open) setInsufficient(null); }}>
        <DialogContent className="max-w-sm border-destructive/40 bg-card">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display font-bold text-destructive">
              <AlertTriangle className="h-5 w-5" aria-hidden /> Deposit required
            </DialogTitle>
            <DialogDescription>Your wallet balance is not enough for this registration. No amount was deducted.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 text-sm">
            <div className="space-y-2 rounded border border-destructive/20 bg-destructive/5 p-4">
              <div className="flex justify-between"><span className="text-muted-foreground">Required</span><span className="font-bold text-destructive">{formatMoney(insufficient?.required)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Your balance</span><span className="font-bold">{formatMoney(insufficient?.balance)}</span></div>
              <div className="flex justify-between border-t border-border/30 pt-2"><span className="text-muted-foreground">Shortfall</span><span className="font-bold text-warning">{formatMoney(Math.max(0, (insufficient?.required ?? 0) - (insufficient?.balance ?? 0)))}</span></div>
            </div>
            <div className="flex gap-3">
              <Button asChild className="min-h-11 flex-1 font-bold font-bold"><Link href="/wallet"><Wallet className="mr-2 h-4 w-4" aria-hidden /> Go to wallet</Link></Button>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setInsufficient(null)}>Cancel</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={reportOpen} onOpenChange={open => { if (!report.isPending) setReportOpen(open); }}>
        <DialogContent className="max-w-md border-primary/30 bg-card">
          <DialogHeader>
            <DialogTitle className="font-display font-bold">Report / dispute</DialogTitle>
            <DialogDescription>Describe what happened, with UIDs, placement and any screenshot or video link. Do not share passwords or OTPs.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="dispute-text">Details</Label>
              <textarea id="dispute-text" value={reportText} onChange={e => setReportText(e.target.value)} rows={5} maxLength={2000}
                className="w-full rounded-md border border-input bg-background/50 px-3 py-2 text-sm" placeholder="Match time, UIDs involved, what rule was broken, evidence link…" />
            </div>
            <Button type="button" className="min-h-11 w-full" disabled={report.isPending || reportText.trim().length < 10} onClick={() => report.mutate()}>
              {report.isPending ? "Submitting…" : "Submit report"}
            </Button>
            <p className="text-sm text-muted-foreground">Prefer direct help? <Link href="/support" className="text-primary-text underline">Open support</Link>.</p>
          </div>
        </DialogContent>
      </Dialog>

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <CalendarClock className="h-4 w-4" aria-hidden /> Times are shown in your device timezone. <Users className="h-4 w-4" aria-hidden /> Need teammates? <Link href="/looking-for-team" className="text-primary-text underline">Find a team</Link>
        <MapIcon className="hidden h-4 w-4" aria-hidden />
      </p>
      <ConfirmDialog request={confirm} pending={action.isPending} onClose={() => setConfirm(null)} />
    </div>
  );
}
