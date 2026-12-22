import { useState } from "react";
import { Link } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SuccessNote } from "@/components/query-state";
import { forgotPassword, isFeatureUnavailable } from "@/lib/api-extras";
import { errorMessage, isValidEmail } from "@/lib/product";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidEmail(email)) { setError("Enter a valid email address."); return; }
    setError(null); setPending(true);
    try {
      await forgotPassword(email.trim());
      setSent(true);
    } catch (err) {
      if (isFeatureUnavailable(err)) setError("Password reset is not available yet. Please contact support to recover your account.");
      else setError(errorMessage(err, "Could not send the reset code. Please try again."));
    } finally { setPending(false); }
  };

  return (
    <div className="mx-auto max-w-md py-10">
      <Card className="bg-card/60 border-primary/20">
        <CardHeader>
          <CardTitle className="font-display text-2xl font-bold">Forgot password</CardTitle>
          <CardDescription>Enter your account email. If an account exists for it, we will send a 6-digit password-reset code.</CardDescription>
        </CardHeader>
        <CardContent>
          {sent ? (
            <div className="space-y-4">
              <SuccessNote>If an account exists for <strong>{email}</strong>, a reset code is on its way. Check your inbox and spam folder, then enter it on the reset page.</SuccessNote>
              <Button asChild className="min-h-11 w-full"><Link href={`/reset-password?email=${encodeURIComponent(email)}`}>Enter reset code</Link></Button>
            </div>
          ) : (
            <form onSubmit={submit} noValidate className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="forgot-email">Email</Label>
                <Input id="forgot-email" type="email" autoComplete="email" inputMode="email" value={email}
                  onChange={(e) => setEmail(e.target.value)} aria-invalid={!!error} aria-describedby={error ? "forgot-error" : undefined} placeholder="you@example.com" />
              </div>
              {error && <p id="forgot-error" role="alert" className="text-sm text-destructive">{error}</p>}
              <Button type="submit" disabled={pending} className="min-h-11 w-full">{pending ? "Sending…" : "Send reset code"}</Button>
              <p className="text-center text-sm text-muted-foreground">Remembered it? <Link href="/login" className="text-primary-text underline">Log in</Link></p>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
