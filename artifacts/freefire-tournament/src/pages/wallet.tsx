import { useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Wallet, ArrowDownCircle, ArrowUpCircle, Clock, CheckCircle, XCircle, QrCode, Info, Copy, ChevronLeft, ScanLine } from "lucide-react";
import { format } from "date-fns";
import { customFetch, getGetMeQueryKey } from "@workspace/api-client-react";
import { ConfirmDialog, DisabledReason, EmptyState, ErrorState, PaginationControls, type ConfirmRequest } from "@/components/query-state";
import { fetchPaymentConfig } from "@/lib/api-extras";
import { depositAvailability, errorMessage, formatMoney, isValidUpiId, newIdempotencyKey, paginate, validateAmount, withdrawalAvailability } from "@/lib/product";

type Transaction = { id: number; type: string; amount: number; status: string; description: string; createdAt: string };
const PAGE_SIZE = 15;

function statusBadge(status: string) {
  if (status === "completed" || status === "approved") return <span className="inline-flex items-center gap-1 font-mono text-xs text-success"><CheckCircle className="h-3.5 w-3.5" aria-hidden /> {status}</span>;
  if (status === "pending") return <span className="inline-flex items-center gap-1 font-mono text-xs text-warning"><Clock className="h-3.5 w-3.5" aria-hidden /> pending review</span>;
  return <span className="inline-flex items-center gap-1 font-mono text-xs text-destructive"><XCircle className="h-3.5 w-3.5" aria-hidden /> {status}</span>;
}

