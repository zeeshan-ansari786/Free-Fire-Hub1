import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

export class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError() { return { hasError: true }; }
  componentDidCatch(error: unknown) { console.error("[FREARENA] render error", error); }
  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div role="alert" className="mx-auto max-w-md py-20 text-center space-y-4 px-4">
        <h1 className="font-display text-2xl font-bold uppercase">Something went wrong</h1>
        <p className="text-sm text-muted-foreground">This page hit an unexpected error. Your account and wallet data are unaffected. Reload the page, or go back to tournaments.</p>
        <div className="flex justify-center gap-3">
          <Button type="button" className="min-h-11" onClick={() => window.location.reload()}>Reload page</Button>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => { window.location.href = "/tournaments"; }}>Tournaments</Button>
        </div>
      </div>
    );
  }
}
