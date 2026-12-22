import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useRegister, getGetMeQueryKey } from "@workspace/api-client-react";
import type { ApiError, ErrorResponse } from "@workspace/api-client-react";
import { safeReturnUrl } from "@/lib/product";
import { useLocation, Link } from "wouter";
import { Card, CardContent, CardHeader, CardDescription } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { UserPlus, Eye, EyeOff } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";

const registerSchema = z.object({
  username: z.string().min(3, "Username must be at least 3 characters").max(30, "Username must be under 30 characters"),
  email: z.string().email("Please enter a valid email"),
  password: z.string().min(8, "Password must be at least 8 characters").regex(/[A-Za-z]/, "Password needs a letter").regex(/\d/, "Password needs a number"),
  freeFireUid: z.string().regex(/^\d{5,20}$/, "Enter your numeric Free Fire UID (5-20 digits)"),
  inGameName: z.string().trim().min(2, "In-game name must be at least 2 characters").max(40),
  whatsappNumber: z.string().regex(/^[+\s-]*\d[\d\s-]{9,17}$/, "Enter WhatsApp number with country code"),
  confirmPassword: z.string(),
  acceptRules: z.boolean().refine(v => v, "Please confirm you accept the fair-play and refund rules"),
});

export default function Register() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { mutate: register, isPending } = useRegister();
  const [showPassword, setShowPassword] = useState(false);
  const returnTo = safeReturnUrl(new URLSearchParams(window.location.search).get("returnTo"));

  const form = useForm<z.infer<typeof registerSchema>>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      username: "",
      email: "",
      password: "",
      freeFireUid: "",
      inGameName: "",
      whatsappNumber: "",
      confirmPassword: "",
      acceptRules: false,
    },
  });

  const onSubmit = (values: z.infer<typeof registerSchema>) => {
    if (values.password !== values.confirmPassword) {
      form.setError("confirmPassword", { message: "Passwords do not match" });
      return;
    }
    const { confirmPassword: _confirm, acceptRules: _rules, ...data } = values;
    register({ data: { ...data, whatsappNumber: data.whatsappNumber.replace(/[\s+-]/g, "") } }, {
      onSuccess: (data) => {
        const resp = data as unknown as { requiresVerification?: boolean; message?: string };
        if (resp?.requiresVerification) {
          sessionStorage.setItem("pendingVerificationEmail", values.email);
          toast({ title: "OTP sent!", description: "Check your email for the 6-digit verification code." });
          setLocation("/verify-otp");
        } else {
          toast({ title: "Account created!", description: "Welcome to the arena." });
          queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() });
          setLocation(returnTo);
        }
      },
      onError: (err) => {
        const apiErr = err as ApiError<ErrorResponse>;
        const message =
          apiErr.data?.error ||
          (apiErr.status === 409 ? "An account with this email or UID already exists." :
           apiErr.status === 400 ? "Please fill in all required fields correctly." :
           apiErr.status >= 500 ? "Server error. Please try again later." :
           "Registration failed. Please try again.");
        toast({
          title: "Registration failed",
          description: message,
          variant: "destructive",
        });
      },
    });
  };


  return (
    <div className="flex items-center justify-center min-h-[80vh]">
      <Card className="w-full max-w-2xl border border-border bg-card/80 backdrop-blur">
        <CardHeader className="text-center space-y-4">
          <div className="mx-auto bg-success/10 p-4 rounded-full w-fit border border-success/40">
            <UserPlus className="h-8 w-8 text-success" />
          </div>
          <div>
            <h1 className="text-3xl font-bold font-bold text-transparent bg-clip-text bg-gradient-to-r from-secondary to-primary">
              Create your player account
            </h1>
            <CardDescription className="font-mono mt-2 text-muted-foreground">
              Create your profile to start competing.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <FormField
                  control={form.control}
                  name="username"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="font-mono text-primary-text">USERNAME</FormLabel>
                      <FormControl>
                        <Input autoComplete="username" placeholder="pro_gamer99" {...field} className="bg-background/50 border-primary/30 font-mono" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="email"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="font-mono text-primary-text">EMAIL</FormLabel>
                      <FormControl>
                        <Input type="email" autoComplete="email" inputMode="email" placeholder="player@example.com" {...field} className="bg-background/50 border-primary/30 font-mono" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="password"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="font-mono text-primary-text">PASSWORD</FormLabel>
                      <div className="relative">
                        <FormControl>
                          <Input
                            type={showPassword ? "text" : "password"} autoComplete="new-password"
                            placeholder="••••••••"
                            {...field}
                            className="bg-background/50 border-primary/30 font-mono pr-10"
                          />
                        </FormControl>
                          <button
                            type="button"
                            aria-label={showPassword ? "Hide password" : "Show password"}
                            aria-pressed={showPassword}
                            onClick={() => setShowPassword(v => !v)}
                            className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
                          >
                            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                      </div>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="freeFireUid"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="font-mono text-success">FREE FIRE UID</FormLabel>
                      <FormControl>
                        <Input inputMode="numeric" autoComplete="off" placeholder="1234567890" {...field} className="bg-background/50 border-success/30 focus-visible:ring-secondary font-mono" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="inGameName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="font-mono text-success">IN-GAME NAME (IGN)</FormLabel>
                      <FormControl>
                        <Input autoComplete="nickname" placeholder="KILLER_X" {...field} className="bg-background/50 border-success/30 focus-visible:ring-secondary font-mono" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="whatsappNumber"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="font-mono text-primary-text">WHATSAPP NUMBER</FormLabel>
                      <FormControl>
                        <Input type="tel" autoComplete="tel" inputMode="tel" placeholder="+91 9876543210" {...field} className="bg-background/50 border-primary/30 font-mono" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <FormField control={form.control} name="confirmPassword" render={({ field }) => (
                  <FormItem>
                    <FormLabel className="font-mono text-primary-text">CONFIRM PASSWORD</FormLabel>
                    <FormControl><Input type="password" autoComplete="new-password" placeholder="Repeat password" {...field} className="bg-background/50 border-primary/30 font-mono" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
              </div>
              <FormField control={form.control} name="acceptRules" render={({ field }) => (
                <FormItem>
                  <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm text-muted-foreground">
                    <input type="checkbox" checked={field.value} onChange={e => field.onChange(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-emerald-400" />
                    <span>I confirm my UID/IGN are correct, I will not use hacks, emulators where banned, or teaming, and I understand entry-fee refunds follow the tournament rules shown before registration.</span>
                  </label>
                  <FormMessage />
                </FormItem>
              )} />
              <Button
                type="submit"
                className="w-full bg-secondary hover:bg-success/90 text-secondary-foreground font-bold font-bold h-12 rounded-xl mt-8"
                disabled={isPending}
              >
                {isPending ? "Registering..." : "Create Account"}
              </Button>

              <div className="text-center mt-6">
                <p className="text-sm text-muted-foreground font-mono">
                  Already registered?{" "}
                  <Link href={`/login?returnTo=${encodeURIComponent(returnTo)}`} className="text-success hover:text-primary-text transition-colors underline decoration-secondary/30 underline-offset-4">
                    Login here
                  </Link>
                </p>
              </div>
            </form>
          </Form>
        </CardContent>
      </Card>
    </div>
  );
}