export default function WalletPage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [depositStep, setDepositStep] = useState<"amount" | "payment" | null>(null);
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [depositAmount, setDepositAmount] = useState("");
  const [depositRef, setDepositRef] = useState("");
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [upiId, setUpiId] = useState("");
  const [page, setPage] = useState(1);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const depositKey = useRef(newIdempotencyKey("deposit"));
  const withdrawKey = useRef(newIdempotencyKey("withdraw"));

  const wallet = useQuery({
    queryKey: ["wallet"],
    queryFn: () => customFetch<{ walletBalance: number; transactions: Transaction[] }>("/api/wallet", { method: "GET" }),
  });
  const config = useQuery({ queryKey: ["payment-config"], queryFn: fetchPaymentConfig, staleTime: 60_000, retry: false });
  const depAvail = depositAvailability(config.data, { isError: config.isError, isLoading: config.isLoading });
  const wdAvail = withdrawalAvailability(config.data, { isError: config.isError, isLoading: config.isLoading });
  const minDeposit = config.data?.minDeposit ?? 30;
  const maxDeposit = config.data?.maxDeposit ?? undefined;
  const minWithdrawal = config.data?.minWithdrawal ?? 100;
  const maxWithdrawal = config.data?.maxWithdrawal ?? undefined;
  const balance = wallet.data?.walletBalance;

  const invalidateMoney = () => {
    qc.invalidateQueries({ queryKey: ["wallet"] });
    qc.invalidateQueries({ queryKey: getGetMeQueryKey() });
  };
  const deposit = useMutation({
    mutationFn: (data: { amount: number; transactionRef: string }) =>
      customFetch<{ message: string }>("/api/wallet/deposit", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": depositKey.current },
        body: JSON.stringify({ ...data, paymentMethod: "upi" }),
      }),
    onSuccess: () => { invalidateMoney(); depositKey.current = newIdempotencyKey("deposit"); },
  });
  const withdraw = useMutation({
    mutationFn: (data: { amount: number; upiId: string }) =>
      customFetch<{ message: string }>("/api/wallet/withdraw", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": withdrawKey.current },
        body: JSON.stringify(data),
      }),
    onSuccess: () => { invalidateMoney(); withdrawKey.current = newIdempotencyKey("withdraw"); },
  });

  const copyUpi = async () => {
    if (!depAvail.enabled || !config.data?.upiId) return;
    try {
      await navigator.clipboard.writeText(config.data.upiId);
      toast({ title: "UPI ID copied" });
    } catch {
      toast({ title: "Copy failed", description: "Long-press or select the UPI ID to copy it manually.", variant: "destructive" });
    }
  };

  const proceedToPayment = () => {
    if (!depAvail.enabled) { toast({ title: "Deposits unavailable", description: depAvail.reason, variant: "destructive" }); return; }
    const { error } = validateAmount(depositAmount, { min: minDeposit, max: maxDeposit, label: "Deposit amount" });
    if (error) { toast({ title: error, variant: "destructive" }); return; }
    setDepositStep("payment");
  };

  const handleDeposit = () => {
    const { value, error } = validateAmount(depositAmount, { min: minDeposit, max: maxDeposit, label: "Deposit amount" });
    if (error || value == null) { toast({ title: error ?? "Enter a valid amount", variant: "destructive" }); return; }
    const ref = depositRef.trim();
    if (!/^[A-Za-z0-9-]{6,40}$/.test(ref)) { toast({ title: "Enter the UTR / transaction ID from your UPI app", variant: "destructive" }); return; }
    setConfirm({
      title: "Submit deposit for verification?",
      description: `You are claiming a ${formatMoney(value)} payment to ${config.data?.upiName} (${config.data?.upiId}) with reference ${ref}. The amount is credited only after admin verification. Submitting a false reference can lead to account suspension.`,
      confirmLabel: "Submit deposit",
      onConfirm: async () => {
        try {
          const data = await deposit.mutateAsync({ amount: value, transactionRef: ref });
          toast({ title: "Deposit request submitted", description: data.message || "It will appear as pending until verified." });
          setConfirm(null); setDepositStep(null); setDepositAmount(""); setDepositRef("");
        } catch (err) {
          toast({ title: "Deposit failed", description: errorMessage(err), variant: "destructive" });
        }
      },
    });
  };

  const handleWithdraw = () => {
    if (!wdAvail.enabled) { toast({ title: "Withdrawals unavailable", description: wdAvail.reason, variant: "destructive" }); return; }
    const { value, error } = validateAmount(withdrawAmount, { min: minWithdrawal, max: maxWithdrawal, balance: balance ?? null, label: "Withdrawal amount" });
    if (error || value == null) { toast({ title: error ?? "Enter a valid amount", variant: "destructive" }); return; }
    if (!isValidUpiId(upiId)) { toast({ title: "Enter a valid UPI ID (for example name@bank)", variant: "destructive" }); return; }
    setConfirm({
      title: "Request this withdrawal?",
      description: `${formatMoney(value)} will be held from your wallet and sent to ${upiId.trim()} after admin approval. Check the UPI ID carefully — payments to a wrong ID may not be recoverable.`,
      confirmLabel: "Request withdrawal",
      onConfirm: async () => {
        try {
          const data = await withdraw.mutateAsync({ amount: value, upiId: upiId.trim() });
          toast({ title: "Withdrawal requested", description: data.message || "Track its status in transaction history." });
          setConfirm(null); setShowWithdraw(false); setWithdrawAmount(""); setUpiId("");
        } catch (err) {
          toast({ title: "Withdrawal failed", description: errorMessage(err), variant: "destructive" });
        }
      },
    });
  };

  const txns = useMemo(() => wallet.data?.transactions ?? [], [wallet.data]);
  const { items, totalPages, total, page: safePage } = paginate(txns, page, PAGE_SIZE);
  const pendingCount = txns.filter(t => t.status === "pending").length;

  return (
    <div className="mx-auto max-w-4xl space-y-8 pb-12">
      <div className="flex items-center gap-3 border-b border-primary/20 pb-4">
        <Wallet className="h-8 w-8 text-primary-text" aria-hidden />
        <div>
          <h1 className="font-display text-3xl font-black font-bold text-primary-text">Sandbox wallet</h1>
          <p className="font-mono text-sm text-muted-foreground">Staging balance and transaction history. Real-money actions are disabled.</p>
        </div>
      </div>

      {config.isError && (
        <div className="space-y-3">
          <DisabledReason>Payment configuration could not be loaded, so deposits and withdrawals are disabled. Do not send money to any UPI ID shown elsewhere.</DisabledReason>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => config.refetch()} disabled={config.isFetching}>
            {config.isFetching ? "Retrying…" : "Retry loading payment config"}
          </Button>
        </div>
      )}
      {!config.isError && !depAvail.enabled && !config.isLoading && <DisabledReason>{depAvail.reason}</DisabledReason>}
      {!config.isError && depAvail.enabled && !wdAvail.enabled && <DisabledReason>{wdAvail.reason}</DisabledReason>}

      <Card className="border-primary/30 bg-card/70">
        <CardContent className="flex flex-col items-center justify-between gap-6 p-6 sm:p-8 md:flex-row">
          <div>
            <p className="mb-1 font-mono text-sm font-bold text-muted-foreground">Current balance</p>
            {wallet.isLoading ? <div className="h-12 w-48 animate-pulse rounded bg-border/30" role="status" aria-label="Loading balance" />
              : wallet.isError ? <p className="font-display text-2xl font-bold text-destructive">Balance unavailable</p>
              : <p className="font-display text-5xl font-black text-primary-text">{formatMoney(balance)}</p>}
            {pendingCount > 0 && <p className="mt-2 font-mono text-xs text-warning">{pendingCount} transaction{pendingCount === 1 ? "" : "s"} pending review</p>}
          </div>
          {(depAvail.enabled || wdAvail.enabled) && <div className="flex flex-wrap justify-center gap-3">
            {depAvail.enabled && <Button type="button" disabled={!depAvail.enabled} onClick={() => setDepositStep("amount")} className="min-h-12 font-bold font-bold">
              <ArrowDownCircle className="mr-2 h-4 w-4" aria-hidden /> Deposit
            </Button>}
            {wdAvail.enabled && <Button type="button" variant="outline" disabled={!wdAvail.enabled || wallet.isError} onClick={() => setShowWithdraw(true)} className="min-h-12 border-primary/50 font-bold font-bold text-primary-text">
              <ArrowUpCircle className="mr-2 h-4 w-4" aria-hidden /> Withdraw
            </Button>}
          </div>}
        </CardContent>
      </Card>

      {depAvail.enabled && <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Quick deposit amounts">
        {[100, 250, 500, 1000].map(amt => (
          <Button key={amt} type="button" variant="outline" disabled={!depAvail.enabled} className="min-h-11 border-success/30 font-mono text-success"
            onClick={() => { setDepositAmount(String(amt)); setDepositStep("amount"); }}>
            +{formatMoney(amt)}
          </Button>
        ))}
      </div>}

      <Card className="border-border/50 bg-card/50">
        <CardHeader><CardTitle className="font-display text-xl font-bold text-primary-text">Transaction history</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {wallet.isLoading ? <div className="space-y-3" role="status" aria-label="Loading transactions">{[1,2,3].map(i => <div key={i} className="h-12 animate-pulse rounded bg-border/20" />)}</div>
            : wallet.isError ? <ErrorState error={wallet.error} title="Wallet could not be loaded" onRetry={() => wallet.refetch()} retrying={wallet.isFetching} />
            : txns.length === 0 ? <EmptyState title="No transactions yet" description="Deposits, entry fees, prizes and withdrawals will appear here with their status." />
            : <>
                <div className="overflow-x-auto">
                  <Table className="min-w-[560px] font-mono">
                    <caption className="sr-only">Your wallet transactions, newest first</caption>
                    <TableHeader><TableRow>
                      <TableHead scope="col">Type</TableHead><TableHead scope="col">Description</TableHead>
                      <TableHead scope="col">Amount</TableHead><TableHead scope="col">Status</TableHead><TableHead scope="col">Date</TableHead>
                    </TableRow></TableHeader>
                    <TableBody>
                      {items.map(txn => {
                        const credit = txn.type === "deposit" || txn.type === "prize" || txn.type === "refund";
                        return (
                          <TableRow key={txn.id}>
                            <TableCell className="text-xs uppercase">{txn.type.replace(/_/g, " ")}</TableCell>
                            <TableCell className="max-w-[220px] truncate text-xs text-muted-foreground" title={txn.description}>{txn.description}</TableCell>
                            <TableCell className={`font-bold ${credit ? "text-success" : "text-destructive"}`}>{credit ? "+" : "−"}{formatMoney(txn.amount)}</TableCell>
                            <TableCell>{statusBadge(txn.status)}</TableCell>
                            <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{format(new Date(txn.createdAt), "MMM d, h:mm a")}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
                <PaginationControls page={safePage} totalPages={totalPages} total={total} onPage={setPage} label="Transaction pages" />
              </>}
          <p className="text-sm text-muted-foreground">Deposit or withdrawal stuck in pending? <Link href="/support" className="text-primary-text underline">Contact support</Link> with the amount, date and UTR — never share your UPI PIN or OTP.</p>
        </CardContent>
      </Card>

      <Dialog open={depositStep !== null} onOpenChange={open => { if (!open && !deposit.isPending) { setDepositStep(null); setDepositRef(""); } }}>
        <DialogContent className="max-w-md border-success/30 bg-card">
          <DialogHeader>
            <DialogTitle className="font-display font-bold text-success">
              {depositStep === "amount" ? "Add funds" : "Scan and pay"}
            </DialogTitle>
            <DialogDescription>
              {depositStep === "amount" ? `Step 1 of 2 — amount (minimum ${formatMoney(minDeposit)}${maxDeposit ? `, maximum ${formatMoney(maxDeposit)}` : ""}).`
                : "Step 2 of 2 — pay only to the payee shown below, then enter your UTR."}
            </DialogDescription>
          </DialogHeader>
          {depositStep === "amount" && (
            <div className="space-y-5">
              <div>
                <p className="mb-2 font-mono text-xs font-bold text-muted-foreground">Quick select</p>
                <div className="grid grid-cols-4 gap-2">
                  {[100, 250, 500, 1000].map(amt => (
                    <button key={amt} type="button" aria-pressed={depositAmount === String(amt)} onClick={() => setDepositAmount(String(amt))}
                      className={`min-h-11 rounded border font-mono text-sm font-bold ${depositAmount === String(amt) ? "border-secondary bg-success/20 text-success" : "border-border/40 text-muted-foreground"}`}>
                      ₹{amt}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="deposit-amount">Amount (₹)</Label>
                <Input id="deposit-amount" type="number" inputMode="decimal" min={minDeposit} max={maxDeposit} value={depositAmount}
                  onChange={e => setDepositAmount(e.target.value)} onKeyDown={e => e.key === "Enter" && proceedToPayment()} placeholder="0" className="h-14 font-mono text-xl" />
              </div>
              <p className="flex items-start gap-2 text-sm text-muted-foreground"><Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                Deposits are credited after admin verification of your UTR. Keep your payment receipt until the status shows completed.</p>
              <Button type="button" className="min-h-12 w-full font-bold font-bold" onClick={proceedToPayment} disabled={!depAvail.enabled}>Proceed to pay</Button>
            </div>
          )}
          {depositStep === "payment" && (
            <div className="space-y-4">
              <button type="button" onClick={() => setDepositStep("amount")} className="inline-flex min-h-11 items-center gap-1 font-mono text-xs text-muted-foreground hover:text-foreground">
                <ChevronLeft className="h-4 w-4" aria-hidden /> Change amount
              </button>
              <p className="font-mono text-sm">Amount: <strong className="text-success">{formatMoney(Number(depositAmount) || null)}</strong></p>
              {!depAvail.enabled ? <DisabledReason>{depAvail.reason}</DisabledReason> : (
                <div className="flex flex-col items-center gap-3 rounded-xl border border-success/25 bg-success/5 p-4">
                  {config.data?.qrCodeUrl ? (
                    <>
                      <div className="rounded-xl bg-white p-3"><img src={config.data.qrCodeUrl} alt={`UPI QR code for ${config.data.upiName}`} className="h-48 w-48 object-contain" width={192} height={192} /></div>
                      <p className="text-center font-mono text-xs text-muted-foreground">Scan with any UPI app. Verify the payee name matches before paying.</p>
                    </>
                  ) : (
                    <div className="space-y-2 py-4 text-center">
                      <QrCode className="mx-auto h-14 w-14 text-muted-foreground/40" aria-hidden />
                      <p className="font-mono text-sm text-muted-foreground">No QR code configured — pay using the UPI ID below.</p>
                    </div>
                  )}
                  <div className="w-full rounded-lg border border-border/40 bg-background/50 px-4 py-2">
                    <p className="font-mono text-[11px] font-bold text-muted-foreground">Payee</p>
                    <p className="font-bold">{config.data?.upiName}</p>
                    <div className="flex items-center justify-between gap-3">
                      <p className="min-w-0 truncate font-mono text-sm font-bold">{config.data?.upiId}</p>
                      <Button type="button" size="sm" variant="ghost" className="min-h-11 shrink-0 text-success" onClick={copyUpi} aria-label="Copy UPI ID">
                        <Copy className="mr-1 h-4 w-4" aria-hidden /> Copy
                      </Button>
                    </div>
                  </div>
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="deposit-utr">Transaction ID / UTR</Label>
                <Input id="deposit-utr" value={depositRef} onChange={e => setDepositRef(e.target.value)} placeholder="UTR from your UPI app" className="h-12 font-mono" autoComplete="off" />
                <p className="font-mono text-xs text-muted-foreground">Find it in your UPI app under transaction history for this payment.</p>
              </div>
              <Button type="button" onClick={handleDeposit} disabled={deposit.isPending || !depositRef.trim() || !depAvail.enabled} className="min-h-12 w-full font-bold font-bold">
                <ScanLine className="mr-2 h-4 w-4" aria-hidden /> {deposit.isPending ? "Submitting…" : "Submit for verification"}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={showWithdraw} onOpenChange={open => { if (!withdraw.isPending) setShowWithdraw(open); }}>
        <DialogContent className="max-w-md border-primary/30 bg-card">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display font-bold text-primary-text">
              <ArrowUpCircle className="h-5 w-5" aria-hidden /> Withdraw funds
            </DialogTitle>
            <DialogDescription>Minimum {formatMoney(minWithdrawal)}. The amount is held from your balance and paid after admin approval; rejected requests are refunded to the wallet.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {!wdAvail.enabled && <DisabledReason>{wdAvail.reason}</DisabledReason>}
            <p className="font-mono text-sm text-muted-foreground">Available balance: <strong className="text-foreground">{formatMoney(balance)}</strong></p>
            <div className="space-y-2">
              <Label htmlFor="withdraw-amount">Amount (₹)</Label>
              <Input id="withdraw-amount" type="number" inputMode="decimal" min={minWithdrawal} value={withdrawAmount} onChange={e => setWithdrawAmount(e.target.value)} placeholder="Enter amount" className="font-mono text-lg" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="withdraw-upi">Your UPI ID</Label>
              <Input id="withdraw-upi" value={upiId} onChange={e => setUpiId(e.target.value)} placeholder="yourname@bank" className="font-mono" autoComplete="off" />
            </div>
            <Button type="button" onClick={handleWithdraw} disabled={withdraw.isPending || !withdrawAmount || !upiId || !wdAvail.enabled} className="min-h-12 w-full font-bold font-bold">
              {withdraw.isPending ? "Processing…" : "Review withdrawal"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog request={confirm} pending={deposit.isPending || withdraw.isPending} onClose={() => setConfirm(null)} />
    </div>
  );
}
