import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { Database } from "@/lib/database.types";

type ConvRow = Database["public"]["Tables"]["conversations"]["Row"];
type MsgRow = Database["public"]["Tables"]["messages"]["Row"];

export async function GET() {
  const db = getSupabaseAdmin();

  const { data: convs, error: convErr } = await db
    .from("conversations")
    .select("*")
    .order("updated_at", { ascending: false });

  if (convErr) {
    return NextResponse.json({ error: convErr.message }, { status: 500 });
  }

  if (!convs || convs.length === 0) {
    return NextResponse.json([]);
  }

  const ids = convs.map((c: ConvRow) => c.id);
  const { data: msgs } = await db
    .from("messages")
    .select("conversation_id, content, role, created_at")
    .in("conversation_id", ids)
    .order("created_at", { ascending: false });

  const lastMsgMap: Record<string, Pick<MsgRow, "content" | "role">> = {};
  for (const m of msgs ?? []) {
    if (!lastMsgMap[m.conversation_id]) {
      lastMsgMap[m.conversation_id] = { content: m.content, role: m.role };
    }
  }

  const result = convs.map((conv: ConvRow) => ({
    ...conv,
    last_message: lastMsgMap[conv.id] ?? null,
  }));

  return NextResponse.json(result);
}
