-- =====================================================================
-- Meridian — "brain" schema: pgvector RAG + portfolios + agent runs
-- Best practice per Supabase AI docs: text + embedding in one schema,
-- HNSW index, hybrid search with Reciprocal Rank Fusion, RLS everywhere.
-- =====================================================================

create extension if not exists vector with schema extensions;

-- ---------- Knowledge base (RAG) -------------------------------------
create table if not exists documents (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  title       text not null,
  source      text,                       -- filename / url / 'upload'
  kind        text default 'reference',   -- reference | financials | report
  created_at  timestamptz not null default now()
);

create table if not exists doc_chunks (
  id           bigint generated always as identity primary key,
  document_id  uuid not null references documents(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  chunk_index  int  not null,
  content      text not null,
  -- Supabase-native gte-small = 384 dims (change if you swap embedding models)
  embedding    vector(384),
  -- generated full-text column for keyword side of hybrid search
  fts          tsvector generated always as (to_tsvector('english', content)) stored,
  created_at   timestamptz not null default now()
);

-- HNSW recommended for <1M rows: one-time build cost, best recall.
create index if not exists doc_chunks_embedding_hnsw
  on doc_chunks using hnsw (embedding vector_cosine_ops);
create index if not exists doc_chunks_fts_gin
  on doc_chunks using gin (fts);
create index if not exists doc_chunks_user_idx on doc_chunks(user_id);

-- ---------- Hybrid search (semantic + keyword, fused with RRF) -------
-- score = w_sem * 1/(k+rank_sem) + w_fts * 1/(k+rank_fts)
create or replace function hybrid_search(
  query_text       text,
  query_embedding  vector(384),
  match_count      int  default 8,
  rrf_k            int  default 50,
  semantic_weight  float default 1.0,
  full_text_weight float default 1.0,
  owner            uuid default auth.uid()
)
returns table (id bigint, document_id uuid, content text, score float)
language sql stable
as $$
with sem as (
  select c.id, row_number() over (order by c.embedding <=> query_embedding) as r
  from doc_chunks c
  where c.user_id = owner and c.embedding is not null
  order by c.embedding <=> query_embedding
  limit least(match_count, 30) * 3
),
kw as (
  select c.id,
         row_number() over (order by ts_rank_cd(c.fts, websearch_to_tsquery('english', query_text)) desc) as r
  from doc_chunks c
  where c.user_id = owner
    and c.fts @@ websearch_to_tsquery('english', query_text)
  limit least(match_count, 30) * 3
)
select c.id, c.document_id, c.content,
       coalesce(semantic_weight / (rrf_k + sem.r), 0.0)
     + coalesce(full_text_weight / (rrf_k + kw.r), 0.0) as score
from doc_chunks c
left join sem on sem.id = c.id
left join kw  on kw.id  = c.id
where sem.id is not null or kw.id is not null
order by score desc
limit match_count;
$$;

-- ---------- Portfolios & holdings -----------------------------------
create table if not exists portfolios (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  name       text not null default 'My Portfolio',
  base_ccy   text not null default 'USD',
  risk       text not null default 'balanced',   -- conservative|balanced|growth|aggressive
  horizon    text not null default 'mid',
  created_at timestamptz not null default now()
);

create table if not exists holdings (
  id           bigint generated always as identity primary key,
  portfolio_id uuid not null references portfolios(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  ticker       text not null,
  market       text,
  sector       text,
  weight       numeric,        -- %
  shares       numeric,
  cost_basis   numeric,
  created_at   timestamptz not null default now()
);

-- ---------- Agent runs & chat (audit trail for the agentic layer) ----
create table if not exists analyses (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  portfolio_id uuid references portfolios(id) on delete set null,
  kind         text not null,            -- review | research | ratio
  subject      text,                     -- ticker or portfolio name
  status       text not null default 'queued', -- queued|running|done|error
  result       jsonb,                    -- final structured output
  trace        jsonb,                    -- per-agent steps (LangGraph-style audit)
  created_at   timestamptz not null default now()
);

create table if not exists conversations (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  title      text default 'New chat',
  created_at timestamptz not null default now()
);
create table if not exists messages (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  role            text not null,         -- user|assistant|system
  content         text not null,
  citations       jsonb,                 -- [{document_id, snippet}]
  created_at      timestamptz not null default now()
);

-- ---------- Row Level Security: each user sees only their own rows ---
alter table documents     enable row level security;
alter table doc_chunks    enable row level security;
alter table portfolios    enable row level security;
alter table holdings      enable row level security;
alter table analyses      enable row level security;
alter table conversations enable row level security;
alter table messages      enable row level security;

do $$
declare t text;
begin
  foreach t in array array['documents','doc_chunks','portfolios','holdings','analyses','conversations','messages']
  loop
    execute format('create policy "own_select_%1$s" on %1$s for select using (user_id = auth.uid())', t);
    execute format('create policy "own_insert_%1$s" on %1$s for insert with check (user_id = auth.uid())', t);
    execute format('create policy "own_update_%1$s" on %1$s for update using (user_id = auth.uid())', t);
    execute format('create policy "own_delete_%1$s" on %1$s for delete using (user_id = auth.uid())', t);
  end loop;
end $$;
