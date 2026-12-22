import { Suspense, lazy } from "react";
import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/hooks/use-auth";
import Layout from "@/components/layout";
import { ErrorBoundary } from "@/components/error-boundary";
import { GuestOnly, RequireAdmin, RequireAuth } from "@/components/route-guards";
import { LoadingState } from "@/components/query-state";
import { errorStatus } from "@/lib/product";

const Home = lazy(() => import("@/pages/home"));
const Login = lazy(() => import("@/pages/login"));
const Register = lazy(() => import("@/pages/register"));
const ForgotPassword = lazy(() => import("@/pages/forgot-password"));
const ResetPassword = lazy(() => import("@/pages/reset-password"));
const Tournaments = lazy(() => import("@/pages/tournaments"));
const TournamentDetail = lazy(() => import("@/pages/tournament-detail"));
const Leaderboard = lazy(() => import("@/pages/leaderboard"));
const Profile = lazy(() => import("@/pages/profile"));
const AccountSettings = lazy(() => import("@/pages/account-settings"));
const Admin = lazy(() => import("@/pages/admin"));
const Notifications = lazy(() => import("@/pages/notifications"));
const Wallet = lazy(() => import("@/pages/wallet"));
const MyMatches = lazy(() => import("@/pages/my-matches"));
const LookingForTeam = lazy(() => import("@/pages/looking-for-team"));
const Support = lazy(() => import("@/pages/support"));
const VerifyOtp = lazy(() => import("@/pages/verify-otp"));
const NotFound = lazy(() => import("@/pages/not-found"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        const status = errorStatus(error);
        if (status != null && status >= 400 && status < 500) return false;
        return failureCount < 2;
      },
    },
    mutations: { retry: false },
  },
});

function Router() {
  return (
    <Layout>
      <ErrorBoundary>
        <Suspense fallback={<LoadingState label="Loading page…" />}>
          <Switch>
            <Route path="/" component={Home} />
            <Route path="/login">{() => <GuestOnly><Login /></GuestOnly>}</Route>
            <Route path="/register">{() => <GuestOnly><Register /></GuestOnly>}</Route>
            <Route path="/forgot-password">{() => <GuestOnly><ForgotPassword /></GuestOnly>}</Route>
            <Route path="/reset-password" component={ResetPassword} />
            <Route path="/tournaments" component={Tournaments} />
            <Route path="/tournaments/:id" component={TournamentDetail} />
            <Route path="/leaderboard" component={Leaderboard} />
            <Route path="/looking-for-team" component={LookingForTeam} />
            <Route path="/profile">{() => <RequireAuth><Profile /></RequireAuth>}</Route>
            <Route path="/profile/:userId" component={Profile} />
            <Route path="/account">{() => <RequireAuth><AccountSettings /></RequireAuth>}</Route>
            <Route path="/admin">{() => <RequireAdmin><Admin /></RequireAdmin>}</Route>
            <Route path="/notifications">{() => <RequireAuth><Notifications /></RequireAuth>}</Route>
            <Route path="/wallet">{() => <RequireAuth><Wallet /></RequireAuth>}</Route>
            <Route path="/my-matches">{() => <RequireAuth><MyMatches /></RequireAuth>}</Route>
            <Route path="/support" component={Support} />
            <Route path="/verify-otp" component={VerifyOtp} />
            <Route component={NotFound} />
          </Switch>
        </Suspense>
      </ErrorBoundary>
    </Layout>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
            <Router />
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
export default App;
