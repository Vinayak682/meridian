// Shared helpers for Meridian edge functions (Deno runtime).
import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

// A Supabase client scoped to the caller's JWT, so RLS applies automatically.
export function userClient(req: Request): SupabaseClient {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } },
  );
}

export async function requireUser(sb: SupabaseClient) {
  const { data, error } = await sb.auth.getUser();
  if (error || !data?.user) throw new Error("unauthorized");
  return data.user;
}

const OPENAI = "https://api.openai.com/v1";
const KEY = () => Deno.env.get("OPENAI_API_KEY")!;

export async function embed(text: string): Promise<number[]> {
  const r = await fetch(`${OPENAI}/embeddings`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY()}` },
    body: JSON.stringify({ model: "text-embedding-3-small", input: text.slice(0, 8000) }),
  });
  if (!r.ok) throw new Error(`embed failed: ${await r.text()}`);
  return (await r.json()).data[0].embedding;
}

export async function chat(messages: unknown[], opts: { json?: boolean; model?: string } = {}) {
  const r = await fetch(`${OPENAI}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY()}` },
    body: JSON.stringify({
      model: opts.model ?? Deno.env.get("CHAT_MODEL") ?? "gpt-4o-mini",
      temperature: 0.2,
      ...(opts.json ? { response_format: { type: "json_object" } } : {}),
      messages,
    }),
  });
  if (!r.ok) throw new Error(`chat failed: ${await r.text()}`);
  return (await r.json()).choices[0].message.content as string;
}

// Simple, robust recursive chunker (~900 chars, 120 overlap).
export function chunk(text: string, size = 900, overlap = 120): string[] {
  const clean = text.replace(/\s+\n/g, "\n").replace(/[ \t]{2,}/g, " ").trim();
  const out: string[] = [];
  let i = 0;
  while (i < clean.length) {
    let end = Math.min(i + size, clean.length);
    if (end < clean.length) {
      const brk = clean.lastIndexOf("\n", end);
      const dot = clean.lastIndexOf(". ", end);
      const cut = Math.max(brk, dot);
      if (cut > i + size * 0.5) end = cut + 1;
    }
    out.push(clean.slice(i, end).trim());
    i = end - overlap;
  }
  return out.filter((c) => c.length > 30);
}

export const ANALYST_SYSTEM =
  "You are a CFA charterholder and senior equity-research analyst with 20 years' experience. " +
  "Ground every claim in the supplied CONTEXT passages and cite them as [n]. " +
  "Always give bull / base / bear, key assumptions, a valuation range and the main risks. " +
  "If the context is insufficient, say so plainly — never fabricate figures. " +
  "End with: 'Not investment advice.'";
