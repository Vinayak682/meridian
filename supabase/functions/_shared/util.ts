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

// ---- Embeddings: DISABLED for now (keyword-only retrieval). ----------------
// Returning null makes `ingest` store chunks with a NULL embedding and lets
// `hybrid_search` fall back to its full-text (keyword/RRF) side. This needs no
// external key and loads no in-function model — avoiding the edge runtime's
// WORKER_RESOURCE_LIMIT that gte-small hit on the free tier.
//
// To enable semantic search later, implement a provider call here (e.g. Google
// text-embedding-004 / Voyage / OpenAI), return its vector, and set the
// migration's `vector(N)` dimension to match the model.
export async function embed(_text: string): Promise<number[] | null> {
  return null;
}

// ---- Chat: Anthropic Claude (Messages API). OpenAI-style {system,user,
// assistant} messages are adapted: system turns are hoisted into the top-level
// `system` field; JSON mode is enforced via an assistant `{` prefill. ----
const ANTHROPIC = "https://api.anthropic.com/v1/messages";
const KEY = () => Deno.env.get("ANTHROPIC_API_KEY")!;
const DEFAULT_MODEL = () => Deno.env.get("CHAT_MODEL") ?? "claude-sonnet-4-6";

type Msg = { role: string; content: string };

export async function chat(messages: Msg[], opts: { json?: boolean; model?: string } = {}) {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const msgs = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }));
  // JSON mode: prefill an opening brace so Claude completes a single object.
  if (opts.json) msgs.push({ role: "assistant", content: "{" });

  const r = await fetch(ANTHROPIC, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": KEY(),
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: opts.model ?? DEFAULT_MODEL(),
      max_tokens: 2048,
      temperature: 0.2,
      system: system + (opts.json ? "\nReturn a single valid JSON object and nothing else." : ""),
      messages: msgs,
    }),
  });
  if (!r.ok) throw new Error(`chat failed: ${await r.text()}`);
  const data = await r.json();
  const text = (data.content?.[0]?.text ?? "") as string;
  // Re-attach the prefilled brace that Claude continued from.
  return opts.json ? "{" + text : text;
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
    if (end >= clean.length) break;          // tail reached — stop (prevents infinite loop)
    i = Math.max(end - overlap, i + 1);      // always move forward
  }
  return out.filter((c) => c.length > 30);
}

export const ANALYST_SYSTEM =
  "You are a CFA charterholder and senior equity-research analyst with 20 years' experience. " +
  "Ground every claim in the supplied CONTEXT passages and cite them as [n]. " +
  "Always give bull / base / bear, key assumptions, a valuation range and the main risks. " +
  "If the context is insufficient, say so plainly — never fabricate figures. " +
  "End with: 'Not investment advice.'";
