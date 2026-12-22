import { useMemo, useState, useRef } from "react";
import { 
  useGetAdminStats, getGetAdminStatsQueryKey, getGetTournamentLeaderboardQueryKey,
  useGetPendingRegistrations, getGetPendingRegistrationsQueryKey,
  useVerifyRegistration,
  useUpdateTournament,
  usePostRoomDetails,
  useGetTournaments, getGetTournamentsQueryKey,
  customFetch,
} from "@workspace/api-client-react";
import { useAuth } from "@/hooks/use-auth";
import { format } from "date-fns";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { ShieldAlert, Users, Trophy, IndianRupee, CheckCircle, XCircle, Pencil, Key, Plus, Swords, Ban, ArrowUpCircle, ArrowDownCircle, UserX, Eye, Settings, QrCode, Smartphone, Upload, Loader2, Trash2, AlertTriangle, Copy, Instagram, MessageCircle } from "lucide-react";
import { useQueryClient, useQuery, useMutation } from "@tanstack/react-query";
import { getDefaultBanner } from "@/lib/tournament-defaults";
import { ConfirmDialog, ErrorState, type ConfirmRequest } from "@/components/query-state";
import { errorMessage, formatMoney, isValidUpiId, newIdempotencyKey, validateResults } from "@/lib/product";

type Tournament = {
  id: number; title: string; description?: string | null; startDateTime: string;
  mapName: string; gameMode: string; maxSlots: number; filledSlots: number;
  status: string; prizePool: number; entryFee: number; perKillPrize: number; bannerUrl?: string | null;
  roomId?: string | null; roomPassword?: string | null;
};

type UserEntry = {
  id: number; username: string; email: string; inGameName: string; freeFireUid: string;
  whatsappNumber: string; isAdmin: boolean; isBanned: boolean; walletBalance: number;
  matchesPlayed: number; totalEarnings: number; createdAt: string;
};

type PlayerReg = {
  id: number; userId: number; tournamentId: number; paymentStatus: string;
  transactionId: string | null; adminNote: string | null; registeredAt: string;
  teamMembers: Array<{ uid: string; name: string }> | null;
  user: UserEntry | null;
};

type PendingTxn = { id: number; userId: number; amount: number; description: string; createdAt: string; user: UserEntry | null };
type FinancialData = {
  totalDeposits: number; depositCount: number; totalWithdrawals: number; withdrawalCount: number;
  pendingWithdrawals: PendingTxn[]; pendingDeposits: PendingTxn[];
};
type AdminPaymentConfig = { upiId: string; upiName: string; qrCodeUrl: string | null; whatsappConfigured: boolean; whatsappApiKey: string | null; supportInstagram: string; supportWhatsapp: string };

function useAdminConfig(enabled = true) {
  return useQuery({ queryKey: ["admin-config"], queryFn: () => customFetch<AdminPaymentConfig>("/api/admin/config", { method: "GET" }), enabled });
}
function useUpdateAdminConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { upiId?: string; upiName?: string; whatsappApiKey?: string; supportInstagram?: string; supportWhatsapp?: string }) =>
      customFetch<{ message: string }>("/api/admin/config", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["admin-config"] }); qc.invalidateQueries({ queryKey: ["payment-config"] }); qc.invalidateQueries({ queryKey: ["support-config"] }); },
  });
}
function useUploadQrCode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData(); fd.append("qrCode", file);
      return customFetch<{ qrCodeUrl: string; message: string }>("/api/admin/config/qr-code", { method: "POST", body: fd });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["admin-config"] }); qc.invalidateQueries({ queryKey: ["payment-config"] }); },
  });
}
function useUploadBannerImage() {
  return useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData(); fd.append("image", file);
      return customFetch<{ url: string; message: string }>("/api/admin/upload/image", { method: "POST", body: fd });
    },
  });
}
function useAdminUsers(enabled = true) {
  return useQuery({ queryKey: ["admin-users"], queryFn: () => customFetch<UserEntry[]>("/api/admin/users", { method: "GET" }), enabled });
}
function useAdminFinancial(enabled = true) {
  return useQuery({ queryKey: ["admin-financial"], queryFn: () => customFetch<FinancialData>("/api/admin/financial", { method: "GET" }), enabled });
}
function useTournamentPlayers(tournamentId: number | null) {
  return useQuery({
    queryKey: ["tournament-players", tournamentId],
    queryFn: () => customFetch<PlayerReg[]>(`/api/tournaments/${tournamentId}/players`, { method: "GET" }),
    enabled: !!tournamentId,
  });
}
function useBanUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => customFetch<{ isBanned: boolean; message: string }>(`/api/admin/users/${id}/ban`, { method: "POST", headers: { "Idempotency-Key": newIdempotencyKey("ban") } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-users"] }),
  });
}
function useApproveWithdrawal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: number; action: "approve" | "reject" }) =>
      customFetch<{ message: string }>(`/api/admin/financial/${id}/approve`, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": newIdempotencyKey("financial") }, body: JSON.stringify({ action }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["admin-financial"] }); qc.invalidateQueries({ queryKey: ["admin-users"] }); qc.invalidateQueries({ queryKey: ["wallet"] }); },
  });
}
function useKickPlayer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tournamentId, regId, reason }: { tournamentId: number; regId: number; reason: string }) =>
      customFetch<{ message: string }>(`/api/tournaments/${tournamentId}/players/${regId}/kick`, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": newIdempotencyKey("kick") }, body: JSON.stringify({ reason }) }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["tournament-players", vars.tournamentId] });
      qc.invalidateQueries({ queryKey: getGetTournamentsQueryKey({ limit: 50 }) });
    },
  });
}
function useTournamentRegistrations(tournamentId: number | null) {
  return useQuery({
    queryKey: ["tournament-registrations", tournamentId],
    queryFn: () => customFetch<PlayerReg[]>(`/api/tournaments/${tournamentId}/registrations`, { method: "GET" }),
    enabled: !!tournamentId,
  });
}
function usePostLeaderboard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tournamentId, entries }: { tournamentId: number; entries: Array<{ userId: number; kills: number; placement: number; prize?: number }> }) =>
      customFetch<any[]>(`/api/tournaments/${tournamentId}/leaderboard`, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": newIdempotencyKey("results") }, body: JSON.stringify({ entries }) }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["tournament-leaderboard", vars.tournamentId] });
      qc.invalidateQueries({ queryKey: getGetTournamentLeaderboardQueryKey(vars.tournamentId) });
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      qc.invalidateQueries({ queryKey: ["admin-leaderboard"] });
      qc.invalidateQueries({ queryKey: ["leaderboard-stats"] });
    },
  });
}
function useAdjustWallet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, amount, type, reason }: { userId: number; amount: number; type: "credit" | "debit"; reason: string }) =>
      customFetch<{ message: string; newBalance: number }>(`/api/admin/users/${userId}/wallet`, {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": newIdempotencyKey("wallet-adjust") },
        body: JSON.stringify({ amount, type, reason }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-users"] }),
  });
}
function useCreateTournamentDirect() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      customFetch<Tournament>("/api/tournaments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: getGetTournamentsQueryKey({ limit: 50 }) });
      qc.invalidateQueries({ queryKey: getGetAdminStatsQueryKey() });
    },
  });
}

type LeaderboardEntry = {
  rank: number | null;
  user: { id: number; inGameName: string; freeFireUid: string; username: string; email: string; isBanned: boolean; walletBalance: number; matchesPlayed: number; totalEarnings: number; globalRank: number | null };
  totalPoints: number; totalKills: number; matchesPlayed: number; totalEarnings: number;
};

function useDeleteUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => customFetch(`/api/admin/users/${id}`, { method: "DELETE" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["admin-users"] }); qc.invalidateQueries({ queryKey: ["admin-stats"] }); qc.invalidateQueries({ queryKey: ["admin-leaderboard"] }); },
  });
}

function useAdminLeaderboard(enabled = true) {
  return useQuery<LeaderboardEntry[]>({
    queryKey: ["admin-leaderboard"],
    queryFn: () => customFetch<LeaderboardEntry[]>("/api/admin/leaderboard", { method: "GET" }),
    enabled,
  });
}

