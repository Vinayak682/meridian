# Meridian — CFA-Level Multi-Market Research Terminal

A multi-market (US · UK · UAE · Singapore) equity terminal with a **Supabase brain**:
live TradingView market data, a CFA-grade analyst grounded in **your** documents via
RAG, an **auditable multi-agent** equity-research pipeline, and a personal portfolio
review engine.

> Status: the frontend terminal runs today (live market data, ratio engine, portfolio
> review). The **brain** (RAG + agents) is wired and ready to deploy to your own
> Supabase project — bring an Anthropic (Claude) API key. See [Quick start](#quick-start).

---

## Why this stack (best-in-class, not a prototype)

Chosen against the current open-source landscape — all well above 2,000★:

| Layer | Choice | Why | Stars |
|---|---|---|---|
| Brain / DB / auth | **Supabase** (Postgres + pgvector) | One schema for text **and** vectors, RLS, edge functions | ~75k★ |
| Retrieval | **pgvector HNSW + hybrid search (RRF)** | Supabase-documented best practice; semantic **and** keyword | — |
| RAG patterns | **RAGFlow / Dify** informed the pipeline | Deep doc parsing (RAGFlow), production RAG (Dify) | 70k / 138k★ |
| Agents | **LangGraph**-style graph (ported to TS edge fns) | Permissive licence, explicit auditable steps for finance | — |
| Finance reference | **FinGPT / FinRobot** | Domain prompts & eval patterns | 14k / 2k★ |
| Market data | **TradingView** embeds (live) + optional **MCP** fundamentals | Free live charts; `financial-datasets` / Twelve Data MCP to go live on fundamentals | — |

Full rationale and links in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Architecture

```
            ┌──────────────────────────────────────────────┐
  Browser   │  web/index.html  (terminal UI, TradingView)  │
            │  web/lib/meridian-brain.js  →  window.Brain   │
            └───────────────┬──────────────────────────────┘
                            │ supabase-js (JWT, RLS)
            ┌───────────────▼──────────────────────────────┐
 Supabase   │  Edge Functions (Deno):                       │
  (brain)   │   • ingest        chunk → embed → store       │
            │   • rag-query     hybrid_search → cited answer │
            │   • agent-research data→valn→risk→skeptic→write│
            ├──────────────────────────────────────────────┤
            │  Postgres + pgvector:                          │
            │   documents · doc_chunks(embedding, fts)       │
            │   portfolios · holdings · analyses(trace) ·    │
            │   conversations · messages   — all RLS-guarded │
            │   hybrid_search() = semantic ⊕ keyword (RRF)   │
            └──────────────────────────────────────────────┘
```

## Quick start

### 1. Push to GitHub (your step — I can't create the repo for you)
```bash
cd meridian
git init && git add . && git commit -m "Meridian: terminal + Supabase brain"
gh repo create meridian --private --source=. --push     # or create on github.com and push
```

### 2. Create the Supabase project + brain
```bash
supabase link --project-ref YOUR_REF        # after creating the project in the dashboard
supabase db push                            # applies migrations/0001_init.sql (pgvector, RLS, hybrid_search)
supabase secrets set ANTHROPIC_API_KEY=sk-ant-...  CHAT_MODEL=claude-sonnet-4-6
supabase functions deploy ingest rag-query agent-research
# Embeddings use Supabase-native gte-small — no embedding API key needed.
```
*(Or just say the word and I'll apply the migration + deploy the functions to your project through the connected Supabase tool.)*

### 3. Point the frontend at it
In `web/index.html`, before the brain script:
```html
<script>window.MERIDIAN_CONFIG = { url: "https://YOUR.supabase.co", anonKey: "YOUR_ANON_KEY" };</script>
<script type="module" src="lib/meridian-brain.js"></script>
```

### 4. Host it
Any static host for `web/` — **Vercel**, **Netlify**, **Cloudflare Pages**, or `supabase` hosting.
```bash
npm run dev        # local preview at http://localhost:5173
```

## How the brain works

- **Ingest** your reference PDFs/financials → chunked, embedded (Supabase-native `gte-small`, 384-dim), stored in `doc_chunks`.
- **Ask** → the question is embedded, `hybrid_search()` fuses semantic + keyword hits with Reciprocal Rank Fusion, and the analyst answers **with citations [n]** — never ungrounded.
- **Research a ticker** → a five-agent pipeline (data → valuation → risk → skeptic/pre-mortem → writer) fills the initiation-note template; every step is saved to `analyses.trace` for a full audit trail.
- **RLS** means every user only ever sees their own documents, portfolios and runs.

## Roadmap
- [x] Live multi-market terminal (TradingView) + ratio engine + portfolio review
- [x] Supabase brain: pgvector hybrid RAG, agentic research, RLS
- [ ] Wire the in-app CFA Analyst tab to `rag-query` (frontend hookup)
- [ ] MCP fundamentals layer → flip remaining "Sample" badges to live
- [ ] Streaming responses + reranking (Cohere/bge) for larger corpora

## Disclaimer
Analytical tooling, **not investment advice**. No guarantee of returns. Do your own diligence.
