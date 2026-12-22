import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Users, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog, EmptyState, ErrorState, LoadingState, PaginationControls, type ConfirmRequest } from "@/components/query-state";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { createLookingForTeam, createTeam, deleteLookingForTeam, fetchLookingForTeam, fetchMyTeams, isFeatureUnavailable } from "@/lib/api-extras";
import { errorMessage, paginate } from "@/lib/product";

const PAGE_SIZE = 12;

export default function LookingForTeam() {
  const { user, isAuthenticated } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState("all");
  const [page, setPage] = useState(1);
  const [form, setForm] = useState({ mode: "squad", role: "", rank: "", availability: "", message: "" });
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);

  const query = useQuery({ queryKey: ["looking-for-team"], queryFn: fetchLookingForTeam, retry: false });
  const teams = useQuery({ queryKey: ["my-teams"], queryFn: fetchMyTeams, enabled: isAuthenticated, retry: false });
  const [teamName, setTeamName] = useState("");
  const createSavedTeam = useMutation({ mutationFn: () => createTeam({ name: teamName.trim() }), onSuccess: () => { toast({ title: "Team created" }); setTeamName(""); qc.invalidateQueries({ queryKey: ["my-teams"] }); }, onError: (err) => toast({ title: "Could not create team", description: errorMessage(err), variant: "destructive" }) });
  const unavailable = query.isError && isFeatureUnavailable(query.error);

  const create = useMutation({
    mutationFn: () => createLookingForTeam({ ...form, role: form.role.trim(), rank: form.rank.trim(), availability: form.availability.trim(), message: form.message.trim() }),
    onSuccess: () => { toast({ title: "Post published", description: "Players can now find you on the board." }); setForm({ mode: "squad", role: "", rank: "", availability: "", message: "" }); qc.invalidateQueries({ queryKey: ["looking-for-team"] }); },
    onError: (err) => toast({ title: "Could not publish", description: isFeatureUnavailable(err) ? "Looking-for-team is not available yet." : errorMessage(err), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: (id: number) => deleteLookingForTeam(id),
    onSuccess: () => { toast({ title: "Post removed" }); qc.invalidateQueries({ queryKey: ["looking-for-team"] }); },
    onError: (err) => toast({ title: "Could not remove post", description: errorMessage(err), variant: "destructive" }),
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (query.data ?? []).filter((p) =>
      (mode === "all" || p.mode === mode) &&
      (!q || `${p.inGameName ?? ""} ${p.username ?? ""} ${p.role ?? ""} ${p.rank ?? ""} ${p.message ?? ""}`.toLowerCase().includes(q)));
  }, [query.data, search, mode]);
  const { items, totalPages, total, page: safePage } = paginate(filtered, page, PAGE_SIZE);

  return (
    <div className="space-y-8 pb-12">
      <div>
        <h1 className="font-display text-3xl md:text-4xl font-black font-bold flex items-center gap-3"><Users className="h-8 w-8 text-primary-text" aria-hidden /> Looking for team</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Find duo and squad teammates by mode, role and availability. Never share your account password or OTP with anyone you meet here.</p>
      </div>

      {isAuthenticated ? (
        <Card className="bg-card/60 border-primary/20">
          <CardHeader><CardTitle className="font-display font-bold text-lg">Post that you are looking</CardTitle></CardHeader>
          <CardContent>
            <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => { e.preventDefault(); if (!form.message.trim() && !form.role.trim()) { toast({ title: "Add a role or a short message", variant: "destructive" }); return; } create.mutate(); }}>
              <div className="space-y-2">
                <Label htmlFor="lft-mode">Mode</Label>
                <Select value={form.mode} onValueChange={(v) => setForm((f) => ({ ...f, mode: v }))}>
                  <SelectTrigger id="lft-mode" className="min-h-11"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="duo">Duo</SelectItem><SelectItem value="squad">Squad</SelectItem></SelectContent>
                </Select>
              </div>
              <div className="space-y-2"><Label htmlFor="lft-role">Role / playstyle</Label><Input id="lft-role" value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))} placeholder="e.g. Rusher, sniper, support" maxLength={60} /></div>
              <div className="space-y-2"><Label htmlFor="lft-rank">Rank / level</Label><Input id="lft-rank" value={form.rank} onChange={(e) => setForm((f) => ({ ...f, rank: e.target.value }))} placeholder="e.g. Heroic, level 62" maxLength={40} /></div>
              <div className="space-y-2"><Label htmlFor="lft-availability">Availability</Label><Input id="lft-availability" value={form.availability} onChange={(e) => setForm((f) => ({ ...f, availability: e.target.value }))} placeholder="e.g. Evenings IST, weekends" maxLength={80} /></div>
              <div className="space-y-2 sm:col-span-2"><Label htmlFor="lft-message">Message</Label><Input id="lft-message" value={form.message} onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))} placeholder="What kind of team are you looking for?" maxLength={240} /></div>
              <div className="flex items-end"><Button type="submit" disabled={create.isPending || unavailable} className="min-h-11 w-full">{create.isPending ? "Publishing…" : "Publish post"}</Button></div>
            </form>
            {unavailable && <p className="mt-3 text-sm text-yellow-200">Looking-for-team is not available yet on this server. Posting is disabled until it launches.</p>}
          </CardContent>
        </Card>
      ) : (
        <EmptyState title="Log in to post" description="You can browse players below. Log in to publish your own looking-for-team post."
          action={<Button asChild className="min-h-11"><Link href={`/login?returnTo=${encodeURIComponent("/looking-for-team")}`}>Log in</Link></Button>} />
      )}

      {isAuthenticated && (
        <section className="surface-panel p-5" aria-labelledby="saved-teams-heading">
          <h2 id="saved-teams-heading" className="font-display text-xl font-black">My saved teams</h2>
          <p className="mt-1 text-sm text-muted-foreground">Create a roster once, then invite players by Free Fire UID from the team API flow.</p>
          <form className="mt-4 flex flex-col gap-3 sm:flex-row" onSubmit={(e) => { e.preventDefault(); if (teamName.trim().length >= 2) createSavedTeam.mutate(); }}>
            <div className="flex-1 space-y-2"><Label htmlFor="team-name">Team name</Label><Input id="team-name" value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder="e.g. Midnight Squad" maxLength={60} /></div>
            <div className="flex items-end"><Button type="submit" disabled={createSavedTeam.isPending || teamName.trim().length < 2} className="min-h-11 w-full sm:w-auto">{createSavedTeam.isPending ? "Creating…" : "Create team"}</Button></div>
          </form>
          {teams.isLoading ? <p className="mt-4 text-sm text-muted-foreground" role="status">Loading teams…</p>
          : teams.isError ? <p className="mt-4 text-sm text-destructive">Teams could not be loaded. <button type="button" className="underline" onClick={() => teams.refetch()}>Retry</button></p>
          : !teams.data?.teams.length ? <p className="mt-4 text-sm text-muted-foreground">No saved team yet.</p>
          : <ul className="mt-4 grid gap-3 sm:grid-cols-2">{teams.data.teams.map(team => <li key={team.id} className="rounded-2xl border border-border bg-surface-2/60 p-4"><h3 className="font-display font-bold">{team.name}{team.tag ? ` · ${team.tag}` : ""}</h3><p className="mt-1 text-sm text-muted-foreground">{team.members.length} active player{team.members.length === 1 ? "" : "s"}: {team.members.map(m => m.inGameName).join(", ")}</p></li>)}</ul>}
        </section>
      )}

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex-1 space-y-2">
          <Label htmlFor="lft-search">Search players</Label>
          <Input id="lft-search" type="search" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Name, role, rank…" className="min-h-11" />
        </div>
        <div className="space-y-2 sm:w-48">
          <Label htmlFor="lft-filter-mode">Mode</Label>
          <Select value={mode} onValueChange={(v) => { setMode(v); setPage(1); }}>
            <SelectTrigger id="lft-filter-mode" className="min-h-11"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All modes</SelectItem><SelectItem value="duo">Duo</SelectItem><SelectItem value="squad">Squad</SelectItem></SelectContent>
          </Select>
        </div>
      </div>

      {query.isLoading ? <LoadingState label="Loading players…" />
        : unavailable ? <EmptyState title="Coming soon" description="The looking-for-team board is not available yet. Check back after the next update." />
        : query.isError ? <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
        : filtered.length === 0 ? <EmptyState title="No players found" description="No posts match your search yet. Try a different mode, or publish the first post." />
        : (
          <>
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((p) => (
                <li key={p.id}>
                  <Card className="h-full bg-card/60 border-border/60">
                    <CardContent className="space-y-3 p-5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h2 className="truncate font-display text-lg font-bold">{p.inGameName || p.username || "Player"}</h2>
                          {p.freeFireUid && <p className="font-mono text-xs text-muted-foreground">UID {p.freeFireUid}</p>}
                        </div>
                        {p.mode && <Badge variant="outline" className="uppercase">{p.mode}</Badge>}
                      </div>
                      <dl className="space-y-1 text-sm">
                        {p.role && <div className="flex gap-2"><dt className="text-muted-foreground">Role</dt><dd>{p.role}</dd></div>}
                        {p.rank && <div className="flex gap-2"><dt className="text-muted-foreground">Rank</dt><dd>{p.rank}</dd></div>}
                        {p.availability && <div className="flex gap-2"><dt className="text-muted-foreground">Available</dt><dd>{p.availability}</dd></div>}
                      </dl>
                      {p.message && <p className="text-sm text-muted-foreground break-words">{p.message}</p>}
                      {user && p.userId === user.id && (
                        <Button type="button" variant="outline" className="min-h-11" disabled={remove.isPending}
                          onClick={() => setConfirm({ title: "Remove your post?", description: "Your looking-for-team post will be taken off the board.", confirmLabel: "Remove post", destructive: true, onConfirm: async () => { await remove.mutateAsync(p.id); setConfirm(null); } })}>
                          <Trash2 className="mr-2 h-4 w-4" aria-hidden /> Remove my post
                        </Button>
                      )}
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
            <PaginationControls page={safePage} totalPages={totalPages} total={total} onPage={setPage} label="Looking for team pages" />
          </>
        )}
      <ConfirmDialog request={confirm} pending={remove.isPending} onClose={() => setConfirm(null)} />
    </div>
  );
}
