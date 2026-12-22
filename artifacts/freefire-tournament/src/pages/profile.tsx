import { Link, useParams } from "wouter";
import { useGetPlayerProfile, getGetPlayerProfileQueryKey } from "@workspace/api-client-react";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Award, Settings, User } from "lucide-react";
import { EmptyState, ErrorState, LoadingState } from "@/components/query-state";
import { formatMoney } from "@/lib/product";

export default function Profile() {
  const { userId: urlUserId } = useParams<{ userId?: string }>();
  const { user: currentUser, isLoading: authLoading } = useAuth();
  const parsed = urlUserId ? Number.parseInt(urlUserId, 10) : currentUser?.id;
  const targetId = parsed != null && Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;

  const query = useGetPlayerProfile(targetId as number, {
    query: { enabled: !!targetId, queryKey: getGetPlayerProfileQueryKey(targetId as number) },
  });

  if (!urlUserId && authLoading) return <LoadingState label="Loading your profile…" />;
  if (urlUserId && !targetId) return <ErrorState error={{ status: 404 }} title="Profile not found" />;
  if (query.isLoading) return <LoadingState label="Loading profile…" />;
  if (query.isError) return <ErrorState error={query.error} title="Profile could not be loaded" onRetry={() => query.refetch()} retrying={query.isFetching} />;
  if (!query.data) return <ErrorState error={{ status: 404 }} title="Profile not found" />;

  const profile = query.data as typeof query.data & { winRate?: number | null };
  const user = profile.user;
  const isMe = currentUser?.id === user.id;
  const stats: Array<[string, string]> = [
    ["Global rank", profile.globalRank ? `#${profile.globalRank}` : "Unranked"],
    ["Total kills", String(profile.totalKills ?? 0)],
    ["Matches", String(profile.matchesPlayed ?? 0)],
    ["Earnings", formatMoney(profile.totalEarnings)],
    ...(profile.winRate != null ? [["Win rate", `${Math.round(profile.winRate * (profile.winRate <= 1 ? 100 : 1))}%`] as [string, string]] : []),
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-8 pb-12">
      <div className="flex flex-col items-center rounded-xl border border-border/50 bg-card px-4 py-10 text-center sm:px-8">
        <div className="mb-4 flex h-24 w-24 items-center justify-center rounded-full border-4 border-primary bg-background sm:h-28 sm:w-28">
          <User className="h-12 w-12 text-primary-text" aria-hidden />
        </div>
        <h1 className="max-w-full break-words font-display text-3xl font-black font-bold sm:text-4xl">{user.inGameName}</h1>
        <div className="mt-3 flex flex-wrap justify-center gap-2 font-mono text-sm text-muted-foreground">
          <span className="break-all rounded border border-border/50 bg-background/50 px-3 py-1">UID: {user.freeFireUid}</span>
          {isMe && <span className="break-all rounded border border-border/50 bg-background/50 px-3 py-1">@{user.username}</span>}
        </div>
        {isMe && (
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Button asChild variant="outline" className="min-h-11"><Link href="/account"><Settings className="mr-2 h-4 w-4" aria-hidden /> Account settings</Link></Button>
            <Button asChild variant="outline" className="min-h-11"><Link href="/my-matches">My matches</Link></Button>
            <Button asChild variant="outline" className="min-h-11"><Link href="/wallet">Wallet</Link></Button>
          </div>
        )}
      </div>

      <section aria-label="Player statistics" className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {stats.map(([label, value]) => (
          <Card key={label} className="border-border/50 bg-card/50">
            <CardContent className="space-y-1 p-5 text-center">
              <p className="font-mono text-xs font-bold text-muted-foreground">{label}</p>
              <p className="break-words font-display text-2xl font-bold sm:text-3xl">{value}</p>
            </CardContent>
          </Card>
        ))}
      </section>

      <Card className="border-border/50 bg-card/50">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 font-display text-xl font-bold">
            <Award className="h-5 w-5 text-primary-text" aria-hidden /> Tournament history
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!profile.recentTournaments?.length ? (
            <EmptyState title="No tournament results yet" description={isMe ? "Register for a tournament and your published results will appear here." : "This player has no published tournament results yet."}
              action={isMe ? <Button asChild className="min-h-11"><Link href="/tournaments">Browse tournaments</Link></Button> : undefined} />
          ) : (
            <ul className="space-y-3">
              {profile.recentTournaments.map(entry => (
                <li key={entry.id}>
                  <Link href={`/tournaments/${entry.tournamentId}`}
                    className="flex flex-col justify-between gap-3 rounded border border-border/50 bg-background/50 p-4 transition-colors hover:border-primary/40 sm:flex-row sm:items-center"
                    aria-label={`Tournament ${entry.tournamentId}, rank ${entry.rank}, ${entry.kills} kills`}>
                    <span>
                      <span className="block font-display text-lg font-bold font-bold">Tournament #{entry.tournamentId}</span>
                      <span className="mt-1 block font-mono text-xs text-muted-foreground">Placement #{entry.placement} · {entry.totalPoints} points</span>
                    </span>
                    <span className="flex gap-6 font-mono text-sm">
                      <span className="text-center"><span className="block text-[11px] uppercase text-muted-foreground">Rank</span><strong>#{entry.rank}</strong></span>
                      <span className="text-center"><span className="block text-[11px] uppercase text-muted-foreground">Kills</span><strong className="text-primary-text">{entry.kills}</strong></span>
                      <span className="text-center"><span className="block text-[11px] uppercase text-muted-foreground">Prize</span><strong className="text-success">{entry.prize > 0 ? formatMoney(entry.prize) : "—"}</strong></span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
