import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { users } from "@/lib/db/mongo";
import { ObjectId } from "mongodb";

export const dynamic = "force-dynamic";

export default async function Home() {
  const session = await getSession();
  if (!session) redirect("/connect");
  const u = await users();
  const user = await u.findOne({ _id: new ObjectId(session.userId) });
  if (!user) redirect("/connect");

  // No Gmail tokens — drop back to the sign-in page.
  // (Shouldn't happen since OAuth is the only way to create a user, but safe.)
  if (!user.gmail) redirect("/connect");

  if (!user.firstName || !user.dob) redirect("/personal-info");
  if (
    user.discoveryStatus === "idle" ||
    user.discoveryStatus === "discovering" ||
    user.discoveryStatus === "completed" ||
    user.discoveryStatus === "no_accounts_found" ||
    user.discoveryStatus === "needs_personal_info" ||
    user.discoveryStatus === "failed"
  ) {
    redirect("/discovery");
  }
  redirect("/dashboard");
}
