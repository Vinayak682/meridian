/* Meridian brain client — connects the UI to the Supabase backend.
   Include AFTER setting window.MERIDIAN_CONFIG = { url, anonKey }.
   Loads supabase-js from CDN. Exposes window.Brain. */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cfg = window.MERIDIAN_CONFIG || {};
const sb = (cfg.url && cfg.anonKey) ? createClient(cfg.url, cfg.anonKey) : null;

async function fn(name, body) {
  if (!sb) throw new Error("Supabase not configured — set window.MERIDIAN_CONFIG.");
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) throw error;
  return data;
}

export const Brain = {
  ready: !!sb,
  client: sb,

  // ---- auth (passwordless magic link) ----
  async signIn(email) { return sb.auth.signInWithOtp({ email }); },
  async signOut() { return sb.auth.signOut(); },
  async user() { return (await sb?.auth.getUser())?.data?.user ?? null; },
  onAuth(cb) { return sb?.auth.onAuthStateChange((_e, s) => cb(s?.user ?? null)); },

  // ---- RAG knowledge base ----
  ingest: (title, text, kind = "reference") => fn("ingest", { title, text, kind }),
  ask: (question, conversation_id) => fn("rag-query", { question, conversation_id }),

  // ---- agentic equity research ----
  research: (ticker, context = "") => fn("agent-research", { ticker, context }),

  // ---- portfolios (direct table access, RLS-guarded) ----
  async savePortfolio(p, holdings) {
    const u = await this.user();
    const { data: pf } = await sb.from("portfolios")
      .insert({ user_id: u.id, name: p.name, risk: p.risk, horizon: p.horizon }).select("id").single();
    if (holdings?.length) {
      await sb.from("holdings").insert(holdings.map(h => ({ ...h, portfolio_id: pf.id, user_id: u.id })));
    }
    return pf.id;
  },
};
window.Brain = Brain;
