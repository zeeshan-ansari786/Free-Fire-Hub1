import { useEffect, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { ErrorState, LoadingState, DisabledReason } from "@/components/query-state";
import { Button } from "@/components/ui/button";
import { safeReturnUrl } from "@/lib/product";

function currentPath(): string {
  return window.location.pathname + window.location.search;
}

/** Authenticated-only route. Redirects in an effect (never during render). */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, isLoading, sessionError, isBanned, isUnverified, refetch } = useAuth();
  const [, setLocation] = useLocation();
  const guest = !isLoading && !user && !sessionError && !isBanned;
  useEffect(() => {
    if (guest) setLocation(`/login?returnTo=${encodeURIComponent(currentPath())}`);
  }, [guest, setLocation]);

  if (isLoading) return <LoadingState label="Checking your session…" />;
  if (isBanned) return (
    <div className="mx-auto max-w-lg space-y-4 py-10">
      <DisabledReason>Your account is suspended, so this page is unavailable. If you believe this is a mistake, contact support with your username and Free Fire UID.</DisabledReason>
      <Button asChild variant="outline" className="min-h-11"><Link href="/support">Contact support</Link></Button>
    </div>
  );
  if (sessionError) return <ErrorState error={sessionError} title="Session could not be verified" onRetry={refetch} />;
  if (!user) return <LoadingState label="Redirecting to login…" />;
  if (isUnverified) return (
    <div className="mx-auto max-w-lg space-y-4 py-10">
      <DisabledReason>Your email is not verified yet. Verify it to use wallet, registration and account features.</DisabledReason>
      <Button asChild className="min-h-11"><Link href="/verify-otp">Verify email</Link></Button>
    </div>
  );
  return <>{children}</>;
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { user, isLoading, sessionError, refetch } = useAuth();
  const [, setLocation] = useLocation();
  const guest = !isLoading && !user && !sessionError;
  useEffect(() => {
    if (guest) setLocation(`/login?returnTo=${encodeURIComponent("/admin")}`);
  }, [guest, setLocation]);

  if (isLoading) return <LoadingState label="Checking admin access…" />;
  if (sessionError) return <ErrorState error={sessionError} title="Session could not be verified" onRetry={refetch} />;
  if (!user) return <LoadingState label="Redirecting to login…" />;
  if (!user.isAdmin) return (
    <div className="mx-auto max-w-lg py-10">
      <ErrorState title="Admin access required" error={{ status: 403 }} />
      <div className="mt-4 text-center"><Button asChild variant="outline" className="min-h-11"><Link href="/tournaments">Browse tournaments</Link></Button></div>
    </div>
  );
  return <>{children}</>;
}

/** Guest-only route (login/register). Honours a safe ?returnTo=. */
export function GuestOnly({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const [, setLocation] = useLocation();
  useEffect(() => {
    if (!isLoading && user) {
      const params = new URLSearchParams(window.location.search);
      setLocation(safeReturnUrl(params.get("returnTo")));
    }
  }, [isLoading, user, setLocation]);
  if (isLoading) return <LoadingState label="Checking your session…" />;
  if (user) return <LoadingState label="Redirecting…" />;
  return <>{children}</>;
}
