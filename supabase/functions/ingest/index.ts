// POST /ingest  { title, source?, kind?, text }
// Chunks the document, embeds each chunk, and stores it in the RAG brain.
import { cors, json, userClient, requireUser, embed, chunk } from "../_shared/util.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const sb = userClient(req);
    const user = await requireUser(sb);
    const { title, source = "upload", kind = "reference", text } = await req.json();
    if (!text || !title) return json({ error: "title and text are required" }, 400);

    const { data: doc, error: de } = await sb
      .from("documents")
      .insert({ user_id: user.id, title, source, kind })
      .select("id").single();
    if (de) throw de;

    const chunks = chunk(text);
    // embed sequentially to stay within rate limits; batch if you scale up
    const rows = [];
    for (let i = 0; i < chunks.length; i++) {
      const embedding = await embed(chunks[i]);
      rows.push({
        document_id: doc.id, user_id: user.id,
        chunk_index: i, content: chunks[i], embedding,
      });
    }
    const { error: ce } = await sb.from("doc_chunks").insert(rows);
    if (ce) throw ce;

    return json({ document_id: doc.id, chunks: rows.length });
  } catch (e) {
    return json({ error: String(e?.message ?? e) }, e?.message === "unauthorized" ? 401 : 500);
  }
});
