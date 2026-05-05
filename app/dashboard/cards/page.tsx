"use client";
import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";
import { rupees } from "@/lib/utils";

interface Account {
  id: string;
  cardIssuer: string;
  last4: string;
  cardNetwork: string;
  cardName?: string;
  creditLimit?: number;
  availableCredit?: number;
  outstandingDue?: number;
  minPaymentDue?: number;
  paymentDueDate?: string;
}

export default function CardsPage() {
  const [cards, setCards] = useState<Account[]>([]);
  const [loading, setLoading] = useState(false);

  async function load() {
    const data = await api<{ accounts: Account[] }>("/api/accounts");
    setCards(data.accounts);
  }

  useEffect(() => {
    load();
  }, []);

  async function disconnect() {
    if (
      !confirm(
        "Sign out and delete all data?\n\n" +
          "This removes your account, all cards, transactions, statements, " +
          "and Gmail tokens from this app. You'll start fresh next time."
      )
    ) {
      return;
    }
    setLoading(true);
    await api("/api/gmail/disconnect", { method: "POST" });
    window.location.href = "/connect";
  }

  return (
    <div className="p-8 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Your cards</h1>
        <Button variant="danger" loading={loading} onClick={disconnect}>
          Sign out & delete data
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => (
          <Card key={c.id}>
            <p className="text-sm font-medium">{c.cardIssuer}</p>
            <p className="text-xs text-muted">
              •••• {c.last4} · {c.cardNetwork}
              {c.cardName ? ` · ${c.cardName}` : ""}
            </p>
            <div className="mt-4 space-y-2 text-xs">
              <Row label="Outstanding" value={rupees(c.outstandingDue)} />
              <Row label="Credit limit" value={rupees(c.creditLimit)} />
              <Row label="Available" value={rupees(c.availableCredit)} />
              <Row label="Min payment" value={rupees(c.minPaymentDue)} />
              {c.paymentDueDate && (
                <Row
                  label="Due date"
                  value={new Date(c.paymentDueDate).toLocaleDateString("en-IN")}
                />
              )}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-muted">{label}</span>
      <span>{value}</span>
    </div>
  );
}
