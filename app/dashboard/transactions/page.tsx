"use client";
import { useEffect, useRef, useState, useCallback } from "react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";
import { rupees } from "@/lib/utils";

interface Txn {
  id: string;
  cardIssuer?: string;
  cardLast4?: string;
  amount: number;
  date: string;
  description: string;
  merchant?: string;
  type: string;
  category: string;
}
interface Account {
  id: string;
  cardIssuer: string;
  last4: string;
}

export default function TransactionsPage() {
  const [txns, setTxns] = useState<Txn[]>([]);
  const [accs, setAccs] = useState<Account[]>([]);
  const [search, setSearch] = useState("");
  const [accountId, setAccountId] = useState("");
  const [category, setCategory] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [refetching, setRefetching] = useState(false);
  const [refetchMessage, setRefetchMessage] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    if (accountId) params.set("accountId", accountId);
    if (category) params.set("category", category);
    params.set("limit", "100");
    try {
      const data = await api<{ transactions: Txn[]; total: number }>(
        `/api/transactions?${params.toString()}`
      );
      setTxns(data.transactions);
      setTotal(data.total);
    } finally {
      setLoading(false);
    }
  }, [search, accountId, category]);

  useEffect(() => {
    api<{ accounts: Account[] }>("/api/accounts").then((d) => setAccs(d.accounts));
    api<{ categories: string[] }>("/api/transactions/categories").then((d) =>
      setCategories(d.categories)
    );
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const selectedCard = accs.find((a) => a.id === accountId);

  // Poll the refetch status endpoint until the worker is done. Lives outside
  // refetch() so we can also resume polling on mount or when the user
  // switches back to a card that already has a running refetch.
  const pollRefetchStatus = useCallback(
    async (cardId: string) => {
      if (pollTimer.current) clearTimeout(pollTimer.current);
      try {
        const res = await api<{
          status: "idle" | "running" | "succeeded" | "failed";
          inserted: number | null;
          error: string | null;
        }>(`/api/transactions/refetch/status?accountId=${cardId}`);

        if (res.status === "running") {
          setRefetching(true);
          setRefetchMessage("Fetching from Gmail…");
          pollTimer.current = setTimeout(() => pollRefetchStatus(cardId), 2000);
          return;
        }
        if (res.status === "succeeded") {
          setRefetching(false);
          setRefetchMessage(`Done. Inserted ${res.inserted ?? 0} transactions.`);
          await load();
          return;
        }
        if (res.status === "failed") {
          setRefetching(false);
          setRefetchMessage(`Refetch failed: ${res.error || "unknown"}`);
          return;
        }
        // "idle" — never run, or terminal state already cleared. Nothing to show.
        setRefetching(false);
      } catch (e) {
        setRefetching(false);
        setRefetchMessage(
          `Refetch status check failed: ${e instanceof Error ? e.message : "unknown"}`
        );
      }
    },
    [load]
  );

  // When the selected card changes, resume polling if a refetch is already
  // running for it (e.g. user kicked one off, navigated away, came back).
  useEffect(() => {
    if (pollTimer.current) {
      clearTimeout(pollTimer.current);
      pollTimer.current = null;
    }
    setRefetching(false);
    setRefetchMessage(null);
    if (accountId) pollRefetchStatus(accountId);
    return () => {
      if (pollTimer.current) clearTimeout(pollTimer.current);
    };
  }, [accountId, pollRefetchStatus]);

  async function refetch() {
    if (!selectedCard) return;
    const ok = window.confirm(
      `Refetch all transactions for ${selectedCard.cardIssuer} ····${selectedCard.last4}?\n\n` +
        `This will delete ALL existing transactions for this card and pull the last 6 months again from Gmail.\n\n` +
        `This runs in the background — you can leave this page and come back.`
    );
    if (!ok) return;

    setRefetching(true);
    setRefetchMessage("Starting…");
    try {
      await api<{ ok: true; alreadyRunning?: boolean }>(
        "/api/transactions/refetch",
        {
          method: "POST",
          body: JSON.stringify({ accountId: selectedCard.id }),
        }
      );
      pollRefetchStatus(selectedCard.id);
    } catch (e) {
      setRefetching(false);
      setRefetchMessage(
        `Refetch failed: ${e instanceof Error ? e.message : "unknown"}`
      );
    }
  }

  return (
    <div className="p-8 space-y-6">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Transactions</h1>
          <p className="mt-1 text-sm text-muted">{total} total</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="w-64"
          placeholder="Search merchant or description"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="h-10 rounded-lg border border-border bg-bg px-3 text-sm"
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
        >
          <option value="">All cards</option>
          {accs.map((a) => (
            <option key={a.id} value={a.id}>
              {a.cardIssuer} · {a.last4}
            </option>
          ))}
        </select>
        <select
          className="h-10 rounded-lg border border-border bg-bg px-3 text-sm"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <Button variant="secondary" onClick={load} loading={loading}>
          Refresh
        </Button>
        <Button
          variant="secondary"
          onClick={refetch}
          loading={refetching}
          disabled={!selectedCard || refetching}
          title={
            selectedCard
              ? `Refetch ${selectedCard.cardIssuer} ····${selectedCard.last4} from Gmail`
              : "Pick a single card to enable refetch"
          }
        >
          Refetch from Gmail
        </Button>
      </div>

      {refetchMessage && (
        <div className="rounded-lg border border-border bg-panel px-4 py-2 text-sm">
          {refetchMessage}
        </div>
      )}

      <Card className="overflow-hidden p-0">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-bg text-xs uppercase text-muted">
            <tr>
              <th className="px-4 py-3 text-left font-medium">Date</th>
              <th className="px-4 py-3 text-left font-medium">Description</th>
              <th className="px-4 py-3 text-left font-medium">Card</th>
              <th className="px-4 py-3 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {txns.map((t) => (
              <tr key={t.id} className="border-b border-border last:border-0">
                <td className="px-4 py-3 text-xs text-muted">
                  {new Date(t.date).toLocaleDateString("en-IN", {
                    day: "2-digit",
                    month: "short",
                    year: "2-digit",
                  })}
                </td>
                <td className="px-4 py-3">
                  <div>{t.merchant || t.description}</div>
                  {t.merchant && t.merchant !== t.description && (
                    <div className="text-xs text-muted">{t.description}</div>
                  )}
                </td>
                <td className="px-4 py-3 text-xs text-muted">
                  {t.cardIssuer ? `${t.cardIssuer} · ${t.cardLast4}` : "-"}
                </td>
                <td
                  className={`px-4 py-3 text-right font-medium ${
                    t.amount < 0 ? "text-success" : ""
                  }`}
                >
                  {t.amount < 0 ? "-" : ""}
                  {rupees(Math.abs(t.amount))}
                </td>
              </tr>
            ))}
            {txns.length === 0 && !loading && (
              <tr>
                <td colSpan={4} className="px-4 py-12 text-center text-sm text-muted">
                  No transactions yet
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
