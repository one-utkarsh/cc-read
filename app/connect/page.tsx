"use client";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";

export const dynamic = "force-dynamic";

function ConnectInner() {
  const params = useSearchParams();
  const error = params.get("error");
  const [loading, setLoading] = useState(false);

  async function signIn() {
    setLoading(true);
    try {
      const { url } = await api<{ url: string }>("/api/gmail/connect", {
        method: "POST",
      });
      window.location.href = url;
    } catch {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-4 py-12">
      <div className="rounded-2xl border border-border bg-panel p-8">
        <h1 className="text-3xl font-semibold tracking-tight">
          Credit Card Tracker
        </h1>
        <p className="mt-3 text-muted">
          Sign in with Gmail to track every credit card statement and transaction
          automatically. We&apos;ll read only your card-related emails. Read access only — disconnect anytime.
        </p>

        {error && (
          <p className="mt-5 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
            Sign-in failed: {error}
          </p>
        )}

        <div className="mt-8 space-y-3 rounded-xl border border-border bg-bg p-5 text-sm text-muted">
          <p className="font-medium text-white">What happens after sign-in</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>One quick form for your name and DOB (used to decrypt PDF statements)</li>
            <li>We scan the last 35 days of statements to find your cards</li>
            <li>You confirm which cards to track</li>
            <li>We pull 6 months of transactions and show your dashboard</li>
          </ul>
        </div>

        <Button
          onClick={signIn}
          loading={loading}
          size="lg"
          className="mt-8 w-full"
        >
          <GoogleIcon />
          Sign in with Google
        </Button>
      </div>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 18 18" className="h-4 w-4" aria-hidden>
      <path
        fill="#fff"
        d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.71v2.26h2.91c1.7-1.57 2.69-3.88 2.69-6.61z"
      />
      <path
        fill="#fff"
        d="M9 18c2.43 0 4.47-.81 5.96-2.18l-2.91-2.26c-.81.54-1.84.86-3.05.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"
        opacity=".8"
      />
      <path
        fill="#fff"
        d="M3.97 10.71A5.41 5.41 0 0 1 3.68 9c0-.6.1-1.18.29-1.71V4.96H.96A9 9 0 0 0 0 9c0 1.45.35 2.82.96 4.04l3.01-2.33z"
        opacity=".6"
      />
      <path
        fill="#fff"
        d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.58A8.99 8.99 0 0 0 .96 4.96l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"
        opacity=".4"
      />
    </svg>
  );
}

export default function ConnectPage() {
  return (
    <Suspense fallback={<div className="p-12 text-sm text-muted">Loading…</div>}>
      <ConnectInner />
    </Suspense>
  );
}
