import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { sendWhatsAppMessage } from "@/lib/whatsapp";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { message } = await req.json();

  if (!message?.trim()) {
    return NextResponse.json({ error: "Message is required" }, { status: 400 });
  }

  // Get conversation to find phone number
  const { data: conv, error: convErr } = await getSupabaseAdmin()
    .from("conversations")
    .select("phone")
    .eq("id", id)
    .single();

  if (convErr || !conv) {
    return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  }

  // Send via WhatsApp
  const waResult = await sendWhatsAppMessage(conv.phone, message);
  if (waResult.error) {
    return NextResponse.json({ error: waResult.error.message }, { status: 500 });
  }

  // Store in DB
  const { data: msg, error: msgErr } = await getSupabaseAdmin()
    .from("messages")
    .insert({
      conversation_id: id,
      role: "assistant",
      content: message,
    })
    .select()
    .single();

  if (msgErr) {
    return NextResponse.json({ error: msgErr.message }, { status: 500 });
  }

  // Update conversation timestamp
  await getSupabaseAdmin()
    .from("conversations")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", id);

  return NextResponse.json(msg);
}
