import { useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { HeadphonesIcon, Instagram, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DisabledReason, ErrorState, LoadingState, SuccessNote } from "@/components/query-state";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { createSupportTicket, fetchSupportConfig, isFeatureUnavailable } from "@/lib/api-extras";
import { errorMessage } from "@/lib/product";

const FAQS: Array<[string, string]> = [
  ["When do I get the room ID and password?", "For verified/free registrations, room details appear on the tournament page and in My Matches 15 minutes before start, and stay visible until 30 minutes after start. They are never shown to unregistered players."],
  ["My deposit is pending. What should I do?", "Keep your UPI receipt and UTR. Deposits are credited after admin verification. If it stays pending, contact support with the amount, date and UTR — never share your UPI PIN or OTP."],
  ["Can I cancel a registration?", "Use Cancel registration on the tournament page or My Matches before the tournament starts, when cancellation is available. Any entry-fee refund follows that tournament's refund policy."],
  ["What if my UID was wrong?", "Contact support before the room opens with your registered UID, correct UID and IGN. Joining with an unregistered UID can lead to removal."],
  ["How are points calculated?", "Placement points are 12/8/6/4/2/1 for 1st/2nd/3rd/4th–6th/7th–10th/11th–15th, plus 1 point per kill. The breakdown is shown with final results."],
  ["How do I dispute a result?", "Open the tournament page and use Report a problem / dispute with UIDs and evidence links, or raise a ticket below. Include screenshots or video where possible."],
];

export default function Support() {
  const { user } = useAuth();
  const { toast } = useToast();
  const config = useQuery({ queryKey: ["support-config"], queryFn: fetchSupportConfig, staleTime: 60_000, retry: false });
  const [category, setCategory] = useState("tournament");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [ticketDone, setTicketDone] = useState<string | null>(null);

  const instagram = config.data?.instagram?.trim().replace(/^@/, "") || null;
  const whatsapp = config.data?.whatsapp?.replace(/\D/g, "") || null;
  const validInstagram = instagram && /^[a-zA-Z0-9._]{1,30}$/.test(instagram) ? instagram : null;
  const validWhatsapp = whatsapp && /^\d{10,15}$/.test(whatsapp) ? whatsapp : null;

  const ticket = useMutation({
    mutationFn: () => createSupportTicket({ category, subject: subject.trim(), message: message.trim() }),
    onSuccess: (data) => {
      setTicketDone(data.ticketId ? `Ticket #${data.ticketId} created. Keep this number for follow-up.` : "Your support request was submitted.");
      setSubject(""); setMessage("");
    },
    onError: (err) => toast({
      title: "Ticket could not be created",
      description: isFeatureUnavailable(err)
        ? "Support tickets are not available yet. Use a configured contact channel above, if shown."
        : errorMessage(err),
      variant: "destructive",
    }),
  });

  return (
    <div className="mx-auto max-w-3xl space-y-10 pb-12">
      <div className="space-y-3 text-center">
        <HeadphonesIcon className="mx-auto h-10 w-10 text-primary-text" aria-hidden />
        <h1 className="font-display text-4xl font-bold font-bold">Support</h1>
        <p className="text-muted-foreground">Tournament, room, wallet and account help. Include your username, UID and tournament name so support can find your case fast.</p>
        <p className="font-mono text-sm text-yellow-300">Support will never ask for your password, OTP or UPI PIN.</p>
      </div>

      <section aria-labelledby="contact-heading" className="space-y-4">
        <h2 id="contact-heading" className="font-display text-xl font-bold font-bold">Contact channels</h2>
        {config.isLoading ? <LoadingState label="Loading contact channels…" />
          : config.isError ? (
            <div className="space-y-3">
              <ErrorState error={config.error} title="Contact channels unavailable" onRetry={() => config.refetch()} retrying={config.isFetching} />
              <DisabledReason>Contact details could not be verified, so no WhatsApp or Instagram link is shown. Do not trust contact details from screenshots or third parties.</DisabledReason>
            </div>
          ) : !validWhatsapp && !validInstagram ? (
            <DisabledReason>No support contact channel is configured yet. Use the help topics below, and check back later.</DisabledReason>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {validWhatsapp && (
                <a href={`https://wa.me/${validWhatsapp}?text=${encodeURIComponent("Hi, I need help with FREARENA.")}`}
                  target="_blank" rel="noopener noreferrer"
                  className="flex min-h-11 items-center gap-4 rounded-xl border border-border bg-card/60 p-5 transition-colors hover:border-success/60">
                  <MessageCircle className="h-8 w-8 shrink-0 text-success" aria-hidden />
                  <span><span className="block font-display text-lg font-bold font-bold">WhatsApp</span>
                  <span className="block font-mono text-sm text-muted-foreground">+{validWhatsapp}</span></span>
                </a>
              )}
              {validInstagram && (
                <a href={`https://instagram.com/${validInstagram}`} target="_blank" rel="noopener noreferrer"
                  className="flex min-h-11 items-center gap-4 rounded-xl border border-border bg-card/60 p-5 transition-colors hover:border-primary/60">
                  <Instagram className="h-8 w-8 shrink-0 text-primary-text" aria-hidden />
                  <span><span className="block font-display text-lg font-bold font-bold">Instagram</span>
                  <span className="block font-mono text-sm text-muted-foreground">@{validInstagram}</span></span>
                </a>
              )}
            </div>
          )}
      </section>

      <section aria-labelledby="ticket-heading">
        <Card className="border-primary/20 bg-card/60">
          <CardHeader><CardTitle id="ticket-heading" className="font-display text-lg font-bold">Raise a support ticket</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {ticketDone && <SuccessNote>{ticketDone}</SuccessNote>}
            {!user ? (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">Log in so the ticket is linked to your account, wallet and registrations.</p>
                <Button asChild className="min-h-11"><Link href={`/login?returnTo=${encodeURIComponent("/support")}`}>Log in to raise a ticket</Link></Button>
              </div>
            ) : (
              <form className="space-y-4" onSubmit={e => {
                e.preventDefault();
                if (subject.trim().length < 4) { toast({ title: "Add a short subject", variant: "destructive" }); return; }
                if (message.trim().length < 10) { toast({ title: "Describe the issue in a little more detail", variant: "destructive" }); return; }
                ticket.mutate();
              }}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="ticket-category">Category</Label>
                    <Select value={category} onValueChange={setCategory}>
                      <SelectTrigger id="ticket-category" className="min-h-11"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="tournament">Tournament / room</SelectItem>
                        <SelectItem value="payment">Wallet / payment</SelectItem>
                        <SelectItem value="account">Account</SelectItem>
                        <SelectItem value="dispute">Result dispute</SelectItem>
                        <SelectItem value="general">Other</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="ticket-subject">Subject</Label>
                    <Input id="ticket-subject" value={subject} onChange={e => setSubject(e.target.value)} maxLength={120} placeholder="e.g. Deposit pending, UTR 123…" className="min-h-11" />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ticket-message">Details</Label>
                  <textarea id="ticket-message" value={message} onChange={e => setMessage(e.target.value)} rows={5} maxLength={2000}
                    className="w-full rounded-md border border-input bg-background/50 px-3 py-2 text-sm"
                    placeholder="Username, UID, tournament, amount/UTR if payment-related, and what happened. Evidence links welcome." />
                </div>
                <Button type="submit" disabled={ticket.isPending} className="min-h-11">{ticket.isPending ? "Submitting…" : "Submit ticket"}</Button>
              </form>
            )}
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="faq-heading" className="space-y-4">
        <h2 id="faq-heading" className="font-display text-xl font-bold font-bold">Common questions</h2>
        <div className="space-y-3">
          {FAQS.map(([q, a]) => (
            <details key={q} className="rounded-xl border border-border/60 bg-card/50 px-5 py-4">
              <summary className="flex min-h-11 cursor-pointer items-center font-display font-bold tracking-wide">{q}</summary>
              <p className="pb-2 pt-1 text-sm text-muted-foreground">{a}</p>
            </details>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">
          Looking for a squad? <Link href="/looking-for-team" className="text-primary-text underline">Open looking-for-team</Link>.
          Account details wrong? <Link href="/account" className="text-primary-text underline">Open account settings</Link>.
        </p>
      </section>
    </div>
  );
}
