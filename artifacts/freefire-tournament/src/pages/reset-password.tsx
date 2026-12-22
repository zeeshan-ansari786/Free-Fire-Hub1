import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SuccessNote, DisabledReason } from "@/components/query-state";
import { resetPassword, isFeatureUnavailable } from "@/lib/api-extras";
import { errorMessage, passwordIssues } from "@/lib/product";

export default function ResetPassword() {
  const [, setLocation] = useLocation();
  const params = new URLSearchParams(window.location.search);
  const tokenParam = params.get("token") ?? "";
  const [email, setEmail] = useState(params.get("email") ?? (tokenParam.includes("|") ? tokenParam.split("|")[0] : ""));
  const [otp, setOtp] = useState(tokenParam.includes("|") ? tokenParam.split("|")[1] ?? "" : /^\d{6}$/.test(tokenParam) ? tokenParam : "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError("Enter your account email."); return; }
    if (!/^\d{6}$/.test(otp.trim())) { setError("Enter the 6-digit code from your email."); return; }
    const issues = passwordIssues(password);
    if (issues.length) { setError(`Password needs ${issues.join(", ")}.`); return; }
    if (password !== confirm) { setError("Passwords do not match."); return; }
    setError(null); setPending(true);
    try {
      await resetPassword(email.trim(), otp.trim(), password);
      setDone(true);
    } catch (err) {
      if (isFeatureUnavailable(err)) setError("Password reset is not available yet. Please contact support.");
      else setError(errorMessage(err, "This reset code is invalid or has expired. Request a new one."));
    } finally { setPending(false); }
  };

  return (
    <div className="mx-auto max-w-md py-10">
      <Card className="bg-card/60 border-primary/20">
        <CardHeader>
          <CardTitle className="font-display text-2xl font-bold">Reset password</CardTitle>
          <CardDescription>Enter the 6-digit code sent to your email and choose a new password (at least 8 characters, a letter and a number).</CardDescription>
        </CardHeader>
        <CardContent>
          {done ? (
            <div className="space-y-4">
              <SuccessNote>Your password has been reset. Log in with the new password.</SuccessNote>
              <Button type="button" className="min-h-11 w-full" onClick={() => setLocation("/login")}>Go to login</Button>
            </div>
          ) : (
            <form onSubmit={submit} noValidate className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="reset-email">Email</Label>
                <Input id="reset-email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="reset-otp">6-digit reset code</Label>
                <Input id="reset-otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} placeholder="123456" className="font-mono tracking-[0.3em]" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="reset-password">New password</Label>
                <Input id="reset-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="reset-confirm">Confirm new password</Label>
                <Input id="reset-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
                  aria-invalid={!!error} aria-describedby={error ? "reset-error" : undefined} />
              </div>
              {error && <p id="reset-error" role="alert" className="text-sm text-destructive">{error}</p>}
              <Button type="submit" disabled={pending} className="min-h-11 w-full">{pending ? "Resetting…" : "Reset password"}</Button>
              <p className="text-center text-sm text-muted-foreground">No code? <Link href="/forgot-password" className="text-primary-text underline">Request a new one</Link></p>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
