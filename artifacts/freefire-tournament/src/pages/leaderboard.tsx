import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useGetGlobalLeaderboard, getGetGlobalLeaderboardQueryKey } from "@workspace/api-client-react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Trophy } from "lucide-react";
import { EmptyState, ErrorState, PaginationControls } from "@/components/query-state";
import { useAuth } from "@/hooks/use-auth";
import { formatMoney } from "@/lib/product";

const LIMIT = 25;

export default function Leaderboard() {
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const query = useGetGlobalLeaderboard(
    { page, limit: LIMIT },
    { query: { queryKey: getGetGlobalLeaderboardQueryKey({ page, limit: LIMIT }), placeholderData: (prev) => prev } }
  );
  const players = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = query.data?.players ?? [];
    return q ? list.filter(p => `${p.user.inGameName} ${p.user.freeFireUid}`.toLowerCase().includes(q)) : list;
  }, [query.data, search]);
  const total = (query.data as { total?: number } | undefined)?.total;
  const totalPages = total != null ? Math.max(1, Math.ceil(total / LIMIT)) : (query.data?.players?.length === LIMIT ? page + 1 : page);

  return (
    <div className="mx-auto max-w-5xl space-y-8 pb-12">
      <div className="space-y-3 text-center">
        <Trophy className="mx-auto h-10 w-10 text-success" aria-hidden />
        <h1 className="font-display text-4xl font-black font-bold sm:text-5xl">Global rankings</h1>
        <p className="mx-auto max-w-xl text-muted-foreground">Ranked from published tournament results: placement points plus kills, with earnings shown separately.</p>
      </div>

      <div className="mx-auto max-w-md space-y-2">
        <Label htmlFor="lb-search">Search this page by IGN or UID</Label>
        <Input id="lb-search" type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Player name or UID…" className="min-h-11" />
      </div>

      <Card className="border-border/50 bg-card/80">
        <CardContent className="space-y-4 p-4 sm:p-6">
          {query.isLoading ? (
            <div className="space-y-3" role="status" aria-label="Loading rankings">{[1,2,3,4,5].map(i => <div key={i} className="h-12 animate-pulse rounded bg-border/20" />)}</div>
          ) : query.isError ? (
            <ErrorState error={query.error} title="Rankings could not be loaded" onRetry={() => query.refetch()} retrying={query.isFetching} />
          ) : players.length === 0 ? (
            <EmptyState title={search ? "No player matches" : "Leaderboard is empty"}
              description={search ? "No player on this page matches your search. Try another page or clear the search." : "Once tournament results are published, ranked players will appear here."} />
          ) : (
            <div className="overflow-x-auto">
              <Table className="min-w-[620px]">
                <caption className="sr-only">Global player rankings, page {page}</caption>
                <TableHeader><TableRow>
                  <TableHead scope="col" className="text-center">Rank</TableHead>
                  <TableHead scope="col">Player</TableHead>
                  <TableHead scope="col" className="text-right">Points</TableHead>
                  <TableHead scope="col" className="text-right">Kills</TableHead>
                  <TableHead scope="col" className="text-right">Matches</TableHead>
                  <TableHead scope="col" className="text-right">Earnings</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {players.map(player => {
                    const isMe = user?.id === player.user.id;
                    return (
                      <TableRow key={player.user.id} className={`font-mono ${player.rank === 1 ? "bg-success/10" : ""} ${isMe ? "outline outline-1 outline-primary/60" : ""}`}>
                        <TableCell className="text-center font-bold">#{player.rank}</TableCell>
                        <TableCell>
                          <Link href={`/profile/${player.user.id}`} className="inline-flex min-h-11 items-center gap-2 font-display text-lg font-bold tracking-wider hover:text-primary-text">
                            <span className="break-all">{player.user.inGameName}</span>
                            {isMe && <span className="rounded border border-primary/50 px-1.5 py-0.5 font-mono text-[11px] uppercase text-primary-text">You</span>}
                          </Link>
                        </TableCell>
                        <TableCell className="text-right text-lg font-bold text-primary-text">{player.totalPoints}</TableCell>
                        <TableCell className="text-right text-muted-foreground">{player.totalKills}</TableCell>
                        <TableCell className="text-right text-muted-foreground">{player.matchesPlayed}</TableCell>
                        <TableCell className="text-right font-bold text-success">{player.totalEarnings > 0 ? formatMoney(player.totalEarnings) : "—"}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          <PaginationControls page={page} totalPages={totalPages} total={total} onPage={setPage} label="Leaderboard pages" />
        </CardContent>
      </Card>
    </div>
  );
}
