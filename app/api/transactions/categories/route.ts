import { NextResponse } from "next/server";
import { CC_CATEGORIES } from "@/lib/categories";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({ categories: CC_CATEGORIES });
}
