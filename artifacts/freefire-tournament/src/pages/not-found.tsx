import { Link } from "wouter";
import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export default function NotFound() {
  return (
    <div className="flex items-center justify-center py-16">
      <Card className="w-full max-w-md border-primary/20 bg-card/60">
        <CardContent className="space-y-4 pt-6 text-center">
          <AlertCircle className="mx-auto h-10 w-10 text-primary-text" aria-hidden />
          <h1 className="font-display text-3xl font-black font-bold">Page not found</h1>
          <p className="text-sm text-muted-foreground">This page does not exist, or the tournament or profile link is no longer available.</p>
          <div className="flex flex-wrap justify-center gap-3">
            <Button asChild className="min-h-11"><Link href="/tournaments">Browse tournaments</Link></Button>
            <Button asChild variant="outline" className="min-h-11"><Link href="/">Home</Link></Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
