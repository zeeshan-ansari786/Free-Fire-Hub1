import { useMemo, useState } from "react";
import { useGetTournaments, getGetTournamentsQueryKey, type GetTournamentsStatus } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import TournamentCard from "@/components/tournament-card";
import { EmptyState, ErrorState, PaginationControls } from "@/components/query-state";
import { filterTournaments, paginate, type TournamentSort } from "@/lib/product";

const STATUSES: Array<{ value: GetTournamentsStatus | "all"; label: string }> = [
  { value: "upcoming", label: "Upcoming" },
  { value: "ongoing", label: "Ongoing" },
  { value: "completed", label: "Completed" },
  { value: "all", label: "All" },
];
const PAGE_SIZE = 12;

function initialParam(name: string, fallback: string): string {
  return new URLSearchParams(window.location.search).get(name) ?? fallback;
}

export default function Tournaments() {
  const [status, setStatus] = useState<string>(() => initialParam("status", "upcoming"));
  const [search, setSearch] = useState(() => initialParam("q", ""));
  const [mode, setMode] = useState(() => initialParam("mode", "all"));
  const [map, setMap] = useState(() => initialParam("map", "all"));
  const [fee, setFee] = useState(() => initialParam("fee", "all"));
  const [availability, setAvailability] = useState(() => initialParam("availability", "all"));
  const [sort, setSort] = useState<TournamentSort>(() => (initialParam("sort", "starting-soon") as TournamentSort));
  const [page, setPage] = useState(1);

  const syncUrl = (next: Record<string, string>) => {
    const params = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(next)) {
      if (!v || v === "all") params.delete(k); else params.set(k, v);
    }
    window.history.replaceState(null, "", `${window.location.pathname}${params.toString() ? `?${params}` : ""}`);
  };
  const update = (setter: (v: never) => void, key: string) => (v: string) => { (setter as (x: string) => void)(v); setPage(1); syncUrl({ [key]: v }); };

  const apiStatus = status === "all" ? undefined : (status as GetTournamentsStatus);
  const query = useGetTournaments(
    { status: apiStatus, limit: 50, page: 1 },
    { query: { queryKey: getGetTournamentsQueryKey({ status: apiStatus, limit: 50, page: 1 }), refetchInterval: 60_000 } }
  );

  const maps = useMemo(() => [...new Set((query.data?.tournaments ?? []).map(t => t.mapName).filter(Boolean))].sort(), [query.data]);
  const filtered = useMemo(
    () => filterTournaments(query.data?.tournaments ?? [], { search, mode, map, fee, availability, sort }),
    [query.data, search, mode, map, fee, availability, sort]
  );
  const { items, totalPages, total, page: safePage } = paginate(filtered, page, PAGE_SIZE);
  const hasFilters = search || mode !== "all" || map !== "all" || fee !== "all" || availability !== "all";
  const clearFilters = () => {
    setSearch(""); setMode("all"); setMap("all"); setFee("all"); setAvailability("all"); setPage(1);
    syncUrl({ q: "", mode: "all", map: "all", fee: "all", availability: "all" });
  };

  const selectField = (id: string, label: string, value: string, onChange: (v: string) => void, options: Array<[string, string]>) => (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="min-h-11"><SelectValue /></SelectTrigger>
        <SelectContent>{options.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );

  return (
    <div className="space-y-8 pb-12">
      <div>
        <h1 className="font-display text-4xl font-black font-bold">Tournaments</h1>
        <p className="mt-2 text-muted-foreground">Compare start time, map, mode, entry fee, prize pool and open slots before you register.</p>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Tournament status">
        {STATUSES.map(s => (
          <Button key={s.value} type="button" variant={status === s.value ? "default" : "outline"} aria-pressed={status === s.value}
            className="min-h-11 font-bold" onClick={() => update(setStatus as never, "status")(s.value)}>
            {s.label}
          </Button>
        ))}
      </div>

      <form className="grid gap-4 rounded-xl border border-border/60 bg-card/50 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6" onSubmit={e => e.preventDefault()} aria-label="Search and filter tournaments">
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="t-search">Search</Label>
          <Input id="t-search" type="search" value={search} placeholder="Title, map or mode…" className="min-h-11"
            onChange={e => { setSearch(e.target.value); setPage(1); syncUrl({ q: e.target.value }); }} />
        </div>
        {selectField("t-mode", "Mode", mode, update(setMode as never, "mode"), [["all","All modes"],["solo","Solo"],["duo","Duo"],["squad","Squad"]])}
        {selectField("t-map", "Map", map, update(setMap as never, "map"), [["all","All maps"], ...maps.map(m => [m, m] as [string, string])])}
        {selectField("t-fee", "Entry fee", fee, update(setFee as never, "fee"), [["all","Free + paid"],["free","Free only"],["paid","Paid only"]])}
        {selectField("t-availability", "Slots", availability, update(setAvailability as never, "availability"), [["all","Any"],["open","Slots open"],["full","Full"]])}
        {selectField("t-sort", "Sort by", sort, v => { setSort(v as TournamentSort); setPage(1); syncUrl({ sort: v }); },
          [["starting-soon","Starting soon"],["prize-high","Prize: high to low"],["fee-low","Fee: low to high"],["slots-open","Most slots open"]])}
        {hasFilters && (
          <div className="flex items-end"><Button type="button" variant="outline" className="min-h-11 w-full" onClick={clearFilters}>Clear filters</Button></div>
        )}
      </form>

      {query.isLoading ? (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-label="Loading tournaments">
          {[1,2,3,4,5,6].map(i => <div key={i} className="h-72 animate-pulse rounded-xl border border-border bg-card" />)}
        </div>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : filtered.length === 0 ? (
        <EmptyState title="No tournaments match" description={hasFilters ? "Try clearing a filter or choosing a different status." : "No tournaments are listed in this status right now. Check back soon."}
          action={hasFilters ? <Button type="button" variant="outline" className="min-h-11" onClick={clearFilters}>Clear filters</Button> : undefined} />
      ) : (
        <>
          <p aria-live="polite" className="font-mono text-sm text-muted-foreground">
            {total} tournament{total === 1 ? "" : "s"} found
            {(query.data?.total ?? 0) > 50 ? ` (showing the first 50 of ${query.data?.total} in this status — narrow the status to see more)` : ""}
          </p>
          <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {items.map(t => <li key={t.id}><TournamentCard t={t} /></li>)}
          </ul>
          <PaginationControls page={safePage} totalPages={totalPages} total={total} onPage={setPage} label="Tournament pages" />
        </>
      )}
    </div>
  );
}
