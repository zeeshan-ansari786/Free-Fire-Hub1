import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useGetNotifications, getGetNotificationsQueryKey } from "@workspace/api-client-react";
import { format } from "date-fns";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowRight, Bell, CheckCheck, Info, Trophy, Zap } from "lucide-react";
import { EmptyState, ErrorState, PaginationControls } from "@/components/query-state";
import { useToast } from "@/hooks/use-toast";
import { isFeatureUnavailable, markAllNotificationsRead, markNotificationRead } from "@/lib/api-extras";
import { errorMessage, normalizeNotifications, paginate } from "@/lib/product";

type Notif = { id: number; type: string; title: string; message: string; tournamentId?: number | null; createdAt: string; isRead?: boolean | null; readAt?: string | null };
const PAGE_SIZE = 10;

function iconFor(type: string) {
  if (type === "tournament_created" || type === "winner_announced") return <Trophy className="h-5 w-5 text-primary-text" aria-hidden />;
  if (type === "room_posted") return <Zap className="h-5 w-5 text-warning" aria-hidden />;
  return <Info className="h-5 w-5 text-muted-foreground" aria-hidden />;
}

export default function Notifications() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [localRead, setLocalRead] = useState<Set<number>>(new Set());
  const query = useGetNotifications(
    { limit: 50 },
    { query: { queryKey: getGetNotificationsQueryKey({ limit: 50 }), refetchInterval: 60_000 } }
  );
  const notifications = normalizeNotifications<Notif>(query.data);
  const isRead = (n: Notif) => n.isRead === true || !!n.readAt || localRead.has(n.id);
  const unread = notifications.filter(n => !isRead(n)).length;
  const filtered = useMemo(
    () => notifications.filter(n => filter === "all" ? true : filter === "unread" ? !isRead(n) : n.type === filter),
    [notifications, filter, localRead] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const { items, totalPages, total, page: safePage } = paginate(filtered, page, PAGE_SIZE);

  const markRead = useMutation({
    mutationFn: (id: number) => markNotificationRead(id),
    onSuccess: (_d, id) => { setLocalRead(prev => new Set(prev).add(id)); qc.invalidateQueries({ queryKey: getGetNotificationsQueryKey({ limit: 50 }) }); },
    onError: (err, id) => {
      if (isFeatureUnavailable(err)) setLocalRead(prev => new Set(prev).add(id));
      else toast({ title: "Could not mark as read", description: errorMessage(err), variant: "destructive" });
    },
  });
  const markAll = useMutation({
    mutationFn: () => markAllNotificationsRead(),
    onSuccess: () => { setLocalRead(new Set(notifications.map(n => n.id))); qc.invalidateQueries({ queryKey: getGetNotificationsQueryKey({ limit: 50 }) }); },
    onError: (err) => {
      if (isFeatureUnavailable(err)) setLocalRead(new Set(notifications.map(n => n.id)));
      else toast({ title: "Could not mark all as read", description: errorMessage(err), variant: "destructive" });
    },
  });

  return (
    <div className="mx-auto max-w-3xl space-y-8 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-3 font-display text-3xl font-black font-bold">
          <Bell className="h-8 w-8 text-primary-text" aria-hidden /> Notifications
          {unread > 0 && <span className="rounded-full border border-primary/50 px-2.5 py-0.5 font-mono text-sm text-primary-text">{unread} unread</span>}
        </h1>
        {unread > 0 && (
          <Button type="button" variant="outline" className="min-h-11" disabled={markAll.isPending} onClick={() => markAll.mutate()}>
            <CheckCheck className="mr-2 h-4 w-4" aria-hidden /> Mark all read
          </Button>
        )}
      </div>

      <div className="max-w-xs space-y-2">
        <Label htmlFor="notif-filter">Show</Label>
        <Select value={filter} onValueChange={v => { setFilter(v); setPage(1); }}>
          <SelectTrigger id="notif-filter" className="min-h-11"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All notifications</SelectItem>
            <SelectItem value="unread">Unread only</SelectItem>
            <SelectItem value="tournament_created">New tournaments</SelectItem>
            <SelectItem value="room_posted">Room updates</SelectItem>
            <SelectItem value="winner_announced">Results</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {query.isLoading ? (
        <div className="space-y-4" role="status" aria-label="Loading notifications">{[1,2,3].map(i => <div key={i} className="h-24 animate-pulse rounded border border-border bg-card" />)}</div>
      ) : query.isError ? (
        <ErrorState error={query.error} title="Notifications could not be loaded" onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : filtered.length === 0 ? (
        <EmptyState title="No notifications" description={filter === "all" ? "Tournament, room and result updates will appear here." : "Nothing matches this filter."} />
      ) : (
        <>
          <ul className="space-y-4">
            {items.map(notif => {
              const read = isRead(notif);
              const body = (
                <CardContent className="flex gap-4 p-4">
                  <div className="mt-1 shrink-0 rounded-full border border-border/50 bg-background/80 p-2">{iconFor(notif.type)}</div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h2 className="font-display font-bold font-bold">
                        {notif.title}
                        {!read && <span className="ml-2 rounded border border-primary/50 px-1.5 py-0.5 font-mono text-[11px] uppercase text-primary-text">New</span>}
                      </h2>
                      <time dateTime={notif.createdAt} className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                        {format(new Date(notif.createdAt), "MMM d, h:mm a")}
                      </time>
                    </div>
                    <p className="break-words text-sm text-muted-foreground">{notif.message}</p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {notif.tournamentId && <span className="inline-flex min-h-11 items-center gap-1 font-mono text-sm text-primary-text">Open tournament <ArrowRight className="h-4 w-4" aria-hidden /></span>}
                      {!read && (
                        <button type="button" className="inline-flex min-h-11 items-center font-mono text-sm text-muted-foreground underline"
                          onClick={e => { e.preventDefault(); markRead.mutate(notif.id); }}>
                          Mark as read
                        </button>
                      )}
                    </div>
                  </div>
                </CardContent>
              );
              return (
                <li key={notif.id}>
                  <Card className={`border-border/50 bg-card/60 ${read ? "opacity-75" : "border-l-4 border-l-primary"}`}>
                    {notif.tournamentId
                      ? <Link href={`/tournaments/${notif.tournamentId}`} className="block" onClick={() => { if (!read) markRead.mutate(notif.id); }}>{body}</Link>
                      : body}
                  </Card>
                </li>
              );
            })}
          </ul>
          <PaginationControls page={safePage} totalPages={totalPages} total={total} onPage={setPage} label="Notification pages" />
        </>
      )}
    </div>
  );
}