function useUpdateLeaderboardPlayer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, data }: { userId: number; data: { matchesPlayed?: number; totalEarnings?: number; globalRank?: number; reason: string } }) =>
      customFetch(`/api/admin/leaderboard/${userId}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["admin-leaderboard"] }); qc.invalidateQueries({ queryKey: ["admin-users"] }); },
  });
}

function useRemoveFromLeaderboard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: number) => customFetch(`/api/admin/leaderboard/${userId}`, { method: "DELETE" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["admin-leaderboard"] }); qc.invalidateQueries({ queryKey: ["admin-users"] }); },
  });
}

const statusColor: Record<string, string> = { upcoming: "text-primary-text border-primary/30", ongoing: "text-success border-success/30", completed: "text-muted-foreground border-border" };
const payStatusColor: Record<string, string> = { verified: "text-success", free: "text-success", pending: "text-warning", rejected: "text-destructive" };

function getRankPoints(placement: number): number {
  if (placement === 1) return 12;
  if (placement === 2) return 8;
  if (placement === 3) return 6;
  if (placement <= 6) return 4;
  if (placement <= 10) return 2;
  if (placement <= 15) return 1;
  return 0;
}

function getAutoPrize(placement: number, prizePool: number): number {
  if (placement === 1) return Math.floor(prizePool * 0.50);
  if (placement === 2) return Math.floor(prizePool * 0.30);
  if (placement === 3) return Math.floor(prizePool * 0.15);
  return 0;
}

export default function Admin() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [editTournament, setEditTournament] = useState<Tournament | null>(null);
  const [roomTournament, setRoomTournament] = useState<Tournament | null>(null);
  const [playersTournament, setPlayersTournament] = useState<Tournament | null>(null);
  const [kickDialog, setKickDialog] = useState<{ reg: PlayerReg; tournamentId: number } | null>(null);
  const [kickReason, setKickReason] = useState("");
  const [editForm, setEditForm] = useState({ title: "", description: "", startDateTime: "", mapName: "", gameMode: "", maxSlots: "", status: "", bannerUrl: "" });
  const [roomForm, setRoomForm] = useState({ roomId: "", roomPassword: "", perKillPrize: "0" });
  const [createForm, setCreateForm] = useState({ title: "", description: "", startDateTime: "", mapName: "Bermuda", gameMode: "squad", maxSlots: "100", prizePool: "0", entryFee: "0", perKillPrize: "0", bannerUrl: "" });
  const [deleteTournament, setDeleteTournament] = useState<Tournament | null>(null);
  const [activeTab, setActiveTab] = useState("tournaments");
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [pendingRows, setPendingRows] = useState<Set<string>>(new Set());
  const [adminSearch, setAdminSearch] = useState("");
  const withRowPending = async (key: string, fn: () => Promise<void>) => {
    setPendingRows(prev => new Set(prev).add(key));
    try { await fn(); } finally {
      setPendingRows(prev => { const next = new Set(prev); next.delete(key); return next; });
    }
  };
  const [lbEditRow, setLbEditRow] = useState<{ userId: number; matchesPlayed: string; totalEarnings: string; globalRank: string; reason: string } | null>(null);
  const [lbRemoveUserId, setLbRemoveUserId] = useState<number | null>(null);
  const [deleteUserTarget, setDeleteUserTarget] = useState<UserEntry | null>(null);
  const [resultsTournamentId, setResultsTournamentId] = useState<number | null>(null);
  const [resultRows, setResultRows] = useState<Array<{ userId: number; inGameName: string; kills: number; placement: number; prize: number }>>([]);
  const [playerDetailUser, setPlayerDetailUser] = useState<UserEntry | null>(null);
  const [walletAdjust, setWalletAdjust] = useState({ amount: "", reason: "", type: "credit" as "credit" | "debit" });
  const [upiForm, setUpiForm] = useState({ upiId: "", upiName: "" });
  const [whatsappApiKey, setWhatsappApiKey] = useState("");
  const [supportForm, setSupportForm] = useState({ instagram: "", whatsapp: "" });
  const [qrPreview, setQrPreview] = useState<string | null>(null);
  const [qrFile, setQrFile] = useState<File | null>(null);
  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [bannerPreview, setBannerPreview] = useState<string | null>(null);
  const qrInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  const { data: stats, isError: statsError, error: statsErr, refetch: refetchStats } = useGetAdminStats({ query: { enabled: !!user?.isAdmin, queryKey: getGetAdminStatsQueryKey() } });
  const { data: pendingRegs, isLoading: pendingLoading, isError: pendingError, error: pendingErr, refetch: refetchPending } = useGetPendingRegistrations({ query: { enabled: !!user?.isAdmin, queryKey: getGetPendingRegistrationsQueryKey() } });
  const { data: tournamentsData, isLoading: tournamentsLoading, isError: tournamentsError, error: tournamentsErr, refetch: refetchTournaments } = useGetTournaments({ limit: 50 }, { query: { enabled: !!user?.isAdmin, queryKey: getGetTournamentsQueryKey({ limit: 50 }) } });
  const { data: adminUsers, isLoading: usersLoading, isError: usersError, error: usersErr, refetch: refetchUsers } = useAdminUsers(activeTab === "users" && !!user?.isAdmin);
  const { data: financial, isLoading: financialLoading, isError: financialError, error: financialErr, refetch: refetchFinancial } = useAdminFinancial(activeTab === "financial" && !!user?.isAdmin);
  const { data: tournamentPlayers, isLoading: playersLoading, isError: playersError, error: playersErr, refetch: refetchPlayers } = useTournamentPlayers(playersTournament?.id ?? null);
  const { data: adminConfig, isLoading: configLoading, isError: configError, error: configErr, refetch: refetchConfig } = useAdminConfig(activeTab === "settings" && !!user?.isAdmin);

  const { mutateAsync: verifyRegAsync } = useVerifyRegistration({ request: { headers: { "Idempotency-Key": newIdempotencyKey("verify") } } });
  const { mutate: updateTournament, isPending: isUpdating } = useUpdateTournament();
  const { mutate: postRoom, isPending: isPostingRoom } = usePostRoomDetails();
  const { mutate: createTournament, isPending: isCreating } = useCreateTournamentDirect();
  const { mutateAsync: banUserAsync } = useBanUser();
  const { mutateAsync: approveWithdrawalAsync } = useApproveWithdrawal();
  const { mutate: kickPlayer, isPending: isKicking } = useKickPlayer();
  const { mutateAsync: adjustWalletAsync, isPending: isAdjustingWallet } = useAdjustWallet();
  const { mutate: updateConfig, isPending: isUpdatingConfig } = useUpdateAdminConfig();
  const { mutate: uploadQr, isPending: isUploadingQr } = useUploadQrCode();
  const { mutate: uploadBanner, isPending: isUploadingBanner } = useUploadBannerImage();
  const { data: resultsRegistrations, isLoading: resultsRegsLoading, isError: resultsRegsError, error: resultsRegsErr, refetch: refetchResultsRegs } = useTournamentRegistrations(resultsTournamentId);
  const { mutateAsync: postLeaderboardAsync, isPending: isPostingLeaderboard } = usePostLeaderboard();
  const { data: adminLeaderboard, isLoading: lbLoading, isError: lbError, error: lbErr, refetch: refetchLb } = useAdminLeaderboard(activeTab === "leaderboard" && !!user?.isAdmin);
  const { mutate: updateLbPlayer, isPending: isUpdatingLb } = useUpdateLeaderboardPlayer();
  const { mutate: removeFromLb, isPending: isRemovingLb } = useRemoveFromLeaderboard();
  const { mutate: deleteUser, isPending: isDeletingUser } = useDeleteUser();
  const deleteTournamentRef = { current: deleteTournament };
  const { mutate: deleteTournamentMutate, isPending: isDeleting } = useMutation({
    mutationFn: (id: number) => customFetch(`/api/tournaments/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast({ title: "Tournament deleted", description: `"${deleteTournamentRef.current?.title}" has been removed.` });
      setDeleteTournament(null);
      queryClient.invalidateQueries({ queryKey: getGetTournamentsQueryKey({ limit: 50 }) });
      queryClient.invalidateQueries({ queryKey: getGetTournamentsQueryKey({}) });
    },
    onError: (err: any) => toast({ title: "Delete failed", description: err?.data?.error || "Could not delete tournament", variant: "destructive" }),
  });

  const handleVerify = (reg: any, status: "verified" | "rejected") => {
    const key = `verify-${reg.id}`;
    setConfirm({
      title: status === "verified" ? "Verify this registration?" : "Reject this registration?",
      description: `${reg.user?.inGameName ?? "Player"} (UID ${reg.user?.freeFireUid ?? "—"}) for tournament #${reg.tournamentId}. ${status === "verified" ? "They will gain room access when the window opens." : "They will not gain room access. Check refund handling before rejecting a paid registration."}`,
      confirmLabel: status === "verified" ? "Verify registration" : "Reject registration",
      destructive: status === "rejected",
      onConfirm: () => withRowPending(key, async () => {
        try {
          await verifyRegAsync({ id: reg.id, data: { status } });
          toast({ title: `Registration ${status}` });
          queryClient.invalidateQueries({ queryKey: getGetPendingRegistrationsQueryKey() });
          queryClient.invalidateQueries({ queryKey: getGetAdminStatsQueryKey() });
          setConfirm(null);
        } catch (err) {
          toast({ title: "Verification failed", description: errorMessage(err), variant: "destructive" });
        }
      }),
    });
  };

  const openEdit = (t: Tournament) => {
    setEditTournament(t);
    setEditForm({ title: t.title, description: t.description ?? "", startDateTime: format(new Date(t.startDateTime), "yyyy-MM-dd'T'HH:mm"), mapName: t.mapName, gameMode: t.gameMode, maxSlots: String(t.maxSlots), status: t.status, bannerUrl: t.bannerUrl ?? "" });
  };

  const handleEditSave = () => {
    if (!editTournament) return;
    updateTournament({ id: editTournament.id, data: { title: editForm.title, description: editForm.description || undefined, startDateTime: new Date(editForm.startDateTime).toISOString(), mapName: editForm.mapName, gameMode: editForm.gameMode as any, maxSlots: parseInt(editForm.maxSlots), status: editForm.status as any, bannerUrl: editForm.bannerUrl || undefined } }, {
      onSuccess: () => { toast({ title: "Tournament updated!" }); setEditTournament(null); queryClient.invalidateQueries({ queryKey: getGetTournamentsQueryKey({ limit: 50 }) }); },
      onError: (err) => toast({ title: "Update failed", description: errorMessage(err), variant: "destructive" })
    });
  };

  const handleRoomSave = () => {
    if (!roomTournament) return;
    postRoom({ id: roomTournament.id, data: { roomId: roomForm.roomId, roomPassword: roomForm.roomPassword, perKillPrize: parseFloat(roomForm.perKillPrize) || 0 } }, {
      onSuccess: () => { toast({ title: "Room details saved!" }); setRoomTournament(null); queryClient.invalidateQueries({ queryKey: getGetTournamentsQueryKey({ limit: 50 }) }); },
      onError: (err) => toast({ title: "Failed", description: errorMessage(err), variant: "destructive" })
    });
  };

  const handleCreate = () => {
    if (!createForm.title.trim()) { toast({ title: "Tournament title is required", variant: "destructive" }); return; }
    if (!createForm.startDateTime) { toast({ title: "Start date & time is required", variant: "destructive" }); return; }
    if (new Date(createForm.startDateTime).getTime() <= Date.now()) { toast({ title: "Start time must be in the future", variant: "destructive" }); return; }
    const slots = Number(createForm.maxSlots);
    if (!Number.isInteger(slots) || slots < 1 || slots > 1000) { toast({ title: "Max slots must be a whole number between 1 and 1000", variant: "destructive" }); return; }
    for (const [label, value] of [["Entry fee", createForm.entryFee], ["Prize pool", createForm.prizePool], ["Per-kill prize", createForm.perKillPrize]] as const) {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0) { toast({ title: `${label} cannot be negative`, variant: "destructive" }); return; }
    }
    if (bannerFile && !createForm.bannerUrl) { toast({ title: "Banner selected but not uploaded", description: "Click Upload Image first, or remove the banner, so it is not silently dropped.", variant: "destructive" }); return; }
    createTournament({
      title: createForm.title.trim(),
      description: createForm.description.trim() || undefined,
      startDateTime: new Date(createForm.startDateTime).toISOString(),
      mapName: createForm.mapName,
      gameMode: createForm.gameMode,
      maxSlots: parseInt(createForm.maxSlots) || 100,
      prizePool: parseFloat(createForm.prizePool) || 0,
      entryFee: parseFloat(createForm.entryFee) || 0,
      perKillPrize: parseFloat(createForm.perKillPrize) || 0,
      bannerUrl: createForm.bannerUrl.trim() || undefined,
    }, {
      onSuccess: () => {
        toast({ title: "Tournament created!", description: `"${createForm.title}" is now live.` });
        setCreateForm({ title: "", description: "", startDateTime: "", mapName: "Bermuda", gameMode: "squad", maxSlots: "100", prizePool: "0", entryFee: "0", perKillPrize: "0", bannerUrl: "" });
      },
      onError: (err: any) => toast({ title: "Failed to create", description: err?.data?.error || err?.message || "Something went wrong", variant: "destructive" }),
    });
  };

  const handleCopyTournament = (t: Tournament) => {
    setCreateForm({
      title: `${t.title} (Copy)`,
      description: t.description ?? "",
      startDateTime: "",
      mapName: t.mapName,
      gameMode: t.gameMode,
      maxSlots: String(t.maxSlots),
      prizePool: String(t.prizePool),
      entryFee: String(t.entryFee),
      perKillPrize: String(t.perKillPrize ?? 0),
      bannerUrl: t.bannerUrl ?? "",
    });
    setActiveTab("create");
    toast({ title: "Details copied!", description: "Review and set a new start time, then click Create." });
  };

  const handleBan = (target: UserEntry) => {
    const key = `ban-${target.id}`;
    setConfirm({
      title: target.isBanned ? `Unban ${target.inGameName}?` : `Ban ${target.inGameName}?`,
      description: target.isBanned
        ? "They will be able to log in and register again."
        : "They will be blocked from logging in and registering. Wallet balance and history are kept. Confirm this is the right player (UID " + target.freeFireUid + ").",
      confirmLabel: target.isBanned ? "Unban player" : "Ban player",
      destructive: !target.isBanned,
      onConfirm: () => withRowPending(key, async () => {
        try {
          const data = await banUserAsync(target.id);
          toast({ title: data.message });
          setConfirm(null);
        } catch (err) {
          toast({ title: "Failed to update user", description: errorMessage(err), variant: "destructive" });
        }
      }),
    });
  };

  const handleAdjustWallet = (typeOverride?: "credit" | "debit") => {
    if (!playerDetailUser) return;
    const amt = parseFloat(walletAdjust.amount);
    if (!amt || amt <= 0) { toast({ title: "Enter a valid amount", variant: "destructive" }); return; }
    if (walletAdjust.reason.trim().length < 4) { toast({ title: "A reason is required for wallet adjustments (audit trail)", variant: "destructive" }); return; }
    const adjustType = typeOverride ?? walletAdjust.type;
    if (adjustType === "debit" && amt > playerDetailUser.walletBalance) { toast({ title: "Debit exceeds the player's wallet balance", variant: "destructive" }); return; }
    const target = playerDetailUser;
    setConfirm({
      title: adjustType === "credit" ? "Credit this wallet?" : "Debit this wallet?",
      description: `${adjustType === "credit" ? "Add" : "Remove"} ${formatMoney(amt)} ${adjustType === "credit" ? "to" : "from"} ${target.inGameName} (current balance ${formatMoney(target.walletBalance)}). Reason: ${walletAdjust.reason.trim()}`,
      confirmLabel: adjustType === "credit" ? "Credit wallet" : "Debit wallet",
      destructive: adjustType === "debit",
      onConfirm: async () => {
        try {
          const data = await adjustWalletAsync({ userId: target.id, amount: amt, type: adjustType, reason: walletAdjust.reason.trim() });
          toast({ title: adjustType === "credit" ? "Amount added" : "Amount deducted", description: data.message });
          setWalletAdjust({ amount: "", reason: "", type: "credit" });
          setPlayerDetailUser(prev => prev ? { ...prev, walletBalance: data.newBalance } : null);
          setConfirm(null);
        } catch (err) {
          toast({ title: "Wallet adjustment failed", description: errorMessage(err), variant: "destructive" });
        }
      },
    });
  };

  const handleWithdrawal = (txn: PendingTxn, action: "approve" | "reject", kind: "deposit" | "withdrawal") => {
    const key = `financial-${txn.id}`;
    setConfirm({
      title: `${action === "approve" ? "Approve" : "Reject"} this ${kind}?`,
      description: `${formatMoney(txn.amount)} for ${txn.user?.inGameName ?? `user #${txn.userId}`}. Details: ${txn.description}. ${kind === "deposit" && action === "approve" ? "The wallet will be credited." : kind === "withdrawal" && action === "approve" ? "Confirm the payout was actually sent to the UPI ID in the details." : kind === "withdrawal" && action === "reject" ? "The held amount should return to the player's wallet." : "No credit will be given."}`,
      confirmLabel: action === "approve" ? `Approve ${kind}` : `Reject ${kind}`,
      destructive: action === "reject",
      onConfirm: () => withRowPending(key, async () => {
        try {
          const data = await approveWithdrawalAsync({ id: txn.id, action });
          toast({ title: data.message });
          setConfirm(null);
        } catch (err) {
          toast({ title: "Financial action failed", description: errorMessage(err), variant: "destructive" });
        }
      }),
    });
  };

  const handleSelectResultsTournament = (id: number) => {
    setResultsTournamentId(id);
    setResultRows([]);
  };

  const handleInitResultRows = () => {
    if (!resultsRegistrations) return;
    const selectedTournament = tournamentsData?.tournaments?.find(t => t.id === resultsTournamentId);
    const prizePool = selectedTournament?.prizePool ?? 0;
    const verified = resultsRegistrations.filter(r => r.paymentStatus === "verified" || r.paymentStatus === "free");
    setResultRows(verified.map(r => {
      // Use the playing IGN given at registration time (self entry in teamMembers)
      const selfEntry = (r.teamMembers as any[])?.find((m: any) => m.self);
      const displayName = selfEntry?.name || r.user?.inGameName || `Player #${r.userId}`;
      return { userId: r.userId, inGameName: displayName, kills: 0, placement: 99, prize: 0 };
    }));
    void prizePool; // will be used in placement change handler
  };

  const resultsTournament = tournamentsData?.tournaments?.find(t => t.id === resultsTournamentId);
  const reconciliation = validateResults(resultRows, resultsTournament?.prizePool ?? 0);
  const handleSubmitLeaderboard = () => {
    if (!resultsTournamentId || !resultRows.length) return;
    if (reconciliation.errors.length) {
      toast({ title: "Fix result errors before saving", description: reconciliation.errors[0], variant: "destructive" });
      return;
    }
    const tournamentId = resultsTournamentId;
    setConfirm({
      title: "Publish these results?",
      description: `${resultRows.length} players, ${reconciliation.totalKills} total kills, ${formatMoney(reconciliation.totalPrize)} total prize of ${formatMoney(resultsTournament?.prizePool ?? 0)} pool for "${resultsTournament?.title ?? "tournament"}". Publishing replaces previous results and updates rankings/earnings — double-check placements before confirming.`,
      confirmLabel: "Publish results",
      onConfirm: async () => {
        try {
          await postLeaderboardAsync({ tournamentId, entries: resultRows.map(r => ({ userId: r.userId, kills: r.kills, placement: r.placement, prize: r.prize })) });
          toast({ title: "Results saved", description: "Tournament leaderboard updated." });
          setConfirm(null);
        } catch (err) {
          toast({ title: "Failed to save results", description: errorMessage(err), variant: "destructive" });
        }
      },
    });
  };

  const handleSaveUpi = () => {
    const nextUpi = (upiForm.upiId || adminConfig?.upiId || "").trim();
    const nextName = (upiForm.upiName || adminConfig?.upiName || "").trim();
    if (!isValidUpiId(nextUpi)) { toast({ title: "Enter a valid UPI ID (for example name@bank)", variant: "destructive" }); return; }
    if (!nextName) { toast({ title: "Payee name is required so players can verify before paying", variant: "destructive" }); return; }
    setConfirm({
      title: "Change the deposit destination?",
      description: `Future deposits will be directed to ${nextName} (${nextUpi}). Verify this is the correct account — a wrong UPI ID sends player money to the wrong place.`,
      confirmLabel: "Update payment config",
      destructive: true,
      onConfirm: async () => {
        await new Promise<void>((resolve) => {
          updateConfig({ upiId: nextUpi, upiName: nextName }, {
            onSuccess: () => { toast({ title: "Payment config updated" }); setConfirm(null); resolve(); },
            onError: (err: any) => { toast({ title: "Failed to update config", description: errorMessage(err), variant: "destructive" }); resolve(); },
          });
        });
      },
    });
    return;
    updateConfig({ upiId: upiForm.upiId || adminConfig?.upiId, upiName: upiForm.upiName || adminConfig?.upiName }, {
      onSuccess: () => toast({ title: "Payment config updated!" }),
      onError: () => toast({ title: "Failed to update config", variant: "destructive" }),
    });
  };

  const handleSaveSupport = () => {
    const ig = supportForm.instagram.trim().replace(/^@/, "");
    const wa = supportForm.whatsapp.trim().replace(/\D/g, "");
    if (ig && !/^[a-zA-Z0-9._]{1,30}$/.test(ig)) {
      toast({ title: "Invalid Instagram username", description: "Use only letters, numbers, dots, underscores (max 30 chars).", variant: "destructive" });
      return;
    }
    if (wa && !/^\d{10,15}$/.test(wa)) {
      toast({ title: "Invalid WhatsApp number", description: "Include country code, digits only.", variant: "destructive" });
      return;
    }
    updateConfig({ supportInstagram: ig || adminConfig?.supportInstagram, supportWhatsapp: wa || adminConfig?.supportWhatsapp }, {
      onSuccess: () => { toast({ title: "Support contacts updated!" }); setSupportForm({ instagram: "", whatsapp: "" }); },
      onError: (err: any) => toast({ title: "Failed to update support contacts", description: err?.data?.error || "Error", variant: "destructive" }),
    });
  };

  const handleQrUpload = () => {
    if (!qrFile) return;
    uploadQr(qrFile, {
      onSuccess: (data) => { toast({ title: "QR code updated!", description: data.message }); setQrFile(null); setQrPreview(null); },
      onError: () => toast({ title: "Failed to upload QR code", variant: "destructive" }),
    });
  };

  const handleBannerUpload = () => {
    if (!bannerFile) return;
    uploadBanner(bannerFile, {
      onSuccess: (data) => {
        setCreateForm(f => ({ ...f, bannerUrl: data.url }));
        toast({ title: "Banner uploaded!", description: "URL applied to form" });
        setBannerFile(null);
      },
      onError: () => toast({ title: "Failed to upload image", variant: "destructive" }),
    });
  };

  const handleKick = () => {
    if (!kickDialog) return;
    kickPlayer({ tournamentId: kickDialog.tournamentId, regId: kickDialog.reg.id, reason: kickReason || "Disqualified by admin" }, {
      onSuccess: () => {
        toast({ title: "Player disqualified", description: `${kickDialog.reg.user?.inGameName} removed from tournament` });
        setKickDialog(null);
        setKickReason("");
      },
      onError: () => toast({ title: "Failed to kick player", variant: "destructive" }),
    });
  };

  return (
    <div className="space-y-8 pb-12">
      <div className="flex items-center gap-3 border-b border-primary/20 pb-4">
        <ShieldAlert className="h-8 w-8 text-primary-text" />
        <div>
          <h1 className="text-3xl font-display font-black tracking-tight text-primary-text">Operations</h1>
          <p className="text-sm text-muted-foreground">Tournaments, players, results and platform controls</p>
        </div>
      </div>

      {statsError && <ErrorState error={statsErr} title="Admin stats could not be loaded" onRetry={() => refetchStats()} />}
      <div className="max-w-md space-y-2">
        <Label htmlFor="admin-search">Search tournaments / players</Label>
        <Input id="admin-search" type="search" value={adminSearch} onChange={e => setAdminSearch(e.target.value)} placeholder="Title, IGN, email or UID…" className="min-h-11" />
      </div>
      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="bg-card/50 border-primary/30"><CardContent className="p-6"><Users className="h-6 w-6 text-primary-text mb-2 opacity-80" /><p className="text-sm text-muted-foreground">Total Players</p><p className="text-2xl font-bold font-display">{statsError ? "—" : (stats?.totalPlayers ?? "…")}</p></CardContent></Card>
        <Card className="bg-card/50 border-success/30"><CardContent className="p-6"><Trophy className="h-6 w-6 text-success mb-2 opacity-80" /><p className="text-sm text-muted-foreground">Active Tournaments</p><p className="text-2xl font-bold font-display">{statsError ? "—" : (stats?.activeTournaments ?? "…")}</p></CardContent></Card>
        <Card className="bg-card/50 border-white/30"><CardContent className="p-6"><IndianRupee className="h-6 w-6 text-white mb-2 opacity-80" /><p className="text-sm text-muted-foreground">Prize Distributed</p><p className="text-2xl font-bold font-display">{statsError ? "—" : formatMoney(stats?.totalPrizeDistributed)}</p></CardContent></Card>
        <Card className="bg-card/50 border-yellow-500/30"><CardContent className="p-6"><ShieldAlert className="h-6 w-6 text-warning mb-2 opacity-80" /><p className="text-sm text-muted-foreground">Pending Verifications</p><p className="text-2xl font-bold font-display text-warning">{statsError ? "—" : (stats?.pendingPayments ?? "…")}</p></CardContent></Card>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList aria-label="Admin sections" className="bg-card/80 border border-border/50 h-auto p-1 grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8">
          {[["verifications","Verifications"],["tournaments","Tournaments"],["create","Create"],["users","Players"],["financial","Financial"],["results","Results"],["leaderboard","Leaderboard"],["settings","Settings"]].map(([val, label]) => (
            <TabsTrigger key={val} value={val} className="min-h-11 uppercase text-xs py-2.5 data-[state=active]:bg-primary/20 data-[state=active]:text-primary-text data-[state=active]:shadow-none border border-transparent data-[state=active]:border-primary/50">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        {/* VERIFICATIONS */}
        <TabsContent value="verifications" className="mt-6">
          <Card className="bg-card/50 border-border/50">
            <CardHeader><CardTitle className="font-display font-bold text-xl text-warning">Pending Payments</CardTitle></CardHeader>
            <CardContent>
              {pendingLoading ? <div className="space-y-3" role="status" aria-label="Loading pending verifications">{[1,2].map(i => <div key={i} className="h-12 bg-border/20 rounded animate-pulse" />)}</div>
              : pendingError ? <ErrorState error={pendingErr} title="Pending verifications could not be loaded" onRetry={() => refetchPending()} />
              : !pendingRegs?.length ? (
                <p className="text-center text-muted-foreground py-8">No pending verifications.</p>
              ) : (
                <div className="overflow-x-auto">
                  <Table className="font-mono">
                    <TableHeader><TableRow><TableHead scope="col">User / IGN</TableHead><TableHead scope="col">Tournament</TableHead><TableHead scope="col">Txn ID</TableHead><TableHead scope="col">Date</TableHead><TableHead scope="col" className="text-right">Action</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {pendingRegs?.map((reg: any) => (
                        <TableRow key={reg.id}>
                          <TableCell><span className="block font-bold text-white">{reg.user.inGameName}</span><span className="text-xs text-muted-foreground">UID: {reg.user.freeFireUid}</span></TableCell>
                          <TableCell className="text-xs">T#{reg.tournamentId}</TableCell>
                          <TableCell><span className="block text-primary-text text-xs">{reg.transactionId || 'None'}</span>{reg.paymentScreenshotUrl && <a href={reg.paymentScreenshotUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-xs text-success hover:underline">View proof (external)</a>}</TableCell>
                          <TableCell className="text-xs">{format(new Date(reg.registeredAt), "MMM d, h:mm a")}</TableCell>
                          <TableCell className="text-right"><div className="flex justify-end gap-2">
                            <Button size="sm" variant="outline" className="min-h-11 px-3 border-success/50 text-success hover:bg-success/20" disabled={pendingRows.has(`verify-${reg.id}`)} aria-label={`Verify registration for ${reg.user.inGameName}`} onClick={() => handleVerify(reg, "verified")}><CheckCircle className="h-4 w-4" /></Button>
                            <Button size="sm" variant="outline" className="min-h-11 px-3 border-destructive/50 text-destructive hover:bg-destructive/20" disabled={pendingRows.has(`verify-${reg.id}`)} aria-label={`Reject registration for ${reg.user.inGameName}`} onClick={() => handleVerify(reg, "rejected")}><XCircle className="h-4 w-4" /></Button>
                          </div></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* TOURNAMENTS */}
        <TabsContent value="tournaments" className="mt-6 space-y-3">
          {tournamentsLoading ? <div className="space-y-3" role="status" aria-label="Loading tournaments">{[1,2].map(i => <div key={i} className="h-24 bg-border/20 rounded animate-pulse" />)}</div>
          : tournamentsError ? <ErrorState error={tournamentsErr} title="Tournaments could not be loaded" onRetry={() => refetchTournaments()} />
          : !(tournamentsData?.tournaments as Tournament[] | undefined)?.filter(t => !adminSearch.trim() || `${t.title} ${t.mapName} ${t.gameMode} ${t.status}`.toLowerCase().includes(adminSearch.trim().toLowerCase())).length ? (
            <Card className="bg-card/50 border-border/50"><CardContent className="py-12 text-center text-muted-foreground">No tournaments match.</CardContent></Card>
          ) : (
            (tournamentsData!.tournaments as Tournament[]).filter(t => !adminSearch.trim() || `${t.title} ${t.mapName} ${t.gameMode} ${t.status}`.toLowerCase().includes(adminSearch.trim().toLowerCase())).map((t) => (
              <Card key={t.id} className="bg-card/50 border-border/50 hover:border-primary/30 transition-colors overflow-hidden">
                <CardContent className="p-0 flex flex-col sm:flex-row sm:items-center gap-0">
                  <div className="w-full sm:w-20 h-16 sm:h-full shrink-0">
                    <img
                      src={t.bannerUrl || getDefaultBanner(t.gameMode)}
                      alt=""
                      className="w-full h-full object-cover"
                      onError={(e) => { (e.target as HTMLImageElement).src = getDefaultBanner("squad"); }}
                    />
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 flex-1">
                    <div className="flex-1 min-w-0">
                      <h3 className="font-bold font-display uppercase tracking-wide text-foreground text-sm truncate">{t.title}</h3>
                      <div className="flex flex-wrap gap-2 mt-1">
                        <span className={`text-xs px-1.5 py-0.5 border rounded ${statusColor[t.status] || ""}`}>{t.status.toUpperCase()}</span>
                        <span className="text-xs text-muted-foreground">{format(new Date(t.startDateTime), "MMM d, h:mm a")}</span>
                        <span className="text-xs text-muted-foreground">{t.filledSlots}/{t.maxSlots} · {t.mapName} · {t.gameMode.toUpperCase()}</span>
                      </div>
                      {t.roomId && <p className="text-xs text-success mt-1">Room: <span className="text-foreground">{t.roomId}</span> | <span className="text-foreground">{t.roomPassword}</span></p>}
                    </div>
                    <div className="flex gap-2 shrink-0 flex-wrap">
                      <Button size="sm" variant="outline" className="border-blue-500/40 text-blue-400 hover:bg-blue-500/10 text-xs min-h-11" onClick={() => setPlayersTournament(t)}><Eye className="h-3 w-3 mr-1" /> Players</Button>
                      <Button size="sm" variant="outline" className="border-primary/40 text-primary-text hover:bg-primary/10 text-xs min-h-11" onClick={() => openEdit(t)}><Pencil className="h-3 w-3 mr-1" /> Edit</Button>
                      <Button size="sm" variant="outline" className="border-success/40 text-success hover:bg-success/10 text-xs min-h-11" onClick={() => { setRoomTournament(t); setRoomForm({ roomId: t.roomId ?? "", roomPassword: t.roomPassword ?? "", perKillPrize: String(t.perKillPrize ?? 0) }); }}><Key className="h-3 w-3 mr-1" /> Room</Button>
                      <Button size="sm" variant="outline" className="border-yellow-500/40 text-warning hover:bg-yellow-500/10 text-xs min-h-11" onClick={() => handleCopyTournament(t)}><Copy className="h-3 w-3 mr-1" /> Copy</Button>
                      <Button size="sm" variant="outline" className="border-destructive/40 text-destructive hover:bg-destructive/10 text-xs min-h-11" onClick={() => setDeleteTournament(t)}><Trash2 className="h-3 w-3 mr-1" /> Delete</Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        {/* CREATE */}
        <TabsContent value="create" className="mt-6">
          <Card className="bg-card/50 border-success/30">
            <CardHeader><CardTitle className="font-display font-bold text-xl text-success flex items-center gap-2"><Plus className="h-5 w-5" /> Create New Tournament</CardTitle></CardHeader>
            <CardContent className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1 md:col-span-2">
                  <Label htmlFor="admin-field-1" className="text-xs uppercase text-muted-foreground">Title <span className="text-destructive">*</span></Label>
                  <Input id="admin-field-1" value={createForm.title} onChange={e => setCreateForm(f => ({ ...f, title: e.target.value }))} placeholder="e.g. Friday Night Battleground" className="bg-background/50 border-border/50" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="admin-field-2" className="text-xs uppercase text-muted-foreground">Start Date & Time <span className="text-destructive">*</span></Label>
                  <Input id="admin-field-2" type="datetime-local" value={createForm.startDateTime} onChange={e => setCreateForm(f => ({ ...f, startDateTime: e.target.value }))} className="bg-background/50 border-border/50" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="admin-field-3" className="text-xs uppercase text-muted-foreground">Max Slots</Label>
                  <Input id="admin-field-3" type="number" value={createForm.maxSlots} onChange={e => setCreateForm(f => ({ ...f, maxSlots: e.target.value }))} className="bg-background/50 border-border/50" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="admin-field-4" className="text-xs uppercase text-muted-foreground">Entry Fee (₹)</Label>
                  <Input id="admin-field-4" type="number" value={createForm.entryFee} onChange={e => setCreateForm(f => ({ ...f, entryFee: e.target.value }))} placeholder="0 for free tournament" className="bg-background/50 border-border/50" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="admin-field-5" className="text-xs uppercase text-muted-foreground">Prize Pool (₹)</Label>
                  <Input id="admin-field-5" type="number" value={createForm.prizePool} onChange={e => setCreateForm(f => ({ ...f, prizePool: e.target.value }))} className="bg-background/50 border-border/50" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="admin-field-6" className="text-xs uppercase text-muted-foreground">Per Kill Prize (₹) <span className="text-muted-foreground text-xs normal-case">(bonus per kill from wallet)</span></Label>
                  <Input id="admin-field-6" type="number" min="0" value={createForm.perKillPrize} onChange={e => setCreateForm(f => ({ ...f, perKillPrize: e.target.value }))} placeholder="0 = no kill prize" className="bg-background/50 border-border/50" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="admin-field-7" className="text-xs uppercase text-muted-foreground">Map</Label>
                  <Select value={createForm.mapName} onValueChange={v => setCreateForm(f => ({ ...f, mapName: v }))}>
                    <SelectTrigger id="admin-field-7" className="bg-background/50 border-border/50"><SelectValue /></SelectTrigger>
                    <SelectContent>{["Bermuda","Kalahari","Purgatory","Alpine"].map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="admin-field-8" className="text-xs uppercase text-muted-foreground">Game Mode</Label>
                  <Select value={createForm.gameMode} onValueChange={v => setCreateForm(f => ({ ...f, gameMode: v }))}>
                    <SelectTrigger id="admin-field-8" className="bg-background/50 border-border/50"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="squad">Squad (4 Players)</SelectItem>
                      <SelectItem value="duo">Duo (2 Players)</SelectItem>
                      <SelectItem value="solo">Solo (1 Player)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2 md:col-span-2">
                  <Label className="text-xs uppercase text-muted-foreground">Banner Image <span className="text-muted-foreground text-xs normal-case">(optional — default mode image used if none uploaded)</span></Label>
                  <input ref={bannerInputRef} type="file" accept="image/jpeg,image/jpg,image/png,image/webp" className="hidden"
                    onChange={e => {
                      const file = e.target.files?.[0];
                      if (file) { setBannerFile(file); setBannerPreview(URL.createObjectURL(file)); }
                    }} />
                  {bannerPreview || createForm.bannerUrl ? (
                    <div className="flex items-center gap-3">
                      <img src={bannerPreview || createForm.bannerUrl} alt="Banner preview" className="w-24 h-14 object-cover rounded border border-border/50" onError={(e) => { (e.target as HTMLImageElement).src = getDefaultBanner(createForm.gameMode); }} />
                      <div className="flex-1">
                        {bannerFile && (
                          <Button size="sm" onClick={handleBannerUpload} disabled={isUploadingBanner} className="bg-secondary hover:bg-success/90 text-secondary-foreground font-bold text-xs mr-2">
                            {isUploadingBanner ? <><Loader2 className="h-3 w-3 mr-1 animate-spin" /> Uploading...</> : "Upload Image"}
                          </Button>
                        )}
                        <Button size="sm" variant="outline" className="border-border/50 text-xs" onClick={() => { setBannerFile(null); setBannerPreview(null); setCreateForm(f => ({ ...f, bannerUrl: "" })); if (bannerInputRef.current) bannerInputRef.current.value = ""; }}>Remove</Button>
                      </div>
                    </div>
                  ) : (
                    <Button variant="outline" className="border-border/50 text-muted-foreground hover:text-foreground" onClick={() => bannerInputRef.current?.click()}>
                      <Upload className="h-4 w-4 mr-2" /> Upload Banner Image
                    </Button>
                  )}
                </div>
                <div className="space-y-1 md:col-span-2">
                  <Label htmlFor="admin-field-9" className="text-xs uppercase text-muted-foreground">Description <span className="text-muted-foreground text-xs normal-case">(optional)</span></Label>
                  <Input id="admin-field-9" value={createForm.description} onChange={e => setCreateForm(f => ({ ...f, description: e.target.value }))} placeholder="Rules, format, special notes..." className="bg-background/50 border-border/50" />
                </div>
              </div>
              {/* Preview */}
              {createForm.gameMode && (
                <div className="flex items-center gap-3 p-3 bg-background/30 border border-border/30 rounded">
                  <img src={createForm.bannerUrl || getDefaultBanner(createForm.gameMode)} alt="Preview" className="w-16 h-10 object-cover rounded" onError={(e) => { (e.target as HTMLImageElement).src = getDefaultBanner("squad"); }} />
                  <p className="text-xs text-muted-foreground">Default banner preview for <span className="text-foreground uppercase">{createForm.gameMode}</span> mode</p>
                </div>
              )}
              <Button onClick={handleCreate} disabled={isCreating} className="w-full bg-secondary hover:bg-success/90 text-secondary-foreground font-bold font-bold h-12 text-base">
                {isCreating ? "Creating..." : "Create Tournament"}
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        {/* USERS / PLAYERS */}
        <TabsContent value="users" className="mt-6">
          <Card className="bg-card/50 border-border/50">
            <CardHeader><CardTitle className="font-display font-bold text-xl text-primary-text flex items-center gap-2"><Users className="h-5 w-5" /> Player Management</CardTitle></CardHeader>
            <CardContent>
              {usersLoading ? (
                <div className="space-y-3" role="status" aria-label="Loading players">{[1,2,3].map(i => <div key={i} className="h-12 bg-border/20 rounded animate-pulse" />)}</div>
              ) : usersError ? <ErrorState error={usersErr} title="Players could not be loaded" onRetry={() => refetchUsers()} />
              : !adminUsers?.length ? (
                <p className="text-center text-muted-foreground py-8">No users found.</p>
              ) : (
                <div className="overflow-x-auto">
                  <Table className="font-mono">
                    <TableHeader><TableRow><TableHead scope="col">Player</TableHead><TableHead scope="col">UID</TableHead><TableHead scope="col" className="text-right">Wallet</TableHead><TableHead scope="col" className="text-right">Earnings</TableHead><TableHead scope="col" className="text-right">Matches</TableHead><TableHead scope="col">Status</TableHead><TableHead scope="col" className="text-right">Actions</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {adminUsers.filter(u => !u.isAdmin && (!adminSearch.trim() || `${u.inGameName} ${u.email} ${u.freeFireUid} ${u.username}`.toLowerCase().includes(adminSearch.trim().toLowerCase()))).map(u => (
                        <TableRow key={u.id} className={u.isBanned ? "opacity-50" : ""}>
                          <TableCell><span className="block font-bold">{u.inGameName}</span><span className="text-xs text-muted-foreground">{u.email}</span></TableCell>
                          <TableCell className="text-muted-foreground text-xs">{u.freeFireUid}</TableCell>
                          <TableCell className="text-right text-success font-bold">₹{u.walletBalance}</TableCell>
                          <TableCell className="text-right text-muted-foreground">₹{u.totalEarnings}</TableCell>
                          <TableCell className="text-right text-muted-foreground">{u.matchesPlayed}</TableCell>
                          <TableCell>{u.isBanned ? <span className="text-xs text-destructive border border-destructive/30 px-2 py-0.5 rounded">BANNED</span> : <span className="text-xs text-success border border-success/30 px-2 py-0.5 rounded">ACTIVE</span>}</TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-2">
                              <Button size="sm" variant="outline" className="min-h-11 px-3 text-xs border-primary/50 text-primary-text hover:bg-primary/10" onClick={() => { setPlayerDetailUser(u); setWalletAdjust({ amount: "", reason: "", type: "credit" }); }}>
                                <Eye className="h-3 w-3 mr-1" /> View
                              </Button>
                              <Button size="sm" variant="outline" className={`h-8 px-3 text-xs ${u.isBanned ? "border-success/50 text-success hover:bg-success/10" : "border-destructive/50 text-destructive hover:bg-destructive/10"}`} disabled={pendingRows.has(`ban-${u.id}`)} onClick={() => handleBan(u)}>
                                <Ban className="h-3 w-3 mr-1" /> {u.isBanned ? "Unban" : "Ban"}
                              </Button>
                              <Button size="sm" variant="outline" className="min-h-11 px-3 text-xs border-red-700/60 text-red-500 hover:bg-red-900/20" onClick={() => setDeleteUserTarget(u)}>
                                <Trash2 className="h-3 w-3 mr-1" /> Delete
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* FINANCIAL */}
        <TabsContent value="financial" className="mt-6 space-y-6">
          {financialError && <ErrorState error={financialErr} title="Financial queues could not be loaded" onRetry={() => refetchFinancial()} />}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Card className="bg-card/50 border-success/30"><CardContent className="p-5"><p className="text-xs text-muted-foreground">Total Deposits</p><p className="text-2xl font-bold font-display text-success">{financialError ? "—" : formatMoney(financial?.totalDeposits)}</p><p className="text-xs text-muted-foreground">{financial?.depositCount ?? "—"} approved</p></CardContent></Card>
            <Card className="bg-card/50 border-destructive/30"><CardContent className="p-5"><p className="text-xs text-muted-foreground">Total Withdrawals</p><p className="text-2xl font-bold font-display text-destructive">{financialError ? "—" : formatMoney(financial?.totalWithdrawals)}</p><p className="text-xs text-muted-foreground">{financial?.withdrawalCount ?? "—"} paid out</p></CardContent></Card>
            <Card className="bg-card/50 border-blue-500/30"><CardContent className="p-5"><p className="text-xs text-muted-foreground">Pending Deposits</p><p className="text-2xl font-bold font-display text-blue-400">{financial?.pendingDeposits?.length ?? "—"}</p><p className="text-xs text-muted-foreground">Awaiting approval</p></CardContent></Card>
            <Card className="bg-card/50 border-yellow-500/30"><CardContent className="p-5"><p className="text-xs text-muted-foreground">Pending Withdrawals</p><p className="text-2xl font-bold font-display text-warning">{financial?.pendingWithdrawals?.length ?? "—"}</p><p className="text-xs text-muted-foreground">Awaiting approval</p></CardContent></Card>
          </div>

          {/* Pending Deposits */}
          <Card className="bg-card/50 border-blue-500/30">
            <CardHeader><CardTitle className="font-display font-bold text-xl text-blue-400 flex items-center gap-2"><ArrowDownCircle className="h-5 w-5" /> Pending Deposit Requests</CardTitle></CardHeader>
            <CardContent>
              {financialLoading ? <div className="space-y-3">{[1,2].map(i => <div key={i} className="h-12 bg-border/20 rounded animate-pulse" />)}</div>
              : financialError ? null : !financial?.pendingDeposits?.length ? <p className="text-center text-muted-foreground py-8">No pending deposits. All caught up!</p>
              : (
                <div className="overflow-x-auto">
                  <Table className="font-mono">
                    <TableHeader><TableRow><TableHead scope="col">Player</TableHead><TableHead scope="col">Reference / Details</TableHead><TableHead scope="col" className="text-right">Amount</TableHead><TableHead scope="col">Date</TableHead><TableHead scope="col" className="text-right">Action</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {financial.pendingDeposits.map(d => (
                        <TableRow key={d.id}>
                          <TableCell><span className="font-bold">{d.user?.inGameName || `User #${d.userId}`}</span><span className="block text-xs text-muted-foreground">{d.user?.email}</span></TableCell>
                          <TableCell className="text-sm text-muted-foreground max-w-[200px] truncate">{d.description}</TableCell>
                          <TableCell className="text-right font-bold text-blue-400">{formatMoney(d.amount)}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{format(new Date(d.createdAt), "MMM d, h:mm a")}</TableCell>
                          <TableCell className="text-right"><div className="flex justify-end gap-2">
                            <Button size="sm" variant="outline" disabled={pendingRows.has(`financial-${d.id}`)} className="min-h-11 px-3 border-success/50 text-success hover:bg-success/20 text-xs" onClick={() => handleWithdrawal(d, "approve", "deposit")}><CheckCircle className="h-3 w-3 mr-1" /> Approve</Button>
                            <Button size="sm" variant="outline" disabled={pendingRows.has(`financial-${d.id}`)} className="min-h-11 px-3 border-destructive/50 text-destructive hover:bg-destructive/20 text-xs" onClick={() => handleWithdrawal(d, "reject", "deposit")}><XCircle className="h-3 w-3 mr-1" /> Reject</Button>
                          </div></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Pending Withdrawals */}
          <Card className="bg-card/50 border-border/50">
            <CardHeader><CardTitle className="font-display font-bold text-xl text-warning flex items-center gap-2"><ArrowUpCircle className="h-5 w-5" /> Pending Withdrawal Requests</CardTitle></CardHeader>
            <CardContent>
              {financialLoading ? <div className="space-y-3">{[1,2].map(i => <div key={i} className="h-12 bg-border/20 rounded animate-pulse" />)}</div>
              : financialError ? null : !financial?.pendingWithdrawals?.length ? <p className="text-center text-muted-foreground py-8">No pending withdrawals.</p>
              : (
                <div className="overflow-x-auto">
                  <Table className="font-mono">
                    <TableHeader><TableRow><TableHead scope="col">Player</TableHead><TableHead scope="col">UPI Details</TableHead><TableHead scope="col" className="text-right">Amount</TableHead><TableHead scope="col">Date</TableHead><TableHead scope="col" className="text-right">Action</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {financial.pendingWithdrawals.map(w => (
                        <TableRow key={w.id}>
                          <TableCell><span className="font-bold">{w.user?.inGameName || `User #${w.userId}`}</span><span className="block text-xs text-muted-foreground">{w.user?.email}</span></TableCell>
                          <TableCell className="text-sm text-muted-foreground">{w.description}</TableCell>
                          <TableCell className="text-right font-bold text-warning">{formatMoney(w.amount)}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{format(new Date(w.createdAt), "MMM d, h:mm a")}</TableCell>
                          <TableCell className="text-right"><div className="flex justify-end gap-2">
                            <Button size="sm" variant="outline" disabled={pendingRows.has(`financial-${w.id}`)} className="min-h-11 px-3 border-success/50 text-success hover:bg-success/20 text-xs" onClick={() => handleWithdrawal(w, "approve", "withdrawal")}><CheckCircle className="h-3 w-3 mr-1" /> Approve</Button>
                            <Button size="sm" variant="outline" disabled={pendingRows.has(`financial-${w.id}`)} className="min-h-11 px-3 border-destructive/50 text-destructive hover:bg-destructive/20 text-xs" onClick={() => handleWithdrawal(w, "reject", "withdrawal")}><XCircle className="h-3 w-3 mr-1" /> Reject</Button>
                          </div></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* RESULTS */}
        <TabsContent value="results" className="mt-6 space-y-6">
          <Card className="bg-card/50 border-success/30">
            <CardHeader><CardTitle className="font-display font-bold text-xl text-success flex items-center gap-2"><Trophy className="h-5 w-5" /> Post Tournament Results</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1">
                <Label htmlFor="admin-field-10" className="text-xs uppercase text-muted-foreground">Select Tournament</Label>
                <Select value={resultsTournamentId?.toString() || ""} onValueChange={val => handleSelectResultsTournament(parseInt(val, 10))}>
                  <SelectTrigger id="admin-field-10" className="bg-background/50 border-border/50"><SelectValue placeholder="Pick a tournament to set results..." /></SelectTrigger>
                  <SelectContent>
                    {tournamentsData?.tournaments?.map(t => (
                      <SelectItem key={t.id} value={t.id.toString()}>
                        <span className={`mr-2 text-xs ${t.status === "completed" ? "text-muted-foreground" : t.status === "ongoing" ? "text-success" : "text-primary-text"}`}>[{t.status.toUpperCase()}]</span>
                        {t.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {resultsTournamentId && (
                <>
                  {resultsRegsLoading ? (
                    <div className="h-20 bg-border/20 rounded animate-pulse" role="status" aria-label="Loading registrations" />
                  ) : resultsRegsError ? <ErrorState error={resultsRegsErr} title="Registrations could not be loaded" onRetry={() => refetchResultsRegs()} />
                  : !resultsRegistrations?.length ? (
                    <p className="text-center text-muted-foreground py-4">No registrations for this tournament.</p>
                  ) : resultRows.length === 0 ? (
                    <div className="space-y-3">
                      <div className="bg-background/40 border border-border/30 rounded p-3 text-xs text-muted-foreground">
                        <span className="text-foreground font-bold">{resultsRegistrations.filter(r => r.paymentStatus === "verified" || r.paymentStatus === "free").length}</span> eligible players found (verified/free registrations).
                      </div>
                      <Button onClick={handleInitResultRows} className="bg-secondary hover:bg-success/90 text-secondary-foreground font-bold font-bold">
                        Load Players &amp; Enter Results
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {/* Points reference */}
                      <div className="bg-background/40 border border-border/30 rounded p-3 text-xs text-muted-foreground flex flex-wrap gap-3">
                        <span className="text-foreground font-bold">Rank Pts:</span>
                        <span>1st=12</span><span>2nd=8</span><span>3rd=6</span><span>4th-6th=4</span><span>7th-10th=2</span><span>11th-15th=1</span>
                        <span className="ml-2 text-foreground font-bold">+</span>
                        <span>1 pt/kill</span>
                        {(() => { const t = tournamentsData?.tournaments?.find(x => x.id === resultsTournamentId); return t?.prizePool ? <span className="ml-2 text-success font-bold">Prize pool: ₹{t.prizePool} (auto: 50%/30%/15%)</span> : null; })()}
                      </div>
                      <div className="overflow-x-auto">
                        <Table className="font-mono">
                          <TableHeader>
                            <TableRow>
                              <TableHead scope="col">Player (Reg. IGN)</TableHead>
                              <TableHead scope="col" className="w-24">Place</TableHead>
                              <TableHead scope="col" className="w-20">Kills</TableHead>
                              <TableHead scope="col" className="text-center w-24">Rank Pts</TableHead>
                              <TableHead scope="col" className="text-center w-24">Kill Pts</TableHead>
                              <TableHead scope="col" className="text-center w-24">Total</TableHead>
                              <TableHead scope="col" className="w-28">Prize (₹)</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {resultRows.map((row, i) => {
                              const rankPts = getRankPoints(row.placement);
                              const killPts = row.kills;
                              const total = rankPts + killPts;
                              const selectedTournament = tournamentsData?.tournaments?.find(t => t.id === resultsTournamentId);
                              const prizePool = selectedTournament?.prizePool ?? 0;
                              return (
                                <TableRow key={row.userId} className={row.placement === 1 ? "bg-yellow-500/5" : row.placement === 2 ? "bg-zinc-400/5" : row.placement === 3 ? "bg-amber-600/5" : ""}>
                                  <TableCell>
                                    <div className="font-bold">{row.inGameName}</div>
                                    {row.placement === 1 && <div className="text-xs text-warning">BOOYAH</div>}
                                    {row.placement === 2 && <div className="text-xs text-zinc-400">2nd place</div>}
                                    {row.placement === 3 && <div className="text-xs text-amber-600">3rd place</div>}
                                  </TableCell>
                                  <TableCell>
                                    <Input
                                      type="number" min="1" max="99"
                                      value={row.placement === 99 ? "" : row.placement}
                                      onChange={e => {
                                        const p = parseInt(e.target.value) || 99;
                                        setResultRows(prev => prev.map((r, idx) => idx === i ? {
                                          ...r,
                                          placement: p,
                                          prize: r.prize === 0 || r.prize === getAutoPrize(r.placement, prizePool)
                                            ? getAutoPrize(p, prizePool)
                                            : r.prize,
                                        } : r));
                                      }}
                                      placeholder="—" aria-label={`Placement for ${row.inGameName}`}
                                      className="min-h-11 bg-background/50 border-border/50 text-xs w-16"
                                    />
                                  </TableCell>
                                  <TableCell>
                                    <Input type="number" min="0" max="100" aria-label={`Kills for ${row.inGameName}`} value={row.kills}
                                      onChange={e => setResultRows(prev => prev.map((r, idx) => idx === i ? { ...r, kills: parseInt(e.target.value) || 0 } : r))}
                                      className="min-h-11 bg-background/50 border-border/50 text-xs w-16" />
                                  </TableCell>
                                  <TableCell className="text-center">
                                    <span className={`inline-block px-2 py-0.5 rounded text-xs font-bold border ${rankPts > 0 ? "text-success border-success/30 bg-success/10" : "text-muted-foreground border-border/30"}`}>
                                      {rankPts} pts
                                    </span>
                                  </TableCell>
                                  <TableCell className="text-center">
                                    <span className="inline-block px-2 py-0.5 rounded text-xs font-bold border text-blue-400 border-blue-400/30 bg-blue-400/10">
                                      {killPts} pts
                                    </span>
                                  </TableCell>
                                  <TableCell className="text-center font-bold text-primary-text text-base">{total}</TableCell>
                                  <TableCell>
                                    <Input type="number" min="0" aria-label={`Prize in rupees for ${row.inGameName}`} value={row.prize}
                                      onChange={e => setResultRows(prev => prev.map((r, idx) => idx === i ? { ...r, prize: parseInt(e.target.value) || 0 } : r))}
                                      className="min-h-11 bg-background/50 border-border/50 text-xs w-24" />
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                      </div>
                      <div className="rounded border border-border/40 bg-background/40 p-3 text-xs space-y-1" aria-live="polite">
                        <p className="font-bold text-foreground">Reconciliation preview</p>
                        <p>{resultRows.length} players · {reconciliation.totalKills} kills · prize {formatMoney(reconciliation.totalPrize)} of {formatMoney(resultsTournament?.prizePool ?? 0)} pool</p>
                        {reconciliation.errors.length > 0
                          ? <ul className="list-disc pl-5 text-destructive">{reconciliation.errors.map(e => <li key={e}>{e}</li>)}</ul>
                          : <p className="text-success">No validation errors. Placements are unique and prize total is within the pool.</p>}
                      </div>
                      <div className="flex flex-wrap gap-3">
                        <Button onClick={handleSubmitLeaderboard} disabled={isPostingLeaderboard || reconciliation.errors.length > 0} className="bg-secondary hover:bg-success/90 text-secondary-foreground font-bold font-bold">
                          {isPostingLeaderboard ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Saving...</> : "Save Results & Update Leaderboard"}
                        </Button>
                        <Button variant="outline" className="border-border/50" onClick={() => setResultRows([])}>Reset</Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* LEADERBOARD MANAGEMENT */}
        <TabsContent value="leaderboard" className="mt-6 space-y-4">
          <Card className="bg-card/50 border-primary/30">
            <CardHeader>
              <CardTitle className="font-display font-bold text-xl text-primary-text flex items-center gap-2">
                <Trophy className="h-5 w-5" /> Leaderboard Management
              </CardTitle>
              <p className="text-xs text-muted-foreground">Add, edit or remove players from the global leaderboard. Player counts shown publicly come from actual registrations.</p>
            </CardHeader>
            <CardContent>
              {lbLoading ? (
                <div className="space-y-2" role="status" aria-label="Loading leaderboard">{[1,2,3,4,5].map(i => <div key={i} className="h-10 bg-border/20 rounded animate-pulse" />)}</div>
              ) : lbError ? <ErrorState error={lbErr} title="Leaderboard could not be loaded" onRetry={() => refetchLb()} />
              : !adminLeaderboard?.length ? (
                <p className="text-center text-muted-foreground py-8">No players found.</p>
              ) : (
                <div className="overflow-x-auto">
                  <Table className="text-xs">
                    <TableHeader>
                      <TableRow>
                        <TableHead scope="col" className="w-12">#</TableHead>
                        <TableHead scope="col">Player</TableHead>
                        <TableHead scope="col" className="w-16">Kills</TableHead>
                        <TableHead scope="col" className="w-16">Points</TableHead>
                        <TableHead scope="col" className="w-20">Matches</TableHead>
                        <TableHead scope="col" className="w-24">Earnings</TableHead>
                        <TableHead scope="col" className="w-20">Global Rank</TableHead>
                        <TableHead scope="col" className="text-right w-32">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {adminLeaderboard.map((entry) => (
                        <TableRow key={entry.user.id} className={lbEditRow?.userId === entry.user.id ? "bg-primary/5" : ""}>
                          <TableCell className="text-muted-foreground">{entry.rank ?? "—"}</TableCell>
                          <TableCell>
                            <div className="font-bold text-foreground">{entry.user.inGameName || entry.user.username}</div>
                            <div className="text-muted-foreground text-[10px]">{entry.user.freeFireUid || entry.user.email}</div>
                          </TableCell>
                          <TableCell className="text-blue-400">{entry.totalKills}</TableCell>
                          <TableCell className="text-primary-text">{entry.totalPoints}</TableCell>
                          {lbEditRow?.userId === entry.user.id ? (
                            <>
                              <TableCell>
                                <Input type="number" min="0" value={lbEditRow.matchesPlayed} onChange={e => setLbEditRow(r => r ? { ...r, matchesPlayed: e.target.value } : r)} className="min-h-11 w-16 bg-background/50 border-border/50 text-xs" />
                              </TableCell>
                              <TableCell>
                                <Input type="number" min="0" value={lbEditRow.totalEarnings} onChange={e => setLbEditRow(r => r ? { ...r, totalEarnings: e.target.value } : r)} className="min-h-11 w-20 bg-background/50 border-border/50 text-xs" />
                              </TableCell>
                              <TableCell>
                                <Input type="number" min="1" value={lbEditRow.globalRank} onChange={e => setLbEditRow(r => r ? { ...r, globalRank: e.target.value } : r)} className="min-h-11 w-16 bg-background/50 border-border/50 text-xs" />
                              </TableCell>
                              <TableCell className="text-right">
                                <div className="flex flex-col gap-1 items-end"><Input aria-label="Reason for manual leaderboard update" placeholder="Reason (required)" value={lbEditRow.reason} onChange={e => setLbEditRow(r => r ? { ...r, reason: e.target.value } : r)} className="min-h-11 w-44 bg-background/50 border-border/50 text-xs" /><div className="flex gap-1 justify-end">
                                  <Button size="sm" className="min-h-11 px-3 bg-secondary hover:bg-success/90 text-secondary-foreground text-xs" disabled={isUpdatingLb || lbEditRow.reason.trim().length < 3}
                                    onClick={() => {
                                      updateLbPlayer({ userId: lbEditRow.userId, data: { matchesPlayed: parseInt(lbEditRow.matchesPlayed)||0, totalEarnings: parseInt(lbEditRow.totalEarnings)||0, globalRank: parseInt(lbEditRow.globalRank)||undefined, reason: lbEditRow.reason.trim() } }, {
                                        onSuccess: () => { toast({ title: "Player updated!" }); setLbEditRow(null); },
                                        onError: () => toast({ title: "Update failed", variant: "destructive" }),
                                      });
                                    }}>Save</Button>
                                  <Button size="sm" variant="outline" className="min-h-11 px-3 text-xs border-border/50" aria-label="Cancel editing" onClick={() => setLbEditRow(null)}>Cancel</Button>
                                </div></div>
                              </TableCell>
                            </>
                          ) : (
                            <>
                              <TableCell>{entry.matchesPlayed}</TableCell>
                              <TableCell className="text-success">₹{entry.totalEarnings}</TableCell>
                              <TableCell className="text-warning font-bold">{entry.rank ?? "—"}</TableCell>
                              <TableCell className="text-right">
                                <div className="flex gap-1 justify-end">
                                  <Button size="sm" variant="outline" aria-label={`Edit leaderboard stats for ${entry.user.inGameName}`} className="min-h-11 px-3 border-primary/40 text-primary-text hover:bg-primary/10 text-xs"
                                    onClick={() => setLbEditRow({ userId: entry.user.id, matchesPlayed: String(entry.matchesPlayed), totalEarnings: String(entry.totalEarnings), globalRank: String(entry.rank ?? ""), reason: "" })}>
                                    <Pencil className="h-3 w-3" />
                                  </Button>
                                  <Button size="sm" variant="outline" aria-label={`Remove ${entry.user.inGameName} from leaderboard`} className="min-h-11 px-3 border-destructive/40 text-destructive hover:bg-destructive/10 text-xs" disabled={isRemovingLb}
                                    onClick={() => setLbRemoveUserId(entry.user.id)}>
                                    <Trash2 className="h-3 w-3" />
                                  </Button>
                                </div>
                              </TableCell>
                            </>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* SETTINGS */}
        <TabsContent value="settings" className="mt-6 space-y-6">
          {configError && <ErrorState error={configErr} title="Admin configuration could not be loaded" onRetry={() => refetchConfig()} />}
          {/* UPI Config */}
          <Card className="bg-card/50 border-success/30">
            <CardHeader><CardTitle className="font-display font-bold text-xl text-success flex items-center gap-2"><Smartphone className="h-5 w-5" /> UPI Payment Config</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {configLoading ? <div className="h-20 bg-border/20 rounded animate-pulse" /> : (
                <>
                  <div className="bg-background/40 border border-border/30 rounded p-3 text-xs text-muted-foreground">
                    <span className="text-foreground font-bold">Current: </span>{adminConfig?.upiName || "Not configured"} — <span className="text-success">{adminConfig?.upiId || "No UPI ID set (deposits disabled for players)"}</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <Label htmlFor="admin-field-11" className="text-xs uppercase text-muted-foreground">UPI ID</Label>
                      <Input id="admin-field-11" value={upiForm.upiId} onChange={e => setUpiForm(f => ({ ...f, upiId: e.target.value }))} placeholder={adminConfig?.upiId || "name@bank"} className="bg-background/50 border-border/50" />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="admin-field-12" className="text-xs uppercase text-muted-foreground">Display Name</Label>
                      <Input id="admin-field-12" value={upiForm.upiName} onChange={e => setUpiForm(f => ({ ...f, upiName: e.target.value }))} placeholder={adminConfig?.upiName || "FREARENA Official"} className="bg-background/50 border-border/50" />
                    </div>
                  </div>
                  <Button onClick={handleSaveUpi} disabled={isUpdatingConfig} className="bg-secondary hover:bg-success/90 text-secondary-foreground font-bold font-bold">
                    {isUpdatingConfig ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Saving...</> : "Save UPI Config"}
                  </Button>
                </>
              )}
            </CardContent>
          </Card>

          {/* QR Code Upload */}
          <Card className="bg-card/50 border-primary/30">
            <CardHeader><CardTitle className="font-display font-bold text-xl text-primary-text flex items-center gap-2"><QrCode className="h-5 w-5" /> QR Code for Payments</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-col md:flex-row gap-6 items-start">
                {/* Current QR */}
                <div className="shrink-0">
                  <p className="text-xs text-muted-foreground uppercase mb-2">Current QR Code</p>
                  {adminConfig?.qrCodeUrl ? (
                    <div className="bg-white p-3 rounded-lg w-40 h-40 flex items-center justify-center">
                      <img src={adminConfig.qrCodeUrl} alt="QR Code" className="w-full h-full object-contain" />
                    </div>
                  ) : (
                    <div className="bg-background/50 border border-dashed border-border rounded-lg w-40 h-40 flex flex-col items-center justify-center gap-2">
                      <QrCode className="h-10 w-10 text-muted-foreground/30" />
                      <p className="text-xs text-muted-foreground text-center">No QR code set</p>
                    </div>
                  )}
                </div>
                {/* Upload New QR */}
                <div className="flex-1 space-y-3">
                  <p className="text-sm text-muted-foreground">Upload a new QR code image. This will replace the current one and be shown to players when they choose to pay via QR.</p>
                  <input
                    ref={qrInputRef}
                    type="file"
                    accept="image/jpeg,image/jpg,image/png,image/webp"
                    className="hidden"
                    onChange={e => {
                      const file = e.target.files?.[0];
                      if (file) { setQrFile(file); setQrPreview(URL.createObjectURL(file)); }
                    }}
                  />
                  {qrPreview ? (
                    <div className="space-y-3">
                      <div className="bg-white p-3 rounded-lg w-40 h-40 flex items-center justify-center">
                        <img src={qrPreview} alt="New QR preview" className="w-full h-full object-contain" />
                      </div>
                      <p className="text-xs text-success">{qrFile?.name}</p>
                      <div className="flex gap-2">
                        <Button onClick={handleQrUpload} disabled={isUploadingQr} className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold font-bold">
                          {isUploadingQr ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Uploading...</> : "Upload QR Code"}
                        </Button>
                        <Button variant="outline" className="border-border/50" onClick={() => { setQrFile(null); setQrPreview(null); if (qrInputRef.current) qrInputRef.current.value = ""; }}>Cancel</Button>
                      </div>
                    </div>
                  ) : (
                    <Button variant="outline" className="border-primary/40 text-primary-text hover:bg-primary/10" onClick={() => qrInputRef.current?.click()}>
                      <Upload className="h-4 w-4 mr-2" /> Choose QR Code Image
                    </Button>
                  )}
                  <p className="text-xs text-muted-foreground">Supported: JPG, PNG, WebP — Max 5MB</p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* WhatsApp Notifications */}
          <Card className="bg-card/50 border-success/30">
            <CardHeader>
              <CardTitle className="font-display font-bold text-xl text-success flex items-center gap-2">
                <span className="text-lg">💬</span> WhatsApp Notifications
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="bg-background/40 border border-border/30 rounded p-3 text-xs text-muted-foreground space-y-1">
                <p><span className="text-foreground font-bold">Notify number:</span> <span className="text-success">Configured on the server (not shown here)</span></p>
                <p>
                  <span className="text-foreground font-bold">Status:</span>{" "}
                  {adminConfig?.whatsappConfigured
                    ? <span className="text-green-400">✓ Configured — notifications active</span>
                    : <span className="text-warning">⚠ Not configured — notifications disabled</span>}
                </p>
              </div>
              <div className="bg-primary/5 border border-primary/20 rounded p-3 text-xs text-muted-foreground space-y-1">
                <p className="text-foreground font-semibold uppercase tracking-wide">Setup (one-time):</p>
                <p>1. On WhatsApp, message <span className="text-success">+34 644 59 21 68</span></p>
                <p>2. Send: <span className="text-primary-text">I allow callmebot to send me messages</span></p>
                <p>3. You'll receive your API key — paste it below.</p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="admin-field-13" className="text-xs uppercase text-muted-foreground">CallMeBot API Key</Label>
                <Input id="admin-field-13"
                  type="password"
                  value={whatsappApiKey}
                  onChange={e => setWhatsappApiKey(e.target.value)}
                  placeholder={adminConfig?.whatsappConfigured ? "••••••••  (key saved)" : "Enter API key from CallMeBot"}
                  className="bg-background/50 border-border/50"
                />
              </div>
              <Button
                disabled={isUpdatingConfig || !whatsappApiKey.trim()}
                onClick={() => updateConfig({ whatsappApiKey }, {
                  onSuccess: () => { toast({ title: "WhatsApp key saved!", description: "Notifications are now active." }); setWhatsappApiKey(""); },
                  onError: () => toast({ title: "Save failed", variant: "destructive" }),
                })}
                className="bg-secondary hover:bg-success/90 text-secondary-foreground font-bold font-bold"
              >
                {isUpdatingConfig ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Saving...</> : "Save WhatsApp Key"}
              </Button>
            </CardContent>
          </Card>

          {/* Support Contact Settings */}
          <Card className="bg-card/50 border-primary/30">
            <CardHeader>
              <CardTitle className="font-display font-bold text-xl text-primary-text flex items-center gap-2">
                <span className="text-lg">🎧</span> Support Contact Settings
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {configLoading ? <div className="h-20 bg-border/20 rounded animate-pulse" /> : (
                <>
                  {/* Current values */}
                  <div className="bg-background/40 border border-border/30 rounded p-3 text-xs space-y-1.5 text-muted-foreground">
                    <p>
                      <span className="text-foreground font-bold">Instagram: </span>
                      <span className="text-[#E1306C]">@{adminConfig?.supportInstagram || "—"}</span>
                    </p>
                    <p>
                      <span className="text-foreground font-bold">WhatsApp: </span>
                      <span className="text-[#25D366]">+{adminConfig?.supportWhatsapp || "—"}</span>
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <Label htmlFor="admin-field-14" className="text-xs uppercase text-muted-foreground flex items-center gap-1">
                        <Instagram className="h-3 w-3 text-[#E1306C]" /> Instagram Username
                      </Label>
                      <Input id="admin-field-14"
                        value={supportForm.instagram}
                        onChange={e => setSupportForm(f => ({ ...f, instagram: e.target.value }))}
                        placeholder={adminConfig?.supportInstagram ? `@${adminConfig.supportInstagram}` : "@username"}
                        className="bg-background/50 border-border/50"
                      />
                      <p className="text-[10px] text-muted-foreground">Letters, numbers, dots, underscores — no @ needed</p>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="admin-field-15" className="text-xs uppercase text-muted-foreground flex items-center gap-1">
                        <MessageCircle className="h-3 w-3 text-[#25D366]" /> WhatsApp Number
                      </Label>
                      <Input id="admin-field-15"
                        value={supportForm.whatsapp}
                        onChange={e => setSupportForm(f => ({ ...f, whatsapp: e.target.value }))}
                        placeholder={adminConfig?.supportWhatsapp || "Country code + number"}
                        className="bg-background/50 border-border/50"
                      />
                      <p className="text-[10px] text-muted-foreground">With country code, digits only</p>
                    </div>
                  </div>

                  <Button
                    onClick={handleSaveSupport}
                    disabled={isUpdatingConfig || (!supportForm.instagram.trim() && !supportForm.whatsapp.trim())}
                    className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold font-bold"
                  >
                    {isUpdatingConfig ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Saving...</> : "Save Support Contacts"}
                  </Button>
                  <p className="text-xs text-muted-foreground">Changes are reflected instantly on the Support page for all users.</p>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Edit Dialog */}
      <Dialog open={!!editTournament} onOpenChange={open => !open && setEditTournament(null)}>
        <DialogContent className="bg-card border-primary/30 max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle className="font-display font-bold text-primary-text flex items-center gap-2"><Pencil className="h-4 w-4" /> Edit Tournament</DialogTitle></DialogHeader>
          <div className="space-y-4 pt-2">
            {[["Title","title","text"],["Description","description","text"],["Start Date & Time","startDateTime","datetime-local"],["Max Slots","maxSlots","number"],["Banner URL","bannerUrl","text"]].map(([label, key, type]) => (
              <div key={key} className="space-y-1">
                <Label htmlFor="admin-field-16" className="text-xs uppercase text-muted-foreground">{label}</Label>
                <Input id="admin-field-16" type={type} value={(editForm as any)[key]} onChange={e => setEditForm(f => ({ ...f, [key]: e.target.value }))} className="bg-background/50 border-border/50" />
              </div>
            ))}
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label htmlFor="admin-field-17" className="text-xs uppercase text-muted-foreground">Map</Label>
                <Select value={editForm.mapName} onValueChange={v => setEditForm(f => ({ ...f, mapName: v }))}><SelectTrigger id="admin-field-17" className="bg-background/50 border-border/50 text-xs"><SelectValue /></SelectTrigger><SelectContent>{["Bermuda","Kalahari","Purgatory","Alpine"].map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="admin-field-18" className="text-xs uppercase text-muted-foreground">Mode</Label>
                <Select value={editForm.gameMode} onValueChange={v => setEditForm(f => ({ ...f, gameMode: v }))}><SelectTrigger id="admin-field-18" className="bg-background/50 border-border/50 text-xs"><SelectValue /></SelectTrigger><SelectContent>{["squad","duo","solo"].map(m => <SelectItem key={m} value={m}>{m.charAt(0).toUpperCase()+m.slice(1)}</SelectItem>)}</SelectContent></Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="admin-field-19" className="text-xs uppercase text-muted-foreground">Status</Label>
                <Select value={editForm.status} onValueChange={v => setEditForm(f => ({ ...f, status: v }))}><SelectTrigger id="admin-field-19" className="bg-background/50 border-border/50 text-xs"><SelectValue /></SelectTrigger><SelectContent>{["upcoming","ongoing","completed"].map(s => <SelectItem key={s} value={s}>{s.charAt(0).toUpperCase()+s.slice(1)}</SelectItem>)}</SelectContent></Select>
              </div>
            </div>
            <div className="flex gap-3 pt-2">
              <Button variant="outline" className="flex-1 border-border/50" onClick={() => setEditTournament(null)}>Cancel</Button>
              <Button onClick={handleEditSave} disabled={isUpdating} className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground font-bold font-bold">{isUpdating ? "Saving..." : "Save Changes"}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Permanently Delete User Dialog */}
      <Dialog open={!!deleteUserTarget} onOpenChange={open => !open && setDeleteUserTarget(null)}>
        <DialogContent className="bg-card border-red-700/50 max-w-sm">
          <DialogHeader><DialogTitle className="font-display font-bold text-red-500 flex items-center gap-2"><AlertTriangle className="h-5 w-5" /> Permanently Delete Player</DialogTitle></DialogHeader>
          <div className="space-y-4 pt-2">
            {deleteUserTarget && (
              <div className="bg-red-950/30 border border-red-700/30 rounded p-3 space-y-1">
                <p className="font-bold font-display uppercase text-sm">{deleteUserTarget.inGameName}</p>
                <p className="text-xs text-muted-foreground">{deleteUserTarget.email} · UID: {deleteUserTarget.freeFireUid || "N/A"}</p>
                <p className="text-xs text-muted-foreground">Wallet: ₹{deleteUserTarget.walletBalance} · Earnings: ₹{deleteUserTarget.totalEarnings}</p>
              </div>
            )}
            <p className="text-sm text-muted-foreground">This will <span className="text-red-400 font-bold">permanently erase</span> the player and all their data — registrations, transactions, leaderboard entries. This cannot be undone.</p>
            <div className="flex gap-3">
              <Button variant="outline" className="flex-1 border-border/50" onClick={() => setDeleteUserTarget(null)}>Cancel</Button>
              <Button
                disabled={isDeletingUser}
                onClick={() => deleteUserTarget && deleteUser(deleteUserTarget.id, {
                  onSuccess: () => { toast({ title: "Player deleted", description: `${deleteUserTarget.inGameName} has been permanently removed.` }); setDeleteUserTarget(null); },
                  onError: (err: any) => toast({ title: "Delete failed", description: err?.data?.error || "Could not delete player", variant: "destructive" }),
                })}
                className="flex-1 bg-red-700 hover:bg-red-600 text-white font-bold font-bold"
              >{isDeletingUser ? "Deleting..." : "Delete Forever"}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Remove Player from Leaderboard Dialog */}
      <Dialog open={lbRemoveUserId !== null} onOpenChange={open => !open && setLbRemoveUserId(null)}>
        <DialogContent className="bg-card border-destructive/40 max-w-sm">
          <DialogHeader><DialogTitle className="font-display font-bold text-destructive flex items-center gap-2"><AlertTriangle className="h-5 w-5" /> Remove from Leaderboard</DialogTitle></DialogHeader>
          <div className="space-y-4 pt-2">
            {lbRemoveUserId !== null && (() => {
              const entry = adminLeaderboard?.find(e => e.user.id === lbRemoveUserId);
              return (
                <div className="bg-destructive/10 border border-destructive/30 rounded p-3 space-y-1">
                  <p className="font-bold font-display uppercase text-sm">{entry?.user.inGameName || entry?.user.username}</p>
                  <p className="text-xs text-muted-foreground">UID: {entry?.user.freeFireUid || "N/A"} · {entry?.matchesPlayed} matches</p>
                </div>
              );
            })()}
            <p className="text-sm text-muted-foreground">This will delete all leaderboard entries for this player and reset their stats (matches, earnings, rank). This cannot be undone.</p>
            <div className="flex gap-3">
              <Button variant="outline" className="flex-1 border-border/50" onClick={() => setLbRemoveUserId(null)}>Cancel</Button>
              <Button disabled={isRemovingLb} onClick={() => lbRemoveUserId !== null && removeFromLb(lbRemoveUserId, {
                onSuccess: () => { toast({ title: "Player removed from leaderboard" }); setLbRemoveUserId(null); },
                onError: () => toast({ title: "Failed to remove player", variant: "destructive" }),
              })} className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground font-bold font-bold">
                {isRemovingLb ? "Removing..." : "Remove"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Tournament Confirmation Dialog */}
      <Dialog open={!!deleteTournament} onOpenChange={open => !open && setDeleteTournament(null)}>
        <DialogContent className="bg-card border-destructive/40 max-w-sm">
          <DialogHeader><DialogTitle className="font-display font-bold text-destructive flex items-center gap-2"><AlertTriangle className="h-5 w-5" /> Delete Tournament</DialogTitle></DialogHeader>
          <div className="space-y-4 pt-2">
            <div className="bg-destructive/10 border border-destructive/30 rounded p-3 space-y-1">
              <p className="font-bold font-display uppercase text-sm">{deleteTournament?.title}</p>
              <p className="text-xs text-muted-foreground">{deleteTournament?.filledSlots} registered players · {deleteTournament?.status?.toUpperCase()}</p>
            </div>
            <p className="text-sm text-muted-foreground">This will permanently delete the tournament and all its registrations. If it has an entry fee, verified players will be refunded automatically.</p>
            <div className="flex gap-3">
              <Button variant="outline" className="flex-1 border-border/50" onClick={() => setDeleteTournament(null)}>Cancel</Button>
              <Button
                disabled={isDeleting}
                onClick={() => deleteTournament && deleteTournamentMutate(deleteTournament.id)}
                className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground font-bold font-bold"
              >{isDeleting ? "Deleting..." : "Delete"}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Room Dialog */}
      <Dialog open={!!roomTournament} onOpenChange={open => !open && setRoomTournament(null)}>
        <DialogContent className="bg-card border-success/30 max-w-md">
          <DialogHeader><DialogTitle className="font-display font-bold text-success flex items-center gap-2"><Key className="h-4 w-4" /> Post Room Details</DialogTitle></DialogHeader>
          <p className="text-xs text-muted-foreground">For: <span className="text-foreground">{roomTournament?.title}</span></p>
          <div className="space-y-4 pt-2">
            <div className="space-y-1"><Label htmlFor="admin-field-20" className="text-xs uppercase text-muted-foreground">Room ID</Label><Input id="admin-field-20" value={roomForm.roomId} onChange={e => setRoomForm(f => ({ ...f, roomId: e.target.value }))} placeholder="e.g. 1234567" className="bg-background/50 border-border/50 text-lg tracking-widest" /></div>
            <div className="space-y-1"><Label htmlFor="admin-field-21" className="text-xs uppercase text-muted-foreground">Room Password</Label><Input id="admin-field-21" value={roomForm.roomPassword} onChange={e => setRoomForm(f => ({ ...f, roomPassword: e.target.value }))} placeholder="e.g. ff2024" className="bg-background/50 border-border/50 text-lg tracking-widest" /></div>
            <div className="space-y-1">
              <Label htmlFor="admin-field-22" className="text-xs uppercase text-muted-foreground flex items-center gap-1"><IndianRupee className="h-3 w-3" /> Per Kill Prize (₹)</Label>
              <Input id="admin-field-22" type="number" min="0" value={roomForm.perKillPrize} onChange={e => setRoomForm(f => ({ ...f, perKillPrize: e.target.value }))} placeholder="0 = no kill bonus" className="bg-background/50 border-success/30 text-lg" />
              <p className="text-xs text-muted-foreground">Players earn this amount per kill in this match.</p>
            </div>
            <p className="text-xs text-muted-foreground">Only verified players will see Room ID & Password 15 mins before start.</p>
            <div className="flex gap-3 pt-2">
              <Button variant="outline" className="flex-1 border-border/50" onClick={() => setRoomTournament(null)}>Cancel</Button>
              <Button onClick={handleRoomSave} disabled={isPostingRoom || !roomForm.roomId || !roomForm.roomPassword} className="flex-1 bg-secondary hover:bg-success/90 text-secondary-foreground font-bold font-bold">{isPostingRoom ? "Saving..." : "Post Room"}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Players Dialog */}
      <Dialog open={!!playersTournament} onOpenChange={open => !open && setPlayersTournament(null)}>
        <DialogContent className="bg-card border-blue-500/30 max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-display font-bold text-blue-400 flex items-center gap-2"><Eye className="h-5 w-5" /> Tournament Players</DialogTitle>
            <p className="text-xs text-muted-foreground mt-1">{playersTournament?.title} · {playersTournament?.filledSlots}/{playersTournament?.maxSlots} slots filled</p>
          </DialogHeader>
          {playersError ? <ErrorState error={playersErr} title="Players could not be loaded" onRetry={() => refetchPlayers()} />
          : playersLoading ? (
            <div className="space-y-3 pt-4">{[1,2,3].map(i => <div key={i} className="h-14 bg-border/20 rounded animate-pulse" />)}</div>
          ) : !tournamentPlayers?.length ? (
            <p className="text-center text-muted-foreground py-10">No players registered yet.</p>
          ) : (
            <div className="overflow-x-auto pt-2">
              <Table className="text-sm">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Player / IGN</TableHead>
                    <TableHead scope="col">UID</TableHead>
                    <TableHead scope="col">Team Members</TableHead>
                    <TableHead scope="col">Txn ID</TableHead>
                    <TableHead scope="col">Status</TableHead>
                    <TableHead scope="col" className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tournamentPlayers.map(reg => {
                    const selfEntry = (reg.teamMembers as any[])?.find((m: any) => m.self);
                    const teammates = (reg.teamMembers as any[])?.filter((m: any) => !m.self) ?? [];
                    const playingUid = selfEntry?.uid || reg.user?.freeFireUid;
                    const playingIgn = selfEntry?.name || reg.user?.inGameName;
                    return (
                    <TableRow key={reg.id} className={reg.paymentStatus === "rejected" ? "opacity-40" : ""}>
                      <TableCell>
                        <span className="block font-bold">{reg.user?.inGameName ?? `User #${reg.userId}`}</span>
                        <span className="text-xs text-muted-foreground">{reg.user?.email}</span>
                      </TableCell>
                      <TableCell>
                        <div className="text-xs">
                          <div className="font-bold text-success">{playingIgn}</div>
                          <div className="text-muted-foreground">{playingUid}</div>
                          {selfEntry && playingUid !== reg.user?.freeFireUid && (
                            <div className="text-warning text-[10px]">↑ playing UID</div>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        {teammates.length > 0 ? (
                          <div className="space-y-0.5">
                            {teammates.map((m: any, i: number) => (
                              <div key={i} className="text-xs text-muted-foreground">{m.name} <span className="text-foreground/50">({m.uid})</span></div>
                            ))}
                          </div>
                        ) : <span className="text-xs text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{reg.transactionId || '—'}</TableCell>
                      <TableCell>
                        <span className={`text-xs px-2 py-0.5 border rounded ${payStatusColor[reg.paymentStatus] || "text-muted-foreground border-border"} border-current/30`}>
                          {reg.paymentStatus.toUpperCase()}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        {reg.paymentStatus !== "rejected" && (
                          <Button size="sm" variant="outline" className="h-7 px-2 text-xs border-destructive/50 text-destructive hover:bg-destructive/10"
                            onClick={() => { setKickDialog({ reg, tournamentId: playersTournament!.id }); setKickReason(""); }}>
                            <UserX className="h-3 w-3 mr-1" /> Kick
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Player Detail & Wallet Adjustment Dialog */}
      <Dialog open={!!playerDetailUser} onOpenChange={open => !open && setPlayerDetailUser(null)}>
        <DialogContent className="bg-card border-primary/30 max-w-lg">
          <DialogHeader><DialogTitle className="font-display font-bold text-primary-text flex items-center gap-2"><Eye className="h-5 w-5" /> Player Details</DialogTitle></DialogHeader>
          {playerDetailUser && (
            <div className="space-y-5 pt-1">
              {/* Profile info */}
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="bg-background/40 border border-border/30 rounded p-3 col-span-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-bold text-lg text-foreground">{playerDetailUser.inGameName}</p>
                      <p className="text-xs text-muted-foreground">{playerDetailUser.email}</p>
                    </div>
                    <span className={`text-xs px-2 py-1 border rounded ${playerDetailUser.isBanned ? "text-destructive border-destructive/40" : "text-success border-success/40"}`}>
                      {playerDetailUser.isBanned ? "BANNED" : "ACTIVE"}
                    </span>
                  </div>
                </div>
                <div className="bg-background/40 border border-border/30 rounded p-3">
                  <p className="text-xs text-muted-foreground uppercase mb-1">Free Fire UID</p>
                  <p className="font-bold text-primary-text">{playerDetailUser.freeFireUid}</p>
                </div>
                <div className="bg-background/40 border border-border/30 rounded p-3">
                  <p className="text-xs text-muted-foreground uppercase mb-1">WhatsApp</p>
                  <p className="font-bold">{playerDetailUser.whatsappNumber || "—"}</p>
                </div>
                <div className="bg-background/40 border border-border/30 rounded p-3">
                  <p className="text-xs text-muted-foreground uppercase mb-1">Wallet Balance</p>
                  <p className="font-bold text-success text-lg">₹{playerDetailUser.walletBalance}</p>
                </div>
                <div className="bg-background/40 border border-border/30 rounded p-3">
                  <p className="text-xs text-muted-foreground uppercase mb-1">Total Earnings</p>
                  <p className="font-bold text-primary-text text-lg">₹{playerDetailUser.totalEarnings}</p>
                </div>
                <div className="bg-background/40 border border-border/30 rounded p-3">
                  <p className="text-xs text-muted-foreground uppercase mb-1">Matches Played</p>
                  <p className="font-bold text-xl">{playerDetailUser.matchesPlayed}</p>
                </div>
                <div className="bg-background/40 border border-border/30 rounded p-3">
                  <p className="text-xs text-muted-foreground uppercase mb-1">Joined</p>
                  <p className="font-bold">{format(new Date(playerDetailUser.createdAt), "MMM d, yyyy")}</p>
                </div>
              </div>

              {/* Wallet Adjustment */}
              <div className="border border-success/30 rounded-lg p-4 space-y-3 bg-success/5">
                <p className="font-display font-bold text-sm text-success flex items-center gap-2"><IndianRupee className="h-4 w-4" /> Wallet Adjustment</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2">
                    <Label htmlFor="admin-field-23" className="text-xs uppercase text-muted-foreground">Amount (₹)</Label>
                    <Input id="admin-field-23"
                      type="number" min="1" step="1"
                      value={walletAdjust.amount}
                      onChange={e => setWalletAdjust(w => ({ ...w, amount: e.target.value }))}
                      placeholder="Enter amount..."
                      className="bg-background/50 border-border/50 mt-1"
                    />
                  </div>
                  <div className="col-span-2">
                    <Label htmlFor="admin-field-24" className="text-xs uppercase text-muted-foreground">Reason</Label>
                    <Input id="admin-field-24"
                      value={walletAdjust.reason}
                      onChange={e => setWalletAdjust(w => ({ ...w, reason: e.target.value }))}
                      placeholder="e.g. Prize bonus, correction..."
                      className="bg-background/50 border-border/50 mt-1"
                    />
                  </div>
                </div>
                <div className="flex gap-3">
                  <Button
                    disabled={isAdjustingWallet || !walletAdjust.amount}
                    className="flex-1 bg-secondary hover:bg-success/90 text-secondary-foreground font-bold font-bold text-xs h-9"
                    onClick={() => handleAdjustWallet("credit")}
                  >
                    <Plus className="h-3 w-3 mr-1" /> Add Money
                  </Button>
                  <Button
                    disabled={isAdjustingWallet || !walletAdjust.amount}
                    variant="outline"
                    className="flex-1 border-destructive/50 text-destructive hover:bg-destructive/10 font-bold font-bold text-xs h-9"
                    onClick={() => handleAdjustWallet("debit")}
                  >
                    <XCircle className="h-3 w-3 mr-1" /> Deduct Money
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Kick Confirm Dialog */}
      <Dialog open={!!kickDialog} onOpenChange={open => !open && setKickDialog(null)}>
        <DialogContent className="bg-card border-destructive/30 max-w-md">
          <DialogHeader><DialogTitle className="font-display font-bold text-destructive flex items-center gap-2"><UserX className="h-5 w-5" /> Disqualify Player</DialogTitle></DialogHeader>
          <div className="space-y-4 pt-2">
            <div className="bg-destructive/10 border border-destructive/30 rounded p-3 text-sm">
              <p className="font-bold text-foreground">{kickDialog?.reg.user?.inGameName}</p>
              <p className="text-xs text-muted-foreground">UID: {kickDialog?.reg.user?.freeFireUid}</p>
            </div>
            <p className="text-sm text-muted-foreground">This will remove the player from the tournament. If they paid an entry fee, it will be refunded to their wallet.</p>
            <div className="space-y-1">
              <Label htmlFor="admin-field-25" className="text-xs uppercase text-muted-foreground">Reason (optional)</Label>
              <Input id="admin-field-25" value={kickReason} onChange={e => setKickReason(e.target.value)} placeholder="e.g. Hacking, cheating, no-show..." className="bg-background/50 border-border/50" />
            </div>
            <div className="flex gap-3 pt-2">
              <Button variant="outline" className="flex-1 border-border/50" onClick={() => setKickDialog(null)}>Cancel</Button>
              <Button onClick={handleKick} disabled={isKicking} className="flex-1 bg-destructive hover:bg-destructive/90 text-white font-bold font-bold">
                {isKicking ? "Disqualifying..." : "Confirm Kick"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog request={confirm} pending={pendingRows.size > 0 || isAdjustingWallet || isPostingLeaderboard || isUpdatingConfig} onClose={() => setConfirm(null)} />
    </div>
  );
}
