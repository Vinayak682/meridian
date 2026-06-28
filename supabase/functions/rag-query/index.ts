// POST /rag-query  { question, conversation_id? }
// Hybrid-search the user's knowledge base, answer with citations, persist turn.
import { cors, json, userClient, requireUser, embed, chat, ANALYST_SYSTEM } from "../_shared/util.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const sb = userClient(req);
    const user = await requireUser(sb);
    const { question, conversation_id } = await req.json();
    if (!question) return json({ error: "question is required" }, 400);

    // 1) retrieve (semantic + keyword, fused with RRF in Postgres)
    const qEmbedding = await embed(question);
    const { data: hits, error } = await sb.rpc("hybrid_search", {
      query_text: question,
      query_embedding: qEmbedding,
      match_count: 8,
    });
    if (error) throw error;

    const context = (hits ?? [])
      .map((h: any, i: number) => `[${i + 1}] ${h.content}`)
      .join("\n\n");

    // 2) generate grounded answer
    const answer = await chat([
      { role: "system", content: ANALYST_SYSTEM },
      { role: "user", content: `CONTEXT:\n${context || "(no relevant passages found)"}\n\nQUESTION: ${question}` },
    ]);

    // 3) persist the turn (audit + history)
    const citations = (hits ?? []).map((h: any, i: number) => ({
      n: i + 1, document_id: h.document_id, snippet: h.content.slice(0, 160), score: h.score,
    }));
    if (conversation_id) {
      await sb.from("messages").insert([
        { conversation_id, user_id: user.id, role: "user", content: question },
        { conversation_id, user_id: user.id, role: "assistant", content: answer, citations },
      ]);
    }

    return json({ answer, citations });
  } catch (e) {
    return json({ error: String(e?.message ?? e) }, e?.message === "unauthorized" ? 401 : 500);
  }
});
