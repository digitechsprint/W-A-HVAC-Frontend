import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { sendWhatsAppMessage } from "@/lib/whatsapp";
import { getOpenRouter, AI_MODEL } from "@/lib/openrouter";
import { SYSTEM_PROMPT } from "@/lib/prompt";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const TOOLS: any[] = [
  {
    type: "function",
    function: {
      name: "search_tickets",
      description: "Search for existing pending support tickets for this customer.",
      parameters: {
        type: "object",
        properties: {
          customer_name: { type: "string" },
          address: { type: "string" },
          issue: { type: "string" },
          pincode: { type: "string" },
          mobile_number: { type: "string", description: "The customer's 10-digit mobile number" }
        },
        required: ["mobile_number"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "report_no_show",
      description: "Report that a technician/worker did not show up for a scheduled ticket.",
      parameters: {
        type: "object",
        properties: {
          ticket_id: { type: "string", description: "The ticket number (e.g. TKT-260606-00003) or Ticket GUID" },
          message: { type: "string", description: "Explanation or additional notes about the no-show" }
        },
        required: ["ticket_id", "message"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "register_complaint",
      description: "Register a new complaint and create a support ticket in the HelpDesk system.",
      parameters: {
        type: "object",
        properties: {
          customer_name: { type: "string" },
          mobile_number: { type: "string" },
          complaint_type: { type: "string" },
          complaint_description: { type: "string" },
          address: { type: "string" }
        },
        required: ["customer_name", "mobile_number", "complaint_type", "complaint_description", "address"]
      }
    }
  }
];

// GET: Webhook verification by Meta
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  if (mode === "subscribe" && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    return new NextResponse(challenge, { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

// POST: Receive incoming WhatsApp messages
export async function POST(req: NextRequest) {
  const body = await req.json();

  const process_async = async () => {
    try {
      const entry = body?.entry?.[0];
      const change = entry?.changes?.[0];
      const value = change?.value;
      const messages = value?.messages;

      if (!messages || messages.length === 0) return;

      const msg = messages[0];
      if (msg.type !== "text") return;

      const phone = msg.from;
      const text = msg.text.body as string;
      const whatsappMsgId = msg.id as string;
      const contactName = value?.contacts?.[0]?.profile?.name ?? null;

      // Upsert conversation
      const { data: conv, error: convErr } = await getSupabaseAdmin()
        .from("conversations")
        .upsert(
          { phone, name: contactName, updated_at: new Date().toISOString() },
          { onConflict: "phone", ignoreDuplicates: false }
        )
        .select()
        .single();

      if (convErr || !conv) {
        console.error("Conversation upsert error:", convErr);
        return;
      }

      // Deduplicate
      const { data: existing } = await getSupabaseAdmin()
        .from("messages")
        .select("id")
        .eq("whatsapp_msg_id", whatsappMsgId)
        .maybeSingle();

      if (existing) return;

      // Store user message
      await getSupabaseAdmin().from("messages").insert({
        conversation_id: conv.id,
        role: "user",
        content: text,
        whatsapp_msg_id: whatsappMsgId,
      });

      if (conv.mode !== "agent") return;

      // Fetch last 20 messages for context
      const { data: history } = await getSupabaseAdmin()
        .from("messages")
        .select("role, content")
        .eq("conversation_id", conv.id)
        .order("created_at", { ascending: true })
        .limit(20);

      const chatMessages = (history ?? []).map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      }));

      // Call AI with system prompt and tools
      const completion = await getOpenRouter().chat.completions.create({
        model: AI_MODEL,
        messages: [{ role: "system", content: SYSTEM_PROMPT }, ...chatMessages],
        tools: TOOLS,
        tool_choice: "auto",
      });

      const choice = completion.choices[0];
      let aiText = "";

      if (choice.finish_reason === "tool_calls" && choice.message.tool_calls?.length) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const toolCall = choice.message.tool_calls[0] as any;
        const args = JSON.parse(toolCall.function.arguments);
        try {
          const fs = require('fs');
          fs.appendFileSync('c:\\Users\\rasto\\source\\repos\\helpdesk-whatsapp-agent\\args.log', `[${new Date().toISOString()}] TOOL: ${toolCall.function.name} ARGS: ${JSON.stringify(args)}\n`);
        } catch (e) {}
        const baseUrl = process.env.HELPDESK_API_URL || "http://localhost:5000";
        const apiKey = process.env.HELPDESK_WEBHOOK_API_KEY || "test123";

        if (toolCall.function.name === "search_tickets") {
          try {
            const res = await fetch(`${baseUrl}/api/retell/hvac/search-tickets`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                customerName: args.customer_name ?? "",
                address: args.address ?? "",
                issue: args.issue ?? "",
                pincode: args.pincode ?? "",
                mobileNumber: args.mobile_number
              })
            });

            if (res.ok) {
              const tickets = await res.json();
              if (tickets && tickets.length > 1) {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const options = tickets
                  .map((t: any, idx: number) => `${idx + 1}️⃣ ${t.address} (Ticket #${t.ticketNumber})`)
                  .join("\n");
                aiText = `🔍 I found multiple pending tickets under your number. Which address are you referring to?\n\n${options}\n\nJust reply with the address or ticket number.`;
              } else if (tickets && tickets.length === 1) {
                const t = tickets[0];
                aiText = `🔍 Found the following pending ticket:\n\n🎫 Ticket #${t.ticketNumber}\n• Title: ${t.title}\n• Status: ${t.status}\n• Service Address: ${t.address}\n• Assigned to: ${t.assignedWorkperson}\n\nIs this the ticket you are referring to?`;
              } else {
                aiText = `🔍 No pending tickets found for mobile number ${args.mobile_number}.`;
              }
            } else {
              aiText = "⚠️ Unable to retrieve your tickets at the moment. Please try again later.";
            }
          } catch (err) {
            console.error("Error calling search-tickets:", err);
            aiText = "⚠️ System error searching for tickets. Please try again later.";
          }
        }
        else if (toolCall.function.name === "report_no_show") {
          try {
            const res = await fetch(`${baseUrl}/api/retell/hvac/report-no-show`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                ticketId: args.ticket_id,
                message: args.message
              })
            });

            if (res.ok) {
              aiText = `✅ No-show complaint successfully registered for Ticket #${args.ticket_id}. We have notified our supervisors and will get back to you.`;
            } else {
              const errData = await res.json().catch(() => ({}));
              aiText = `⚠️ Failed to report no-show: ${errData.error || "Ticket not found or invalid request"}.`;
            }
          } catch (err) {
            console.error("Error calling report-no-show:", err);
            aiText = "⚠️ System error reporting no-show. Please try again later.";
          }
        }
        else if (toolCall.function.name === "register_complaint") {
          try {
            const res = await fetch(`${baseUrl}/api/retell/webhook`, {
              method: "POST",
              headers: { 
                "Content-Type": "application/json",
                "x-api-key": apiKey
              },
              body: JSON.stringify({
                event: "call_analyzed",
                call: {
                  call_id: `wa_${Date.now()}_${whatsappMsgId.slice(-6)}`,
                  customer_name: args.customer_name,
                  mobile_number: args.mobile_number,
                  complaint_type: args.complaint_type,
                  complaint_description: args.complaint_description,
                  address: args.address,
                  complaint_registered: true
                }
              })
            });

            if (res.ok) {
              const data = await res.json();
              if (data.status === "success") {
                aiText = `✅ Complaint registered successfully!\n\n🎫 Ticket Number: ${data.ticket_number}\n\nOur team is on it, and you will receive further updates soon.`;
              } else {
                aiText = `⚠️ Failed to register complaint: ${data.message || "Unknown error"}.`;
              }
            } else {
              const errData = await res.json().catch(() => ({}));
              aiText = `⚠️ Failed to register complaint: ${errData.error || "Server error"}.`;
            }
          } catch (err) {
            console.error("Error calling register_complaint:", err);
            aiText = "⚠️ System error registering your complaint. Please try again later.";
          }
        }
      } else {
        aiText = choice.message.content ?? "";
      }

      if (!aiText) return;

      await sendWhatsAppMessage(phone, aiText);

      await getSupabaseAdmin().from("messages").insert({
        conversation_id: conv.id,
        role: "assistant",
        content: aiText,
      });

      await getSupabaseAdmin()
        .from("conversations")
        .update({ updated_at: new Date().toISOString() })
        .eq("id", conv.id);
    } catch (err) {
      console.error("Webhook processing error:", err);
    }
  };

  process_async();
  return NextResponse.json({ status: "ok" }, { status: 200 });
}
