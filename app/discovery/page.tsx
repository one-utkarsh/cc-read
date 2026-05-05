"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StepsBar } from "@/components/onboarding/steps";
import { api } from "@/lib/api-client";
import { rupees } from "@/lib/utils";
import type { DiscoveryStatus } from "@/lib/types";

interface Account {
  id: string;
  cardIssuer: string;
  last4: string;
  cardNetwork: string;
  cardName?: string;
  creditLimit?: number;
  outstandingDue?: number;
  paymentDueDate?: string;
  isConfirmed: boolean;
}

interface Progress {
  emailsFound: number;
  emailsScanned: number;
  pdfsAttempted: number;
  pdfsDecrypted: number;
  cardsFound: number;
  currentStep: string;
}

export default function DiscoveryPage() {
  const router = useRouter();
  const [status, setStatus] = useState<DiscoveryStatus>("idle");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function tick() {
      try {
        const data = await api<{
          status: DiscoveryStatus;
          accounts: Account[];
          error: string | null;
          progress: Progress | null;
        }>("/api/discovery/status");
        if (cancelled) return;
        setStatus(data.status);
        setAccounts(data.accounts);
        setError(data.error);
        setProgress(data.progress);
        if (selected.size === 0 && data.accounts.length > 0) {
          setSelected(new Set(data.accounts.map((a) => a.id)));
        }
        if (data.status === "ready") {
          router.push("/dashboard");
          return;
        }
        if (
          data.status === "discovering" ||
          data.status === "syncing_transactions"
        ) {
          timer = setTimeout(tick, 2000);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "failed");
      }
    }
    tick();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function startDiscovery() {
    setError(null);
    setStarting(true);
    try {
      await api("/api/discovery/start", { method: "POST" });
      setStatus("discovering");
      // Restart polling
      setTimeout(() => window.location.reload(), 500);
    } catch (e) {
      setError(e instanceof Error ? e.message : "failed");
    } finally {
      setStarting(false);
    }
  }

  async function confirm() {
    setConfirming(true);
    try {
      await api("/api/discovery/confirm", {
        method: "POST",
        body: JSON.stringify({ selectedAccountIds: Array.from(selected) }),
      });
      setStatus("syncing_transactions");
      setTimeout(() => window.location.reload(), 800);
    } catch (e) {
      setError(e instanceof Error ? e.message : "failed");
      setConfirming(false);
    }
  }

  const isWorking =
    status === "discovering" || status === "syncing_transactions";

  return (
    <div className="mx-auto flex min-h-screen max-w-4xl flex-col px-4 py-12">
      <StepsBar current="discovery" />
      <div className="mt-12">
        <h1 className="text-3xl font-semibold">Finding your credit cards</h1>
        <p className="mt-3 text-muted">
          {status === "idle" && "Start when ready."}
          {status === "discovering" && "Scanning Gmail for credit card statements…"}
          {status === "syncing_transactions" &&
            "Pulling transactions from the last 180 days…"}
          {status === "completed" && "Select the cards you want to track."}
          {status === "no_accounts_found" &&
            "We didn't find any credit card statements in your Gmail (last 35 days)."}
          {status === "failed" && `Discovery failed: ${error || "unknown"}`}
        </p>

        {(status === "idle" ||
          status === "no_accounts_found" ||
          status === "failed") && (
          <div className="mt-8 flex gap-3">
            <Button size="lg" onClick={startDiscovery} loading={starting}>
              {status === "idle" ? "Start discovery" : "Retry"}
            </Button>
          </div>
        )}

        {isWorking && progress && (
          <Card className="mt-8">
            <div className="flex items-center gap-3">
              <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
              <span className="text-sm">{progress.currentStep}</span>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
              <Stat label="Emails found" value={progress.emailsFound} />
              <Stat label="Emails scanned" value={progress.emailsScanned} />
              <Stat label="PDFs tried" value={progress.pdfsAttempted} />
              <Stat label="PDFs decrypted" value={progress.pdfsDecrypted} />
              <Stat label="Cards found" value={progress.cardsFound} />
            </div>
          </Card>
        )}

        {status === "no_accounts_found" && (
          <Card className="mt-6 text-sm text-muted">
            <p className="font-medium text-white">Things to check:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>
                Did you receive a credit card statement in the last 35 days?
                Check your Gmail for the word &quot;statement&quot; from your bank.
              </li>
              <li>
                Did you grant Gmail read access? You can re-authorize from{" "}
                <a className="text-accent" href="/connect">
                  Connect Gmail
                </a>
                .
              </li>
              <li>
                If your bank isn&apos;t in our list (HDFC, ICICI, Axis, SBI, Kotak,
                Amex, RBL, IndusInd, Yes, SC, Citi, AU, IDFC First, HSBC), we
                can&apos;t find statements yet.
              </li>
              <li>Server logs (terminal) show the exact Gmail queries that ran.</li>
            </ul>
          </Card>
        )}

        {accounts.length > 0 && (
          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            {accounts.map((a) => (
              <Card
                key={a.id}
                className={`cursor-pointer transition-all ${
                  selected.has(a.id) ? "border-accent" : ""
                }`}
                onClick={() => {
                  const next = new Set(selected);
                  if (next.has(a.id)) next.delete(a.id);
                  else next.add(a.id);
                  setSelected(next);
                }}
              >
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-sm font-medium">{a.cardIssuer}</p>
                    <p className="text-xs text-muted">
                      •••• {a.last4} · {a.cardNetwork}
                      {a.cardName ? ` · ${a.cardName}` : ""}
                    </p>
                  </div>
                  <div
                    className={`h-5 w-5 rounded-full border ${
                      selected.has(a.id) ? "bg-accent border-accent" : "border-border"
                    }`}
                  />
                </div>
                <div className="mt-3 flex justify-between text-xs text-muted">
                  <span>Limit: {rupees(a.creditLimit)}</span>
                  <span>Due: {rupees(a.outstandingDue)}</span>
                </div>
              </Card>
            ))}
          </div>
        )}

        {status === "completed" && accounts.length > 0 && (
          <Button
            size="lg"
            loading={confirming}
            onClick={confirm}
            className="mt-8"
            disabled={selected.size === 0}
          >
            Confirm {selected.size} card{selected.size === 1 ? "" : "s"} & fetch transactions
          </Button>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="text-muted">{label}</div>
      <div className="mt-1 text-base font-semibold">{value}</div>
    </div>
  );
}
