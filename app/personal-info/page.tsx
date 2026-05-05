"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { StepsBar } from "@/components/onboarding/steps";
import { api } from "@/lib/api-client";

interface MeResponse {
  user: null | {
    id: string;
    email: string;
    firstName?: string;
    lastName?: string;
    dob?: string;
    hasGmail: boolean;
    gmailEmail?: string;
    discoveryStatus: string;
    hasPersonalInfo: boolean;
  };
}

export default function PersonalInfoPage() {
  const router = useRouter();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [dob, setDob] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Pre-fill first/last name from the Google profile we captured at OAuth.
  useEffect(() => {
    api<MeResponse>("/api/auth/me")
      .then((d) => {
        if (d.user) {
          if (d.user.firstName) setFirstName(d.user.firstName);
          if (d.user.lastName) setLastName(d.user.lastName);
          if (d.user.dob) setDob(d.user.dob);
        }
      })
      .catch(() => {});
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api("/api/personal-info", {
        method: "POST",
        body: JSON.stringify({ firstName, lastName, dob }),
      });
      // Kick off discovery
      await api("/api/discovery/start", { method: "POST" });
      router.push("/discovery");
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col px-4 py-12">
      <StepsBar current="personal-info" />
      <div className="mt-12 max-w-md">
        <h1 className="text-3xl font-semibold">A few details about you</h1>
        <p className="mt-3 text-muted">
          Indian credit card statement PDFs are password-protected with
          combinations of your name and date of birth. We use these to decrypt
          them locally.
        </p>
        <form className="mt-8 space-y-4" onSubmit={submit}>
          <div>
            <Label>First name (as on your card)</Label>
            <Input
              required
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              className="mt-1"
              placeholder="Sumit"
            />
          </div>
          <div>
            <Label>Last name</Label>
            <Input
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              className="mt-1"
              placeholder="Kumar"
            />
          </div>
          <div>
            <Label>Date of birth</Label>
            <Input
              required
              type="date"
              value={dob}
              onChange={(e) => setDob(e.target.value)}
              className="mt-1"
            />
            <p className="mt-1 text-xs text-muted">
              Used only to decrypt PDF statements.
            </p>
          </div>
          {error && <p className="text-xs text-danger">{error}</p>}
          <Button type="submit" loading={loading} size="lg" className="w-full">
            Continue
          </Button>
        </form>
      </div>
    </div>
  );
}
