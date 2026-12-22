import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMeQueryKey } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DisabledReason, SuccessNote } from "@/components/query-state";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { changePassword, isFeatureUnavailable, updateProfile } from "@/lib/api-extras";
import { errorMessage, isValidUid, isValidWhatsapp, passwordIssues } from "@/lib/product";

export default function AccountSettings() {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [ign, setIgn] = useState(user?.inGameName ?? "");
  const [uid, setUid] = useState(user?.freeFireUid ?? "");
  const [whatsapp, setWhatsapp] = useState(user?.whatsappNumber ?? "");
  const [profilePending, setProfilePending] = useState(false);
  const [profileUnavailable, setProfileUnavailable] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [pwPending, setPwPending] = useState(false);
  const [pwDone, setPwDone] = useState(false);
  const [pwUnavailable, setPwUnavailable] = useState(false);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ign.trim().length < 2) { toast({ title: "Enter your in-game name", variant: "destructive" }); return; }
    if (!isValidUid(uid)) { toast({ title: "Enter a valid numeric Free Fire UID", variant: "destructive" }); return; }
    if (whatsapp && !isValidWhatsapp(whatsapp)) { toast({ title: "Enter a valid WhatsApp number with country code", variant: "destructive" }); return; }
    setProfilePending(true);
    try {
      await updateProfile({ inGameName: ign.trim(), whatsappNumber: whatsapp.replace(/[\s+-]/g, "") });
      toast({ title: "Profile updated" });
      qc.invalidateQueries({ queryKey: getGetMeQueryKey() });
    } catch (err) {
      if (isFeatureUnavailable(err)) { setProfileUnavailable(true); toast({ title: "Profile editing is not available yet", variant: "destructive" }); }
      else toast({ title: "Could not update profile", description: errorMessage(err), variant: "destructive" });
    } finally { setProfilePending(false); }
  };

  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const issues = passwordIssues(next);
    if (!current) { toast({ title: "Enter your current password", variant: "destructive" }); return; }
    if (issues.length) { toast({ title: `New password needs ${issues.join(", ")}`, variant: "destructive" }); return; }
    if (next !== confirmPw) { toast({ title: "New passwords do not match", variant: "destructive" }); return; }
    setPwPending(true);
    try {
      await changePassword(current, next);
      setPwDone(true); setCurrent(""); setNext(""); setConfirmPw("");
    } catch (err) {
      if (isFeatureUnavailable(err)) { setPwUnavailable(true); toast({ title: "Password change is not available yet", variant: "destructive" }); }
      else toast({ title: "Could not change password", description: errorMessage(err), variant: "destructive" });
    } finally { setPwPending(false); }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-8 pb-12">
      <div>
        <h1 className="font-display text-3xl font-black font-bold">Account settings</h1>
        <p className="mt-2 text-sm text-muted-foreground">Signed in as {user?.username} ({user?.email}). Email changes require support verification.</p>
      </div>

      <Card className="bg-card/60 border-primary/20">
        <CardHeader><CardTitle className="font-display font-bold text-lg">Player profile</CardTitle>
          <CardDescription>Your IGN and UID are used for tournament registration and room entry checks. Keep them exact.</CardDescription></CardHeader>
        <CardContent>
          {profileUnavailable && <div className="mb-4"><DisabledReason>Profile editing is not available yet on this server. Your current details stay as shown; contact support for corrections.</DisabledReason></div>}
          <form onSubmit={saveProfile} className="space-y-4">
            <div className="space-y-2"><Label htmlFor="acc-ign">In-game name (IGN)</Label><Input id="acc-ign" value={ign} onChange={(e) => setIgn(e.target.value)} autoComplete="nickname" maxLength={40} /></div>
            <div className="space-y-2"><Label htmlFor="acc-uid">Free Fire UID</Label><Input id="acc-uid" value={uid} readOnly aria-readonly="true" className="opacity-70" /><p className="text-xs text-muted-foreground">UID changes need support verification so tournament history stays linked to the right player.</p></div>
            <div className="space-y-2"><Label htmlFor="acc-wa">WhatsApp number (with country code)</Label><Input id="acc-wa" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} inputMode="tel" autoComplete="tel" /></div>
            <Button type="submit" disabled={profilePending || profileUnavailable} className="min-h-11">{profilePending ? "Saving…" : "Save profile"}</Button>
          </form>
        </CardContent>
      </Card>

      <Card className="bg-card/60 border-primary/20">
        <CardHeader><CardTitle className="font-display font-bold text-lg">Password</CardTitle>
          <CardDescription>Use at least 8 characters with a letter and a number. Never share your password or OTP.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          {pwDone && <SuccessNote>Password changed. Use the new password next time you log in.</SuccessNote>}
          {pwUnavailable && <DisabledReason>Password change is not available yet. Use <Link href="/forgot-password" className="underline">forgot password</Link> or contact support.</DisabledReason>}
          <form onSubmit={savePassword} className="space-y-4">
            <div className="space-y-2"><Label htmlFor="acc-current">Current password</Label><Input id="acc-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="acc-next">New password</Label><Input id="acc-next" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="acc-confirm">Confirm new password</Label><Input id="acc-confirm" type="password" autoComplete="new-password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} /></div>
            <Button type="submit" disabled={pwPending || pwUnavailable} className="min-h-11">{pwPending ? "Changing…" : "Change password"}</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
