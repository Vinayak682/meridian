// POST /agent-research  { ticker, context? }
// A small auditable multi-agent pipeline (LangGraph-style): each node is an
// LLM step, the full trace is persisted to `analyses.trace` for review.
// Nodes: retrieve -> data -> valuation -> risk -> skeptic(pre-mortem) -> writer.
import { cors, json, userClient, requireUser, embed, chat, ANALYST_SYSTEM } from "../_shared/util.ts";

type Step = { agent: string; output: unknown; at: string };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const sb = userClient(req);
    const user = await requireUser(sb);
    const { ticker, context: extra = "" } = await req.json();
    if (!ticker) return json({ error: "ticker is required" }, 400);

    const { data: run } = await sb.from("analyses")
      .insert({ user_id: user.id, kind: "research", subject: ticker, status: "running" })
      .select("id").single();

    const trace: Step[] = [];
    const log = (agent: string, output: unknown) =>
      trace.push({ agent, output, at: new Date().toISOString() });

    // RETRIEVE: ground the run in the user's own documents
    const qEmbedding = await embed(`${ticker} valuation risks moat financials`);
    const { data: hits } = await sb.rpc("hybrid_search", {
      query_text: `${ticker} valuation risks moat`, query_embedding: qEmbedding, match_count: 8,
    });
    const ctx = (hits ?? []).map((h: any, i: number) => `[${i + 1}] ${h.content}`).join("\n\n");
    log("retrieve", { passages: hits?.length ?? 0 });

    const ask = (role: string, task: string, prior = "") =>
      chat([
        { role: "system", content: ANALYST_SYSTEM + ` You are acting as the ${role}. Return JSON only.` },
        { role: "user", content:
          `TICKER: ${ticker}\nCONTEXT:\n${ctx}\n${extra}\n${prior}\n\nTASK: ${task}` },
      ], { json: true });

    const data = await ask("Data Analyst",
      "Extract the key business facts, revenue mix and 3-5y financial trends you can support from context. " +
      'JSON: {"business":"","trends":[],"data_gaps":[]}');
    log("data", JSON.parse(data));

    const valuation = await ask("Valuation Analyst",
      "Give a DCF sketch (assumptions, WACC band, terminal growth) and a comps view; output a fair-value range. " +
      'JSON: {"dcf":{"assumptions":[],"wacc":"","fair_low":0,"fair_high":0},"comps":"","fv_range":""}', data);
    log("valuation", JSON.parse(valuation));

    const risk = await ask("Risk Analyst",
      "List company, industry, macro and behavioural risks, each with a severity 1-5. " +
      'JSON: {"risks":[{"type":"","detail":"","severity":1}]}', data);
    log("risk", JSON.parse(risk));

    const skeptic = await ask("Skeptic (pre-mortem)",
      "Assume it's 2 years later and this thesis failed. Write the strongest bear case and what we missed. " +
      'JSON: {"premortem":"","kill_criteria":[]}', valuation + risk);
    log("skeptic", JSON.parse(skeptic));

    const report = await ask("Lead Writer",
      "Synthesise everything into the initiation-note template: thesis, business, moat (Porter), financials, " +
      "valuation, bull/base/bear with target prices & probabilities, catalysts, risks, macro, recommendation. " +
      'JSON: {"recommendation":"","target":"","thesis":"","sections":{},"bull":"","base":"","bear":""}',
      data + valuation + risk + skeptic);
    const result = JSON.parse(report);
    log("writer", result);

    await sb.from("analyses").update({ status: "done", result, trace }).eq("id", run!.id);
    return json({ analysis_id: run!.id, result, trace });
  } catch (e) {
    return json({ error: String(e?.message ?? e) }, e?.message === "unauthorized" ? 401 : 500);
  }
});
