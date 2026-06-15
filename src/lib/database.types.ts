export type Database = {
  public: {
    Tables: {
      conversations: {
        Row: {
          id: string;
          phone: string;
          name: string | null;
          mode: "agent" | "human";
          updated_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          phone: string;
          name?: string | null;
          mode?: "agent" | "human";
          updated_at?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          phone?: string;
          name?: string | null;
          mode?: "agent" | "human";
          updated_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      messages: {
        Row: {
          id: string;
          conversation_id: string;
          role: "user" | "assistant";
          content: string;
          whatsapp_msg_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          conversation_id: string;
          role: "user" | "assistant";
          content: string;
          whatsapp_msg_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          conversation_id?: string;
          role?: "user" | "assistant";
          content?: string;
          whatsapp_msg_id?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
  };
};
