"use client";
import { useEffect, useState } from "react";
import { Card, CardTitle, CardValue } from "@/components/ui/card";
import { api } from "@/lib/api-client";
import { rupees, rupeesShort } from "@/lib/utils";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Cell,
} from "recharts";

interface Overview {
  totalCards: number;
  totalLimit: number;
  totalOutstanding: number;
  totalAvailable: number;
  utilization: number;
  currentMonthSpends: number;
  currentMonthCount: number;
  monthly: Array<{ label: string; spends: number; payments: number; count: number }>;
  cards: Array<{
    id: string;
    cardIssuer: string;
    last4: string;
    cardName?: string;
    cardNetwork: string;
    creditLimit?: number;
    outstandingDue?: number;
    minPaymentDue?: number;
    paymentDueDate?: string;
    utilization: number;
  }>;
}

export default function OverviewPage() {
  const [data, setData] = useState<Overview | null>(null);

  useEffect(() => {
    api<Overview>("/api/dashboard/overview").then(setData).catch(console.error);
  }, []);

  if (!data) {
    return (
      <div className="p-8">
        <div className="h-6 w-40 animate-pulse rounded bg-panel" />
      </div>
    );
  }

  return (
    <div className="p-8 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Overview</h1>
        <p className="mt-1 text-sm text-muted">
          {data.totalCards} card{data.totalCards === 1 ? "" : "s"} tracked
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardTitle>Total outstanding</CardTitle>
          <CardValue>{rupees(data.totalOutstanding)}</CardValue>
        </Card>
        <Card>
          <CardTitle>Total credit limit</CardTitle>
          <CardValue>{rupees(data.totalLimit)}</CardValue>
        </Card>
        <Card>
          <CardTitle>Utilization</CardTitle>
          <CardValue>{data.utilization.toFixed(1)}%</CardValue>
        </Card>
        <Card>
          <CardTitle>This month spends</CardTitle>
          <CardValue>{rupees(data.currentMonthSpends)}</CardValue>
          <p className="text-xs text-muted">{data.currentMonthCount} txns</p>
        </Card>
      </div>

      <Card>
        <CardTitle>Monthly spends (last 12 months)</CardTitle>
        <div className="mt-4 h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.monthly}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1f1f24" />
              <XAxis dataKey="label" stroke="#7a7a85" fontSize={11} />
              <YAxis
                stroke="#7a7a85"
                fontSize={11}
                tickFormatter={(v) => rupeesShort(v)}
              />
              <Tooltip
                contentStyle={{ background: "#111114", border: "1px solid #1f1f24" }}
                formatter={(value: number) => rupees(value)}
              />
              <Bar dataKey="spends" radius={[4, 4, 0, 0]}>
                {data.monthly.map((_, i) => (
                  <Cell key={i} fill="#7c5cff" />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <div>
        <h2 className="mb-3 text-lg font-medium">Cards</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.cards.map((c) => (
            <Card key={c.id}>
              <p className="text-sm font-medium">{c.cardIssuer}</p>
              <p className="text-xs text-muted">
                •••• {c.last4} · {c.cardNetwork}
                {c.cardName ? ` · ${c.cardName}` : ""}
              </p>
              <div className="mt-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted">Outstanding</span>
                  <span>{rupees(c.outstandingDue)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Limit</span>
                  <span>{rupees(c.creditLimit)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Min due</span>
                  <span>{rupees(c.minPaymentDue)}</span>
                </div>
                {c.paymentDueDate && (
                  <div className="flex justify-between">
                    <span className="text-muted">Due date</span>
                    <span>
                      {new Date(c.paymentDueDate).toLocaleDateString("en-IN")}
                    </span>
                  </div>
                )}
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-bg">
                <div
                  className="h-full bg-accent"
                  style={{ width: `${Math.min(100, c.utilization).toFixed(0)}%` }}
                />
              </div>
              <p className="mt-1 text-xs text-muted">
                {c.utilization.toFixed(1)}% utilized
              </p>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
