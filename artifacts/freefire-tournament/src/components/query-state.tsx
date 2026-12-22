import { AlertTriangle, Inbox, Loader2, RefreshCw, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage, errorStatus } from "@/lib/product";

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex items-center justify-center gap-3 py-16 text-muted-foreground">
      <Loader2 className="h-6 w-6 animate-spin" aria-hidden />
      <span className="font-mono text-sm">{label}</span>
    </div>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <Card className="border-dashed border-border bg-card/40">
      <CardContent className="flex flex-col items-center gap-3 py-12 text-center px-4">
        <Inbox className="h-10 w-10 text-muted-foreground" aria-hidden />
        <h2 className="font-display text-xl font-bold uppercase tracking-wide">{title}</h2>
        {description && <p className="max-w-md text-sm text-muted-foreground">{description}</p>}
        {action}
      </CardContent>
    </Card>
  );
}

export function ErrorState({ error, title, onRetry, retrying }: { error?: unknown; title?: string; onRetry?: () => void; retrying?: boolean }) {
  const status = errorStatus(error);
  const heading = title ?? (status === 404 ? "Not found" : status === 401 || status === 403 ? "Access restricted" : "Could not load this");
  const body = status === 404
    ? "The item you requested does not exist or is no longer available."
    : status === 401 ? "Your session has expired. Please log in again."
    : status === 403 ? "You do not have permission to view this."
    : errorMessage(error, "The server could not be reached. Check your connection and try again.");
  return (
    <Card className="border-destructive/40 bg-destructive/5" role="alert">
      <CardContent className="flex flex-col items-center gap-3 py-12 text-center px-4">
        <AlertTriangle className="h-10 w-10 text-destructive" aria-hidden />
        <h2 className="font-display text-xl font-bold uppercase tracking-wide">{heading}</h2>
        <p className="max-w-md text-sm text-muted-foreground">{body}</p>
        {onRetry && status !== 404 && (
          <Button type="button" variant="outline" onClick={onRetry} disabled={retrying} className="min-h-11">
            <RefreshCw className={`mr-2 h-4 w-4 ${retrying ? "animate-spin" : ""}`} aria-hidden />
            {retrying ? "Retrying…" : "Try again"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

export function SuccessNote({ children }: { children: React.ReactNode }) {
  return (
    <div role="status" className="flex items-start gap-2 rounded-md border border-success/40 bg-success/10 px-4 py-3 text-sm">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
      <span>{children}</span>
    </div>
  );
}

export function DisabledReason({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <div role="note" className="flex items-start gap-2 rounded-md border border-yellow-500/40 bg-yellow-500/10 px-4 py-3 text-sm text-yellow-200">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </div>
  );
}

/** Renders loading / error / empty distinctly — errors never masquerade as empty. */
export function QueryGate<T>({ isLoading, isError, error, data, isEmpty, empty, onRetry, retrying, loadingLabel, children }: {
  isLoading: boolean; isError: boolean; error?: unknown; data: T | undefined;
  isEmpty?: (data: T) => boolean; empty?: React.ReactNode;
  onRetry?: () => void; retrying?: boolean; loadingLabel?: string;
  children: (data: T) => React.ReactNode;
}) {
  if (isLoading && data === undefined) return <LoadingState label={loadingLabel} />;
  if (isError && data === undefined) return <ErrorState error={error} onRetry={onRetry} retrying={retrying} />;
  if (data === undefined) return <LoadingState label={loadingLabel} />;
  if (isEmpty?.(data)) return <>{empty ?? <EmptyState title="Nothing here yet" />}</>;
  return <>{children(data)}</>;
}

export function PaginationControls({ page, totalPages, total, onPage, label = "Pagination" }: {
  page: number; totalPages: number; total?: number; onPage: (p: number) => void; label?: string;
}) {
  if (totalPages <= 1) return total != null ? <p className="text-center text-xs font-mono text-muted-foreground">{total} result{total === 1 ? "" : "s"}</p> : null;
  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-center gap-2 pt-2">
      <Button type="button" variant="outline" className="min-h-11" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
      <span aria-live="polite" className="px-2 font-mono text-sm">Page {page} of {totalPages}{total != null ? ` · ${total} results` : ""}</span>
      <Button type="button" variant="outline" className="min-h-11" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Next</Button>
    </nav>
  );
}

export interface ConfirmRequest {
  title: string; description: string; confirmLabel: string; destructive?: boolean;
  onConfirm: () => void | Promise<void>;
}
export function ConfirmDialog({ request, pending, onClose }: { request: ConfirmRequest | null; pending?: boolean; onClose: () => void }) {
  return (
    <Dialog open={!!request} onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{request?.title}</DialogTitle>
          <DialogDescription>{request?.description}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="min-h-11" disabled={pending} onClick={onClose}>Cancel</Button>
          <Button type="button" variant={request?.destructive ? "destructive" : "default"} className="min-h-11" disabled={pending}
            onClick={async () => { await request?.onConfirm(); }}>
            {pending ? "Working…" : request?.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
