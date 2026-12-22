import { Link, useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { useLogout } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, User, ShieldAlert, LogOut, Swords, Menu, Wallet, HeadphonesIcon, Settings, Home, Trophy, ListOrdered, Users } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useState } from "react";
import { formatMoney } from "@/lib/product";
import { useToast } from "@/hooks/use-toast";

export default function Layout({ children }: { children: React.ReactNode }) {
  const { user, isAuthenticated, isLoading, isBanned } = useAuth();
  const [location, setLocation] = useLocation();
  const logout = useLogout();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const walletBalance = user?.walletBalance;

  const handleLogout = () => {
    logout.mutate(undefined, {
      onSuccess: () => { queryClient.clear(); setLocation("/"); },
      onError: () => {
        queryClient.clear();
        toast({ title: "Logged out locally", description: "The server could not confirm logout. If this is a shared device, close the browser tab as well.", variant: "destructive" });
        setLocation("/");
      },
    });
  };

  const linkCls = (path: string) =>
    `inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 transition-colors hover:bg-accent hover:text-foreground ${location === path || location.startsWith(path + "/") ? "bg-primary/15 text-primary-text" : "text-muted-foreground"}`;
  const current = (path: string) => (location === path || location.startsWith(path + "/") ? "page" as const : undefined);

  const NavLinks = ({ onNavigate }: { onNavigate?: () => void }) => (
    <>
      <Link href="/tournaments" onClick={onNavigate} aria-current={current("/tournaments")} className={linkCls("/tournaments")}>Tournaments</Link>
      <Link href="/leaderboard" onClick={onNavigate} aria-current={current("/leaderboard")} className={linkCls("/leaderboard")}>Leaderboard</Link>
      <Link href="/looking-for-team" onClick={onNavigate} aria-current={current("/looking-for-team")} className={linkCls("/looking-for-team")}>Find Team</Link>
      {isAuthenticated && (
        <>
          <Link href="/my-matches" onClick={onNavigate} aria-current={current("/my-matches")} className={linkCls("/my-matches")}>My Matches</Link>
          <Link href="/wallet" onClick={onNavigate} aria-current={current("/wallet")} className={linkCls("/wallet")}>Wallet</Link>
          <Link href="/notifications" onClick={onNavigate} aria-current={current("/notifications")} aria-label="Notifications" className={linkCls("/notifications")}>
            <Bell className="h-4 w-4" aria-hidden /><span className="md:sr-only">Notifications</span>
          </Link>
        </>
      )}
      <Link href="/support" onClick={onNavigate} aria-current={current("/support")} className={linkCls("/support")}>Support</Link>
    </>
  );

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-background font-sans text-foreground selection:bg-primary selection:text-primary-foreground">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:rounded focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground">
        Skip to main content
      </a>
      <header className="sticky top-0 z-50 w-full border-b border-border/80 bg-background/85 backdrop-blur-xl">
        <div className="container mx-auto flex h-16 items-center justify-between gap-2 px-3 sm:px-4">
          <Link href="/" aria-label="FREARENA home" className="flex min-h-11 shrink-0 items-center gap-2">
            <Swords className="h-6 w-6 shrink-0 text-primary-text" aria-hidden />
            <span className="whitespace-nowrap font-display text-xl font-black tracking-[0.08em] sm:text-2xl">FRE<span className="text-primary-text">ARENA</span></span>
          </Link>

          <nav aria-label="Primary" className="z-10 hidden items-center gap-3 text-sm xl:gap-5 font-semibold lg:flex">
            <NavLinks />
          </nav>

          <div className="z-10 flex shrink-0 items-center gap-1 sm:gap-2">
            {isLoading ? (
              <span role="status" aria-label="Checking session" className="h-9 w-24 animate-pulse rounded bg-muted" />
            ) : isAuthenticated ? (
              <>
                {user?.isAdmin && (
                  <Button asChild variant="outline" size="sm" className="hidden min-h-11 border-primary/50 sm:flex">
                    <Link href="/admin"><ShieldAlert className="mr-2 h-4 w-4" aria-hidden />Admin</Link>
                  </Button>
                )}
                <Button asChild variant="ghost" size="sm" className="min-h-11 px-2" aria-label="Your profile">
                  <Link href="/profile"><User className="h-4 w-4 shrink-0" aria-hidden /><span className="hidden max-w-[80px] truncate text-sm sm:inline">{user?.inGameName}</span></Link>
                </Button>
                <Link href="/wallet" aria-label={`Wallet, balance ${walletBalance == null ? "unavailable" : formatMoney(walletBalance)}`}
                  className="flex min-h-11 items-center gap-2 rounded-lg border border-success/40 bg-success/10 px-2.5 py-1.5 transition-colors hover:bg-success/20">
                  <Wallet className="h-4 w-4 shrink-0 text-success" aria-hidden />
                  <span className="flex flex-col items-start leading-none">
                    <span className="font-mono text-[10px] font-bold text-success/80">Sandbox wallet</span>
                    <span className="font-mono text-xs font-bold text-success">{walletBalance == null ? "—" : formatMoney(walletBalance)}</span>
                  </span>
                </Link>
                <Button variant="ghost" size="icon" onClick={handleLogout} disabled={logout.isPending}
                  className="hidden min-h-11 min-w-11 hover:bg-destructive/10 hover:text-destructive lg:flex" aria-label="Log out">
                  <LogOut className="h-4 w-4" aria-hidden />
                </Button>
              </>
            ) : (
              <div className="flex items-center gap-1 sm:gap-2">
                <Button asChild variant="ghost" className="hidden min-h-11 font-bold sm:flex"><Link href="/login">Login</Link></Button>
                <Button asChild className="min-h-11 font-bold font-bold"><Link href="/register">Register</Link></Button>
              </div>
            )}

            <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="ml-1 min-h-11 min-w-11 lg:hidden" aria-label="Open menu">
                  <Menu className="h-5 w-5" aria-hidden />
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="flex w-[min(85vw,320px)] flex-col border-l-primary/20 bg-background">
                <SheetHeader><SheetTitle className="font-display font-bold">Menu</SheetTitle></SheetHeader>
                {isAuthenticated && (
                  <Link href="/wallet" onClick={() => setMobileMenuOpen(false)} className="mt-4 flex items-center gap-3 rounded-xl border border-success/30 bg-success/5 p-3">
                    <Wallet className="h-5 w-5 text-success" aria-hidden />
                    <span>
                      <span className="block text-xs uppercase text-muted-foreground">Wallet balance</span>
                      <span className="block text-lg font-bold text-success">{walletBalance == null ? "Unavailable" : formatMoney(walletBalance)}</span>
                    </span>
                  </Link>
                )}
                <nav aria-label="Mobile" className="mt-4 flex flex-1 flex-col gap-1 overflow-y-auto text-sm font-semibold font-bold">
                  <NavLinks onNavigate={() => setMobileMenuOpen(false)} />
                  {!isAuthenticated && !isLoading && (
                    <>
                      <Link href="/login" onClick={() => setMobileMenuOpen(false)} className={linkCls("/login")}>Login</Link>
                      <Link href="/register" onClick={() => setMobileMenuOpen(false)} className={linkCls("/register")}>Register</Link>
                    </>
                  )}
                  {isAuthenticated && (
                    <>
                      {user?.isAdmin && <Link href="/admin" onClick={() => setMobileMenuOpen(false)} className={linkCls("/admin")}><ShieldAlert className="h-4 w-4" aria-hidden /> Admin Dashboard</Link>}
                      <Link href="/profile" onClick={() => setMobileMenuOpen(false)} className={linkCls("/profile")}><User className="h-4 w-4" aria-hidden /> Profile</Link>
                      <Link href="/account" onClick={() => setMobileMenuOpen(false)} className={linkCls("/account")}><Settings className="h-4 w-4" aria-hidden /> Account settings</Link>
                    </>
                  )}
                </nav>
                {isAuthenticated && (
                  <div className="mt-4 border-t border-primary/20 pb-4 pt-5">
                    <p className="mb-3 truncate text-xs text-muted-foreground">{user?.inGameName}</p>
                    <Button variant="destructive" className="min-h-11 w-full font-bold font-bold" disabled={logout.isPending}
                      onClick={() => { setMobileMenuOpen(false); handleLogout(); }}>
                      <LogOut className="mr-2 h-4 w-4" aria-hidden /> Logout
                    </Button>
                  </div>
                )}
              </SheetContent>
            </Sheet>
          </div>
        </div>
        {isBanned && (
          <p role="alert" className="border-t border-destructive/40 bg-destructive/10 px-4 py-2 text-center text-sm">
            Your account is suspended. <Link href="/support" className="underline">Contact support</Link> if you believe this is a mistake.
          </p>
        )}
      </header>

      <main id="main-content" className="container z-10 mx-auto w-full max-w-7xl flex-1 px-4 pb-28 pt-8 sm:px-6 lg:pb-12">
        {children}
      </main>

      <nav aria-label="Mobile primary" className="fixed inset-x-3 bottom-3 z-50 grid grid-cols-5 rounded-2xl border border-border bg-card/95 p-1.5 shadow-[0_18px_50px_rgba(0,0,0,0.45)] backdrop-blur lg:hidden">
        {[
          { href: "/", label: "Home", icon: Home },
          { href: "/tournaments", label: "Play", icon: Trophy },
          { href: "/my-matches", label: "Matches", icon: ListOrdered },
          { href: "/leaderboard", label: "Ranks", icon: Users },
          { href: isAuthenticated ? "/profile" : "/login", label: isAuthenticated ? "Profile" : "Login", icon: User },
        ].map(item => {
          const Icon = item.icon; const active = location === item.href || (item.href !== "/" && location.startsWith(item.href + "/"));
          return <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold ${active ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}><Icon className="h-5 w-5" aria-hidden />{item.label}</Link>;
        })}
      </nav>

      <footer className="z-10 border-t border-border bg-card/40 py-10">
        <div className="container mx-auto flex flex-col items-center justify-between gap-4 px-4 md:flex-row">
          <div className="flex items-center gap-2">
            <Swords className="h-5 w-5 text-primary-text" aria-hidden />
            <span className="font-display text-xl font-black tracking-[0.08em]">FRE<span className="text-primary-text">ARENA</span></span>
          </div>
          <p className="text-center text-sm text-muted-foreground">Custom-room tournaments with transparent slots, points and room release.</p>
          <nav aria-label="Footer" className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm">
            <Link href="/tournaments" className="inline-flex min-h-11 items-center text-muted-foreground hover:text-primary-text">Tournaments</Link>
            <Link href="/looking-for-team" className="inline-flex min-h-11 items-center text-muted-foreground hover:text-primary-text">Find team</Link>
            <Link href="/support" className="inline-flex min-h-11 items-center gap-1.5 text-muted-foreground hover:text-primary-text"><HeadphonesIcon className="h-4 w-4" aria-hidden /> Support</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
