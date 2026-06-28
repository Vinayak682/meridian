# Meridian — Architecture & Tool Selection

This document records *why* each component was chosen, grounded in the 2025–26
open-source landscape (repos verified by GitHub stars), and how the pieces fit.

## Design principles
1. **Grounded, not generative-from-nothing.** Every analyst claim cites a retrieved
   passage. No ungrounded numbers.
2. **Auditable agents.** Each agent step is persisted (`analyses.trace`) so a human can
   inspect the reasoning — non-negotiable for finance.
3. **One brain, one security model.** Text, vectors, portfolios and runs live in one
   Postgres with Row Level Security; a user can only ever read their own rows.
4. **Honest data boundaries.** Market prices are live (TradingView); fundamentals and the
   knowledge base are user-supplied or key-gated, and labelled as such.

## Component decisions

### Database & vectors — Supabase + pgvector (~75k★)
Storing the embedding next to the source text in the same relational schema enables
**hybrid** semantic + keyword querying and fine-grained **RLS** on the vector search
itself. HNSW is recommended for <1M rows (one-time build cost, best recall). See
`migrations/0001_init.sql` → `hybrid_search()`.

### Retrieval — hybrid search with Reciprocal Rank Fusion
`score = w_sem · 1/(k+rank_sem) + w_kw · 1/(k+rank_kw)`. Semantic side via
`embedding <=> query` (cosine), keyword side via `tsvector`/`websearch_to_tsquery`.
RRF is robust and needs no score calibration between the two retrievers.

### RAG patterns — RAGFlow (70k★) & Dify (138k★)
We don't embed these wholesale (they're full platforms); we adopt their proven shape:
deep document parsing + chunking (RAGFlow) and a production ingest→embed→retrieve→generate
pipeline (Dify). Our edge functions implement the minimal, dependency-light version.

### Agents — LangGraph-style graph (permissive licence)
LangGraph's explicit, stateful graph maps cleanly to an auditable finance pipeline with
branch points (bull/base/bear) and rollback. We port the *pattern* into typed Deno edge
functions (`agent-research`) to avoid a heavy runtime: nodes = data → valuation → risk →
skeptic(pre-mortem) → writer, each an LLM call, full trace saved.

### Finance domain — FinGPT (14k★) / FinRobot (2k★)
Inform the analyst system prompt and the report template (initiation-note structure,
bull/base/bear, pre-mortem). Optional path: swap the hosted LLM for a self-hosted FinGPT.

### Market data — TradingView + MCP (optional)
Live charts/heatmaps/screener via free TradingView embeds. To make **fundamentals** live,
add a Model Context Protocol server — `financial-datasets/mcp-server`, Twelve Data, or
Alpha Vantage MCP — behind the data layer; this flips the remaining "Sample" badges.

## Data flow (RAG query)
```
question ──embed──► query_embedding
        └─keyword─► websearch_to_tsquery
                         │
                  hybrid_search()  ── top-k chunks (RRF) ──► LLM (ANALYST_SYSTEM + CONTEXT)
                                                                   │
                                              answer + citations[] ┘ ──► messages (history)
```

## Security
- All tables RLS-on; policies = `user_id = auth.uid()` for select/insert/update/delete.
- Edge functions use the caller's JWT (`userClient`), so RLS is enforced end-to-end.
- Secrets (Anthropic/Claude key) live only in Supabase function env, never in the browser.
- Embeddings run on Supabase-native `gte-small` inside the edge runtime — no embedding API key leaves the platform.

## Verified references
- Supabase: pgvector, automatic embeddings, hybrid search, RAG-with-permissions docs.
- RAGFlow `infiniflow/ragflow` · Dify `langgenius/dify` · LangGraph (LangChain).
- FinGPT `AI4Finance-Foundation/FinGPT` · FinRobot `ai4finance-foundation/finrobot`.
- MCP `modelcontextprotocol/servers` · `financial-datasets/mcp-server` · `wong2/awesome-mcp-servers`.
