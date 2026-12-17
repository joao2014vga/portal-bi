-- =====================================================================
-- PORTAL BI — Schema do banco (Supabase / Postgres)
--
-- Tudo usa o prefixo "bi_" para conviver com outros sistemas no mesmo
-- projeto Supabase (ex.: uma tabela "profiles" que já exista).
-- Este script NÃO altera tabelas, funções ou triggers de outros sistemas
-- (única exceção: um gatilho de notificação em "lancamentos", do Informativo
-- — ver seção 5) e pode ser rodado mais de uma vez com segurança.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. TABELAS
-- ---------------------------------------------------------------------

-- Usuários com acesso ao portal (1:1 com auth.users).
-- Só quem tem linha aqui consegue entrar no portal.
create table if not exists public.bi_perfis (
  id          uuid primary key references auth.users (id) on delete cascade,
  nome        text not null default '',
  email       text not null default '',
  is_admin    boolean not null default false,
  ativo       boolean not null default true,
  created_at  timestamptz not null default now()
);
-- "File manager": sobe e gerencia os arquivos da seção 6 sem ser ADM
alter table public.bi_perfis add column if not exists gerencia_arquivos boolean not null default false;

create table if not exists public.bi_categorias (
  id          bigint generated always as identity primary key,
  nome        text not null unique,
  ordem       int  not null default 0,
  created_at  timestamptz not null default now()
);

create table if not exists public.bi_dashboards (
  id              bigint generated always as identity primary key,
  categoria_id    bigint references public.bi_categorias (id) on delete set null,
  titulo          text not null,
  descricao       text,
  link            text not null,                 -- URL de incorporação do Power BI
  nota            text,                          -- ex.: "Dados de outubro em validação"
  nota_tipo       text not null default 'info'
                  check (nota_tipo in ('info', 'alerta', 'critico')),
  atualizado_em   timestamptz,                   -- última atualização dos dados
  frequencia      text not null default 'diaria'
                  check (frequencia in ('horaria', 'diaria', 'semanal', 'mensal', 'manual')),
  ativo           boolean not null default true,
  ordem           int not null default 0,
  created_at      timestamptz not null default now()
);

-- Quais usuários podem ver quais dashboards
create table if not exists public.bi_acessos (
  user_id       uuid   not null references public.bi_perfis (id) on delete cascade,
  dashboard_id  bigint not null references public.bi_dashboards (id) on delete cascade,
  primary key (user_id, dashboard_id)
);
create index if not exists bi_acessos_dash_idx on public.bi_acessos (dashboard_id);

-- Mural de avisos e banner de destaque
create table if not exists public.bi_avisos (
  id          bigint generated always as identity primary key,
  tipo        text not null default 'mural' check (tipo in ('mural', 'banner')),
  nivel       text not null default 'info'  check (nivel in ('info', 'alerta', 'critico')),
  titulo      text not null,
  conteudo    text,
  imagem_url  text,
  link        text,
  inicio      timestamptz not null default now(),
  fim         timestamptz,                       -- null = sem data para sair
  ativo       boolean not null default true,
  created_by  uuid references public.bi_perfis (id) on delete set null,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 2. FUNÇÕES AUXILIARES
-- ---------------------------------------------------------------------

-- Usuário logado é administrador ativo do portal?
create or replace function public.bi_is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select p.is_admin and p.ativo from public.bi_perfis p where p.id = auth.uid()),
    false
  );
$$;

-- Usuário logado tem acesso ativo ao portal?
create or replace function public.bi_is_ativo()
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select p.ativo from public.bi_perfis p where p.id = auth.uid()), false);
$$;

-- Usuário logado pode gerenciar os arquivos para download? (ADM ou File manager)
create or replace function public.bi_gerencia_arquivos()
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select (p.is_admin or p.gerencia_arquivos) and p.ativo from public.bi_perfis p where p.id = auth.uid()),
    false
  );
$$;

-- Impede que um usuário comum se promova a ADM ou se reative
create or replace function public.bi_protege_perfil()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is not null and not public.bi_is_admin() then
    new.is_admin := old.is_admin;
    new.gerencia_arquivos := old.gerencia_arquivos;
    new.ativo    := old.ativo;
    new.email    := old.email;
  end if;
  return new;
end;
$$;

drop trigger if exists bi_perfis_protege on public.bi_perfis;
create trigger bi_perfis_protege
  before update on public.bi_perfis
  for each row execute function public.bi_protege_perfil();

-- ---------------------------------------------------------------------
-- 3. SEGURANÇA (Row Level Security)
-- ---------------------------------------------------------------------
alter table public.bi_perfis     enable row level security;
alter table public.bi_categorias enable row level security;
alter table public.bi_dashboards enable row level security;
alter table public.bi_acessos    enable row level security;
alter table public.bi_avisos     enable row level security;

-- PERFIS: cada um vê o próprio; ADM vê e altera todos; o File manager vê a
-- lista (só leitura) para escolher quem baixa cada arquivo
drop policy if exists bi_perfis_select on public.bi_perfis;
create policy bi_perfis_select on public.bi_perfis for select to authenticated
  using (id = auth.uid() or public.bi_is_admin() or public.bi_gerencia_arquivos());

drop policy if exists bi_perfis_update on public.bi_perfis;
create policy bi_perfis_update on public.bi_perfis for update to authenticated
  using (id = auth.uid() or public.bi_is_admin())
  with check (id = auth.uid() or public.bi_is_admin());
-- (inclusão/exclusão de perfis acontece pela Edge Function bi-admin-users)

-- CATEGORIAS: usuários do portal leem; ADM escreve
drop policy if exists bi_categorias_select on public.bi_categorias;
create policy bi_categorias_select on public.bi_categorias for select to authenticated
  using (public.bi_is_ativo());

drop policy if exists bi_categorias_admin on public.bi_categorias;
create policy bi_categorias_admin on public.bi_categorias for all to authenticated
  using (public.bi_is_admin()) with check (public.bi_is_admin());

-- DASHBOARDS: usuário vê só os liberados (e ativos); ADM vê todos
drop policy if exists bi_dashboards_select on public.bi_dashboards;
create policy bi_dashboards_select on public.bi_dashboards for select to authenticated
  using (
    public.bi_is_admin()
    or (
      ativo and public.bi_is_ativo() and exists (
        select 1 from public.bi_acessos a
        where a.dashboard_id = bi_dashboards.id and a.user_id = auth.uid()
      )
    )
  );

drop policy if exists bi_dashboards_admin on public.bi_dashboards;
create policy bi_dashboards_admin on public.bi_dashboards for all to authenticated
  using (public.bi_is_admin()) with check (public.bi_is_admin());

-- ACESSOS: usuário vê os próprios; ADM gerencia
drop policy if exists bi_acessos_select on public.bi_acessos;
create policy bi_acessos_select on public.bi_acessos for select to authenticated
  using (user_id = auth.uid() or public.bi_is_admin());

drop policy if exists bi_acessos_admin on public.bi_acessos;
create policy bi_acessos_admin on public.bi_acessos for all to authenticated
  using (public.bi_is_admin()) with check (public.bi_is_admin());

-- AVISOS: usuários do portal veem os vigentes; ADM gerencia todos
drop policy if exists bi_avisos_select on public.bi_avisos;
create policy bi_avisos_select on public.bi_avisos for select to authenticated
  using (
    public.bi_is_admin()
    or (public.bi_is_ativo() and ativo and inicio <= now() and (fim is null or fim > now()))
  );

drop policy if exists bi_avisos_admin on public.bi_avisos;
create policy bi_avisos_admin on public.bi_avisos for all to authenticated
  using (public.bi_is_admin()) with check (public.bi_is_admin());

-- ---------------------------------------------------------------------
-- 4. STORAGE — imagens dos avisos (bucket público para leitura)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('bi-avisos', 'bi-avisos', true)
on conflict (id) do nothing;

drop policy if exists bi_avisos_img_insert on storage.objects;
create policy bi_avisos_img_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'bi-avisos' and public.bi_is_admin());

drop policy if exists bi_avisos_img_update on storage.objects;
create policy bi_avisos_img_update on storage.objects for update to authenticated
  using (bucket_id = 'bi-avisos' and public.bi_is_admin());

drop policy if exists bi_avisos_img_delete on storage.objects;
create policy bi_avisos_img_delete on storage.objects for delete to authenticated
  using (bucket_id = 'bi-avisos' and public.bi_is_admin());

-- ---------------------------------------------------------------------
-- 5. NOTIFICAÇÕES (sininho no topo do portal)
-- Geradas automaticamente pelo banco:
--   - quando a data de atualização de um painel avança (botão ↻ na
--     Administração ou "Last data refresh" no formulário);
--   - a cada New Entry no Informativo (tabela lancamentos), para quem tem
--     acesso ao painel do Informativo (link contendo "informativo-diario").
-- Cada usuário só vê as notificações dos painéis que ele pode ver.
-- ---------------------------------------------------------------------
create table if not exists public.bi_notificacoes (
  id            bigint generated always as identity primary key,
  dashboard_id  bigint not null references public.bi_dashboards (id) on delete cascade,
  titulo        text not null,
  mensagem      text,
  autor         uuid default auth.uid(),            -- quem causou (não recebe aviso de si mesmo)
  created_at    timestamptz not null default now()
);
create index if not exists bi_notificacoes_criada_idx on public.bi_notificacoes (created_at desc);

-- Até quando o usuário já viu as notificações (abriu o sininho)
alter table public.bi_perfis add column if not exists notif_vistas_em timestamptz not null default now();

alter table public.bi_notificacoes enable row level security;

-- A subconsulta em bi_dashboards passa pelo RLS dela: vê a notificação
-- quem vê o painel
drop policy if exists bi_notificacoes_select on public.bi_notificacoes;
create policy bi_notificacoes_select on public.bi_notificacoes for select to authenticated
  using (exists (select 1 from public.bi_dashboards d where d.id = dashboard_id));

-- Painel atualizado. Ignora datas antigas preenchidas à mão (mais de 1 h atrás).
create or replace function public.bi_notifica_dashboard()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- a publicação do Position marca vários painéis de uma vez e avisa só por um
  if coalesce(current_setting('bi.sem_notificacao', true), '') = '1' then
    return new;
  end if;
  if new.atualizado_em is not null
     and new.atualizado_em > coalesce(old.atualizado_em, '-infinity'::timestamptz)
     and new.atualizado_em > now() - interval '1 hour' then
    insert into public.bi_notificacoes (dashboard_id, titulo)
    values (new.id, new.titulo || ' was updated');
  end if;
  return new;
end;
$$;

drop trigger if exists bi_dashboards_notifica on public.bi_dashboards;
create trigger bi_dashboards_notifica
  after update of atualizado_em on public.bi_dashboards
  for each row execute function public.bi_notifica_dashboard();

-- New Entry no Informativo. Lê os campos via jsonb (não quebra se a tabela
-- mudar) e nunca impede o lançamento: qualquer erro aqui é ignorado.
create or replace function public.bi_notifica_lancamento()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  j     jsonb := to_jsonb(new);
  autor text;
begin
  begin
    select nullif(split_part(p.nome, ' ', 1), '') into autor
      from public.bi_perfis p where p.id = auth.uid();

    insert into public.bi_notificacoes (dashboard_id, titulo, mensagem)
    select d.id, d.titulo || ' — new entry',
           concat_ws(' · ',
             case j->>'tipo' when 'COMPRA' then 'Purchase' when 'VENDA' then 'Sale' else j->>'tipo' end,
             case when j->>'sacas' is not null then round((j->>'sacas')::numeric)::text || ' bags' end,
             nullif(j->>'qual', ''),
             nullif(j->>'especie', ''),
             case when autor is not null then 'by ' || autor end)
      from public.bi_dashboards d
     where d.link ilike '%informativo-diario%';
  exception when others then
    raise warning 'bi_notifica_lancamento: %', sqlerrm;
  end;
  return new;
end;
$$;

-- Só acrescenta um gatilho AFTER INSERT em lancamentos (tabela do
-- Informativo); não altera colunas nem dados dela.
do $$
begin
  if to_regclass('public.lancamentos') is not null then
    execute 'drop trigger if exists bi_lancamentos_notifica on public.lancamentos';
    execute 'create trigger bi_lancamentos_notifica after insert on public.lancamentos
             for each row execute function public.bi_notifica_lancamento()';
  end if;
end;
$$;

-- Tempo real: quem está com o portal aberto recebe o aviso na hora
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'bi_notificacoes') then
    alter publication supabase_realtime add table public.bi_notificacoes;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. ARQUIVOS PARA DOWNLOAD (ex.: planilha de Position)
-- O ADM sobe o arquivo; os usuários liberados baixam por um link
-- temporário. Bucket privado: ninguém baixa sem login e permissão.
-- ---------------------------------------------------------------------
create table if not exists public.bi_arquivos (
  id             bigint generated always as identity primary key,
  titulo         text not null,
  descricao      text,
  caminho        text not null,                    -- objeto no bucket bi-arquivos
  nome_arquivo   text not null,                    -- nome original, usado no download
  tamanho        bigint,
  atualizado_em  timestamptz not null default now(),
  ativo          boolean not null default true,
  ordem          int not null default 0,
  created_at     timestamptz not null default now()
);

create table if not exists public.bi_arquivo_acessos (
  user_id     uuid   not null references public.bi_perfis (id) on delete cascade,
  arquivo_id  bigint not null references public.bi_arquivos (id) on delete cascade,
  primary key (user_id, arquivo_id)
);
create index if not exists bi_arquivo_acessos_arq_idx on public.bi_arquivo_acessos (arquivo_id);

alter table public.bi_arquivos        enable row level security;
alter table public.bi_arquivo_acessos enable row level security;

drop policy if exists bi_arquivos_select on public.bi_arquivos;
-- Gerenciar = ADM ou File manager (bi_gerencia_arquivos)
create policy bi_arquivos_select on public.bi_arquivos for select to authenticated
  using (
    public.bi_gerencia_arquivos()
    or (
      ativo and public.bi_is_ativo() and exists (
        select 1 from public.bi_arquivo_acessos a
        where a.arquivo_id = bi_arquivos.id and a.user_id = auth.uid()
      )
    )
  );

drop policy if exists bi_arquivos_admin on public.bi_arquivos;
create policy bi_arquivos_admin on public.bi_arquivos for all to authenticated
  using (public.bi_gerencia_arquivos()) with check (public.bi_gerencia_arquivos());

drop policy if exists bi_arquivo_acessos_select on public.bi_arquivo_acessos;
create policy bi_arquivo_acessos_select on public.bi_arquivo_acessos for select to authenticated
  using (user_id = auth.uid() or public.bi_gerencia_arquivos());

drop policy if exists bi_arquivo_acessos_admin on public.bi_arquivo_acessos;
create policy bi_arquivo_acessos_admin on public.bi_arquivo_acessos for all to authenticated
  using (public.bi_gerencia_arquivos()) with check (public.bi_gerencia_arquivos());

-- Bucket privado, até 50 MB por arquivo
insert into storage.buckets (id, name, public, file_size_limit)
values ('bi-arquivos', 'bi-arquivos', false, 52428800)
on conflict (id) do nothing;

-- Baixa quem vê o registro em bi_arquivos (a subconsulta passa pelo RLS dela)
drop policy if exists bi_arquivos_obj_select on storage.objects;
create policy bi_arquivos_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'bi-arquivos'
         and exists (select 1 from public.bi_arquivos a where a.caminho = storage.objects.name));

drop policy if exists bi_arquivos_obj_insert on storage.objects;
create policy bi_arquivos_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'bi-arquivos' and public.bi_gerencia_arquivos());

drop policy if exists bi_arquivos_obj_update on storage.objects;
create policy bi_arquivos_obj_update on storage.objects for update to authenticated
  using (bucket_id = 'bi-arquivos' and public.bi_gerencia_arquivos());

drop policy if exists bi_arquivos_obj_delete on storage.objects;
create policy bi_arquivos_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'bi-arquivos' and public.bi_gerencia_arquivos());

-- Notificações também para arquivos (novo ou substituído)
alter table public.bi_notificacoes alter column dashboard_id drop not null;
alter table public.bi_notificacoes add column if not exists
  arquivo_id bigint references public.bi_arquivos (id) on delete cascade;

-- Substitui a política da seção 5: vê a notificação quem vê o painel ou o arquivo
drop policy if exists bi_notificacoes_select on public.bi_notificacoes;
create policy bi_notificacoes_select on public.bi_notificacoes for select to authenticated
  using (
    (dashboard_id is not null and exists (select 1 from public.bi_dashboards d where d.id = dashboard_id))
    or (arquivo_id is not null and exists (select 1 from public.bi_arquivos a where a.id = arquivo_id))
  );

create or replace function public.bi_notifica_arquivo()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.ativo and (tg_op = 'INSERT' or new.atualizado_em > old.atualizado_em) then
    insert into public.bi_notificacoes (arquivo_id, titulo, mensagem)
    values (new.id, new.titulo || case when tg_op = 'INSERT' then ' is available' else ' was updated' end,
            'File ready to download');
  end if;
  return new;
end;
$$;

drop trigger if exists bi_arquivos_notifica on public.bi_arquivos;
create trigger bi_arquivos_notifica
  after insert or update of atualizado_em on public.bi_arquivos
  for each row execute function public.bi_notifica_arquivo();

-- ---------------------------------------------------------------------
-- 7. POSITION (painéis desenhados pelo próprio portal)
-- O ADM ou File manager sobe a planilha diária "Brascof Position Overview";
-- o portal lê no navegador e grava aqui, de uma vez, pela função
-- bi_position_publicar. Os painéis são cadastrados em bi_dashboards com
-- link "portal:position-..." e o acesso segue bi_acessos, como os demais.
-- ---------------------------------------------------------------------
-- Uma linha por publicação: resumo (posição por mês, física, variação) — fica
-- o histórico para os gráficos de evolução
create table if not exists public.bi_position_cargas (
  id            bigint generated always as identity primary key,
  data_ref      date not null,                     -- "updated as of" da planilha
  nome_arquivo  text not null,
  resumo        jsonb not null,
  enviado_por   text,
  created_by    uuid default auth.uid() references public.bi_perfis (id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists bi_position_cargas_data_idx on public.bi_position_cargas (data_ref desc, id desc);

-- Contratos em aberto da última publicação (substituídos a cada upload)
create table if not exists public.bi_position_detalhe (
  tipo        text primary key,                    -- purchases | expsales | intsales | inventory
  carga_id    bigint references public.bi_position_cargas (id) on delete cascade,
  linhas      jsonb not null,
  updated_at  timestamptz not null default now()
);

-- Usuário vê algum painel ativo cujo link contém `trecho`? (ADM vê todos)
create or replace function public.bi_ve_painel(trecho text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.bi_is_admin() or (public.bi_is_ativo() and exists (
    select 1 from public.bi_acessos a join public.bi_dashboards d on d.id = a.dashboard_id
    where a.user_id = auth.uid() and d.ativo and d.link ilike '%' || trecho || '%'
  ));
$$;

alter table public.bi_position_cargas  enable row level security;
alter table public.bi_position_detalhe enable row level security;

-- Resumo: quem vê qualquer painel do Position. Detalhes: cada conjunto só para
-- quem vê o painel que o usa (contratos em aberto, histórico de vendas, de compras).
drop policy if exists bi_position_cargas_select on public.bi_position_cargas;
create policy bi_position_cargas_select on public.bi_position_cargas for select to authenticated
  using (public.bi_ve_painel('portal:position-') or public.bi_gerencia_arquivos());

drop policy if exists bi_position_detalhe_select on public.bi_position_detalhe;
create policy bi_position_detalhe_select on public.bi_position_detalhe for select to authenticated
  using (
    public.bi_gerencia_arquivos()
    -- histórico de vendas: Export Sales e Export Sale Diffs
    or (tipo = 'vendas' and (public.bi_ve_painel('portal:position-sales') or public.bi_ve_painel('portal:position-diffs')))
    or (tipo = 'compras' and public.bi_ve_painel('portal:position-purchases'))
    or (tipo not in ('vendas', 'compras') and public.bi_ve_painel('portal:position-contracts'))
  );
-- (gravação só pela função abaixo)

-- versão antiga (sem o alerta de fixação)
drop function if exists public.bi_position_publicar(date, text, jsonb, jsonb);

-- p_alerta: texto do alerta de fixação (contratos vencidos ou a vencer); vira
-- notificação para quem vê o painel Open Contracts
create or replace function public.bi_position_publicar(p_data_ref date, p_nome text, p_resumo jsonb, p_detalhes jsonb, p_alerta text default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  v_id bigint;
  v_tipo text;
begin
  if not public.bi_gerencia_arquivos() then
    raise exception 'Access denied';
  end if;
  insert into public.bi_position_cargas (data_ref, nome_arquivo, resumo, enviado_por)
  values (p_data_ref, p_nome, p_resumo,
          (select nullif(split_part(nome, ' ', 1), '') from public.bi_perfis where id = auth.uid()))
  returning id into v_id;

  for v_tipo in select jsonb_object_keys(p_detalhes) loop
    insert into public.bi_position_detalhe (tipo, carga_id, linhas, updated_at)
    values (v_tipo, v_id, p_detalhes -> v_tipo, now())
    on conflict (tipo) do update set carga_id = excluded.carga_id, linhas = excluded.linhas, updated_at = now();
  end loop;

  -- marca os painéis como atualizados; só o Overview gera notificação
  perform set_config('bi.sem_notificacao', '1', true);
  update public.bi_dashboards set atualizado_em = now()
   where link like 'portal:position-%' and link <> 'portal:position-overview';
  perform set_config('bi.sem_notificacao', '', true);
  update public.bi_dashboards set atualizado_em = now() where link = 'portal:position-overview';

  if nullif(trim(p_alerta), '') is not null then
    insert into public.bi_notificacoes (dashboard_id, titulo, mensagem)
    select id, 'Fixation alert', left(p_alerta, 300) from public.bi_dashboards where link = 'portal:position-contracts';
  end if;
  return v_id;
end;
$$;

revoke all on function public.bi_position_publicar(date, text, jsonb, jsonb, text) from public, anon;
grant execute on function public.bi_position_publicar(date, text, jsonb, jsonb, text) to authenticated;

-- Categoria "Position" e os três painéis (só cria o que ainda não existe;
-- depois libere o acesso de cada usuário na Administração)
insert into public.bi_categorias (nome, ordem)
select 'Position', 0
where not exists (select 1 from public.bi_categorias where nome = 'Position');

insert into public.bi_dashboards (categoria_id, titulo, descricao, link, frequencia, ativo, ordem)
select c.id, v.titulo, v.descricao, v.link, 'diaria', true, v.ordem
from public.bi_categorias c,
     (values
       ('Position Overview', 'Net position by term month and change vs the previous position — Arabica, Robusta, Exportable and Low Grade.', 'portal:position-overview', 1),
       ('Physical Position', 'Physical position by month and running balance by quality.', 'portal:position-physical', 2),
       ('Open Contracts', 'Open purchases, export and domestic sales, and inventory, contract by contract.', 'portal:position-contracts', 3),
       ('Export Sales', 'Shipped volume, revenue and sale diff, crop over crop, by client and quality.', 'portal:position-sales', 4),
       ('Purchases', 'Purchased volume, value and purchase diff, crop over crop, by supplier and quality.', 'portal:position-purchases', 5),
       ('Export Sale Diffs', 'Average sale diff by month and quality, by inclusion date or EOM Ship.', 'portal:position-diffs', 6)
     ) as v (titulo, descricao, link, ordem)
where c.nome = 'Position'
  and not exists (select 1 from public.bi_dashboards d where d.link = v.link);

-- ---------------------------------------------------------------------
-- 9. POSITION PELA API DO DIGISUL
-- A sincronização (brascof-api, /api/position-sync) busca as consultas do
-- Digisul, executa as fórmulas da planilha (o "modelo", guardado a cada
-- upload) e grava aqui com fonte = 'api'. A planilha continua gravando com
-- fonte = 'planilha'; bi_config.position_fonte diz qual das duas os painéis
-- mostram. Pré-requisito: seção 7.
-- ---------------------------------------------------------------------
alter table public.bi_position_cargas add column if not exists fonte text not null default 'planilha';
alter table public.bi_position_cargas drop constraint if exists bi_position_cargas_fonte_check;
alter table public.bi_position_cargas add constraint bi_position_cargas_fonte_check check (fonte in ('planilha', 'api'));
-- a API grava várias vezes por dia: fica só a última de cada dia
create unique index if not exists bi_position_cargas_api_dia on public.bi_position_cargas (data_ref) where fonte = 'api';

alter table public.bi_position_detalhe add column if not exists fonte text not null default 'planilha';
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'bi_position_detalhe_pkey'
             and array_length(conkey, 1) = 1) then
    alter table public.bi_position_detalhe drop constraint bi_position_detalhe_pkey;
    alter table public.bi_position_detalhe add primary key (fonte, tipo);
  end if;
end $$;

-- Modelo da planilha (fórmulas das abas de resumo, títulos das abas base, tabela
-- List) + as operações de futuros da aba OpenFutures, que não existem na API.
create table if not exists public.bi_position_modelo (
  id            int primary key default 1 check (id = 1),
  modelo        jsonb not null,
  nome_arquivo  text,
  enviado_por   text,
  atualizado_em timestamptz not null default now()
);
alter table public.bi_position_modelo enable row level security;
drop policy if exists bi_position_modelo_select on public.bi_position_modelo;
create policy bi_position_modelo_select on public.bi_position_modelo for select to authenticated
  using (public.bi_gerencia_arquivos());

-- Configurações simples do portal (chave → valor)
create table if not exists public.bi_config (
  chave         text primary key,
  valor         jsonb not null,
  atualizado_em timestamptz not null default now()
);
alter table public.bi_config enable row level security;
drop policy if exists bi_config_select on public.bi_config;
create policy bi_config_select on public.bi_config for select to authenticated using (public.bi_is_ativo());
insert into public.bi_config (chave, valor) values ('position_fonte', '"planilha"') on conflict (chave) do nothing;

-- Upload da planilha: igual ao anterior, agora gravando os contratos com fonte = 'planilha'
create or replace function public.bi_position_publicar(p_data_ref date, p_nome text, p_resumo jsonb, p_detalhes jsonb, p_alerta text default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  v_id bigint;
  v_tipo text;
begin
  if not public.bi_gerencia_arquivos() then
    raise exception 'Access denied';
  end if;
  insert into public.bi_position_cargas (data_ref, nome_arquivo, resumo, enviado_por)
  values (p_data_ref, p_nome, p_resumo,
          (select nullif(split_part(nome, ' ', 1), '') from public.bi_perfis where id = auth.uid()))
  returning id into v_id;

  for v_tipo in select jsonb_object_keys(p_detalhes) loop
    insert into public.bi_position_detalhe (fonte, tipo, carga_id, linhas, updated_at)
    values ('planilha', v_tipo, v_id, p_detalhes -> v_tipo, now())
    on conflict (fonte, tipo) do update set carga_id = excluded.carga_id, linhas = excluded.linhas, updated_at = now();
  end loop;

  -- painéis e notificações só acompanham a fonte que está valendo
  if (select valor #>> '{}' from public.bi_config where chave = 'position_fonte') is distinct from 'api' then
    perform set_config('bi.sem_notificacao', '1', true);
    update public.bi_dashboards set atualizado_em = now()
     where link like 'portal:position-%' and link <> 'portal:position-overview';
    perform set_config('bi.sem_notificacao', '', true);
    update public.bi_dashboards set atualizado_em = now() where link = 'portal:position-overview';

    if nullif(trim(p_alerta), '') is not null then
      insert into public.bi_notificacoes (dashboard_id, titulo, mensagem)
      select id, 'Fixation alert', left(p_alerta, 300) from public.bi_dashboards where link = 'portal:position-contracts';
    end if;
  end if;
  return v_id;
end;
$$;

-- Modelo e futuros: gravados a cada upload da planilha
create or replace function public.bi_position_salvar_modelo(p_modelo jsonb, p_nome text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.bi_gerencia_arquivos() then
    raise exception 'Access denied';
  end if;
  insert into public.bi_position_modelo (id, modelo, nome_arquivo, enviado_por, atualizado_em)
  values (1, p_modelo, p_nome, (select nullif(split_part(nome, ' ', 1), '') from public.bi_perfis where id = auth.uid()), now())
  on conflict (id) do update set modelo = excluded.modelo, nome_arquivo = excluded.nome_arquivo,
    enviado_por = excluded.enviado_por, atualizado_em = now();
end;
$$;
revoke all on function public.bi_position_salvar_modelo(jsonb, text) from public, anon;
grant execute on function public.bi_position_salvar_modelo(jsonb, text) to authenticated;

-- Resultado da API: só o servidor (chave service_role) grava. Uma carga por dia,
-- atualizada a cada sincronização; notifica só quando a API é a fonte oficial,
-- e no máximo uma vez por dia.
create or replace function public.bi_position_publicar_api(p_data_ref date, p_resumo jsonb, p_detalhes jsonb, p_origem text, p_alerta text default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  v_id bigint;
  v_tipo text;
  v_novo_dia boolean;
begin
  v_novo_dia := not exists (select 1 from public.bi_position_cargas where fonte = 'api' and data_ref = p_data_ref);
  insert into public.bi_position_cargas (data_ref, nome_arquivo, resumo, enviado_por, fonte, created_by)
  values (p_data_ref, 'Digisul API', p_resumo, p_origem, 'api', null)
  on conflict (data_ref) where fonte = 'api'
  do update set resumo = excluded.resumo, enviado_por = excluded.enviado_por, created_at = now()
  returning id into v_id;

  for v_tipo in select jsonb_object_keys(p_detalhes) loop
    insert into public.bi_position_detalhe (fonte, tipo, carga_id, linhas, updated_at)
    values ('api', v_tipo, v_id, p_detalhes -> v_tipo, now())
    on conflict (fonte, tipo) do update set carga_id = excluded.carga_id, linhas = excluded.linhas, updated_at = now();
  end loop;

  if (select valor #>> '{}' from public.bi_config where chave = 'position_fonte') = 'api' then
    perform set_config('bi.sem_notificacao', '1', true);
    update public.bi_dashboards set atualizado_em = now() where link like 'portal:position-%';
    perform set_config('bi.sem_notificacao', '', true);
    if v_novo_dia then
      update public.bi_dashboards set atualizado_em = now() where link = 'portal:position-overview';
      if nullif(trim(p_alerta), '') is not null then
        insert into public.bi_notificacoes (dashboard_id, titulo, mensagem)
        select id, 'Fixation alert', left(p_alerta, 300) from public.bi_dashboards where link = 'portal:position-contracts';
      end if;
    end if;
  end if;
  return v_id;
end;
$$;
revoke all on function public.bi_position_publicar_api(date, jsonb, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.bi_position_publicar_api(date, jsonb, jsonb, text, text) to service_role;

-- Qual fonte os painéis mostram (só ADM troca)
create or replace function public.bi_position_definir_fonte(p_fonte text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.bi_is_admin() then
    raise exception 'Access denied';
  end if;
  if p_fonte not in ('planilha', 'api') then
    raise exception 'Invalid source';
  end if;
  insert into public.bi_config (chave, valor, atualizado_em) values ('position_fonte', to_jsonb(p_fonte), now())
  on conflict (chave) do update set valor = excluded.valor, atualizado_em = now();
end;
$$;
revoke all on function public.bi_position_definir_fonte(text) from public, anon;
grant execute on function public.bi_position_definir_fonte(text) to authenticated;

-- (o agendamento está na seção 10)

-- ---------------------------------------------------------------------
-- 10. AGENDAMENTO DA ATUALIZAÇÃO PELO DIGISUL
-- De 2 em 2 horas, das 7h às 19h (horário de Brasília), de segunda a sexta.
-- O Supabase chama a brascof-api com um segredo gerado aqui mesmo e guardado
-- no Vault; a brascof-api confere o segredo pela função abaixo. Ninguém
-- precisa copiar senha. Pré-requisito: seção 9. Pode rodar de novo à vontade.
-- ---------------------------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'position_cron_secret') then
    perform vault.create_secret(gen_random_uuid()::text || gen_random_uuid()::text, 'position_cron_secret',
                                'Chamada agendada da brascof-api /api/position-sync');
  end if;
end $$;

-- A brascof-api (chave service_role) pergunta se o segredo recebido confere
create or replace function public.bi_position_confere_cron(p_segredo text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'position_cron_secret' and decrypted_secret = p_segredo);
$$;
revoke all on function public.bi_position_confere_cron(text) from public, anon, authenticated;
grant execute on function public.bi_position_confere_cron(text) to service_role;

select cron.schedule('position-sync', '0 10,12,14,16,18,20,22 * * 1-5', $job$
  select net.http_post(
    url := 'https://brascof-api.vercel.app/api/position-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'position_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000);
$job$);

-- Para conferir as execuções:
--   select * from cron.job_run_details order by start_time desc limit 10;
--   select status_code, content::text from net._http_response order by created desc limit 5;

-- ---------------------------------------------------------------------
-- 8. PRIMEIRO ADMINISTRADOR
-- Use um usuário que já exista em Authentication > Users (pode ser o
-- mesmo login que você usa nos outros sistemas). Troque o e-mail e rode:
--
--   insert into public.bi_perfis (id, nome, email, is_admin)
--   select id, 'João Otavio Souza', email, true
--   from auth.users where email = 'jsouza@brascof.com'
--   on conflict (id) do update set is_admin = true, ativo = true;
-- ---------------------------------------------------------------------

-- ---------------------------------------------------------------------
-- 11. CERTIFICADOS (página "Certificado CP" — C.A.F.E. Practices)
-- A sincronização pelo Digisul (seção 9) grava em bi_position_detalhe, com
-- fonte = 'api', os tipos cert_compras e cert_vendas: todas as compras e
-- exportações (histórico completo, poucos campos). A página separa as que têm
-- o certificado (ex.: "CP" ou "CAFE PRATICES" no certificador, mesmo junto com
-- outros) e soma os ajustes manuais abaixo. Pré-requisito: seções 7 e 9.
-- ---------------------------------------------------------------------
-- Ajustes manuais: incluir o certificado num contrato que o Digisul não deixa
-- mais editar (já encerrado), ou tirar um contrato que veio com o certificado.
create table if not exists public.bi_cert_ajustes (
  id           bigint generated always as identity primary key,
  certificado  text not null default 'CP',
  tipo         text not null check (tipo in ('compra', 'venda')),
  contrato     text not null,
  acao         text not null default 'incluir' check (acao in ('incluir', 'excluir')),
  sacas        numeric,                             -- null = contrato inteiro
  obs          text,
  autor        text,
  created_by   uuid default auth.uid() references public.bi_perfis (id) on delete set null,
  created_at   timestamptz not null default now(),
  unique (certificado, tipo, contrato)
);

-- quem lançou: sempre o usuário logado (não vem do navegador)
create or replace function public.bi_cert_autor()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.created_by := auth.uid();
  new.autor := (select nullif(nome, '') from public.bi_perfis where id = auth.uid());
  new.created_at := now();
  return new;
end;
$$;
drop trigger if exists bi_cert_ajustes_autor on public.bi_cert_ajustes;
create trigger bi_cert_ajustes_autor before insert or update on public.bi_cert_ajustes
  for each row execute function public.bi_cert_autor();

alter table public.bi_cert_ajustes enable row level security;
-- vê quem vê a página; lança e remove quem publica no portal (ADM ou File manager)
drop policy if exists bi_cert_ajustes_select on public.bi_cert_ajustes;
create policy bi_cert_ajustes_select on public.bi_cert_ajustes for select to authenticated
  using (public.bi_ve_painel('portal:cert-') or public.bi_gerencia_arquivos());
drop policy if exists bi_cert_ajustes_insert on public.bi_cert_ajustes;
create policy bi_cert_ajustes_insert on public.bi_cert_ajustes for insert to authenticated
  with check (public.bi_gerencia_arquivos());
drop policy if exists bi_cert_ajustes_update on public.bi_cert_ajustes;
create policy bi_cert_ajustes_update on public.bi_cert_ajustes for update to authenticated
  using (public.bi_gerencia_arquivos()) with check (public.bi_gerencia_arquivos());
drop policy if exists bi_cert_ajustes_delete on public.bi_cert_ajustes;
create policy bi_cert_ajustes_delete on public.bi_cert_ajustes for delete to authenticated
  using (public.bi_gerencia_arquivos());

-- Substitui a política da seção 7: a base dos certificados é de quem vê a página
drop policy if exists bi_position_detalhe_select on public.bi_position_detalhe;
create policy bi_position_detalhe_select on public.bi_position_detalhe for select to authenticated
  using (
    public.bi_gerencia_arquivos()
    or (tipo = 'vendas' and (public.bi_ve_painel('portal:position-sales') or public.bi_ve_painel('portal:position-diffs')))
    or (tipo = 'compras' and public.bi_ve_painel('portal:position-purchases'))
    or (tipo like 'cert\_%' and public.bi_ve_painel('portal:cert-'))
    or (tipo not in ('vendas', 'compras') and tipo not like 'cert\_%' and public.bi_ve_painel('portal:position-contracts'))
  );

-- Igual à da seção 9, marcando também as páginas de certificado como atualizadas
-- (a base delas só vem da API, qualquer que seja a fonte oficial do Position)
create or replace function public.bi_position_publicar_api(p_data_ref date, p_resumo jsonb, p_detalhes jsonb, p_origem text, p_alerta text default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  v_id bigint;
  v_tipo text;
  v_novo_dia boolean;
begin
  v_novo_dia := not exists (select 1 from public.bi_position_cargas where fonte = 'api' and data_ref = p_data_ref);
  insert into public.bi_position_cargas (data_ref, nome_arquivo, resumo, enviado_por, fonte, created_by)
  values (p_data_ref, 'Digisul API', p_resumo, p_origem, 'api', null)
  on conflict (data_ref) where fonte = 'api'
  do update set resumo = excluded.resumo, enviado_por = excluded.enviado_por, created_at = now()
  returning id into v_id;

  for v_tipo in select jsonb_object_keys(p_detalhes) loop
    insert into public.bi_position_detalhe (fonte, tipo, carga_id, linhas, updated_at)
    values ('api', v_tipo, v_id, p_detalhes -> v_tipo, now())
    on conflict (fonte, tipo) do update set carga_id = excluded.carga_id, linhas = excluded.linhas, updated_at = now();
  end loop;

  if p_detalhes ? 'cert_compras' then
    perform set_config('bi.sem_notificacao', '1', true);
    update public.bi_dashboards set atualizado_em = now() where link like 'portal:cert-%';
    perform set_config('bi.sem_notificacao', '', true);
  end if;

  if (select valor #>> '{}' from public.bi_config where chave = 'position_fonte') = 'api' then
    perform set_config('bi.sem_notificacao', '1', true);
    update public.bi_dashboards set atualizado_em = now() where link like 'portal:position-%';
    perform set_config('bi.sem_notificacao', '', true);
    if v_novo_dia then
      update public.bi_dashboards set atualizado_em = now() where link = 'portal:position-overview';
      if nullif(trim(p_alerta), '') is not null then
        insert into public.bi_notificacoes (dashboard_id, titulo, mensagem)
        select id, 'Fixation alert', left(p_alerta, 300) from public.bi_dashboards where link = 'portal:position-contracts';
      end if;
    end if;
  end if;
  return v_id;
end;
$$;
revoke all on function public.bi_position_publicar_api(date, jsonb, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.bi_position_publicar_api(date, jsonb, jsonb, text, text) to service_role;

-- Categoria "Certificates" e a página do CP (depois libere o acesso na Administração)
insert into public.bi_categorias (nome, ordem)
select 'Certificates', 1
where not exists (select 1 from public.bi_categorias where nome = 'Certificates');

insert into public.bi_dashboards (categoria_id, titulo, descricao, link, frequencia, ativo, ordem)
select c.id, 'C.A.F.E. Practices (CP)', 'Long/short position of the CP certificate by month, with the certified purchases and export sales, contract by contract.',
       'portal:cert-cp', 'diaria', true, 1
from public.bi_categorias c
where c.nome = 'Certificates'
  and not exists (select 1 from public.bi_dashboards d where d.link = 'portal:cert-cp');

insert into public.bi_dashboards (categoria_id, titulo, descricao, link, frequencia, ativo, ordem)
select c.id, '4C', 'Long/short position of the 4C certificate by month, with the certified purchases and export sales, contract by contract.',
       'portal:cert-4c', 'diaria', true, 2
from public.bi_categorias c
where c.nome = 'Certificates'
  and not exists (select 1 from public.bi_dashboards d where d.link = 'portal:cert-4c');
-- ---------------------------------------------------------------------
-- 12. POSIÇÃO FÍSICA: O QUE FORMA CADA NÚMERO DA MATRIZ
-- A composição da matriz por padrão (tipo 'fisica_itens') é lida por quem vê a
-- Posição Física. Substitui a política anterior; o resto continua igual.
-- ---------------------------------------------------------------------
drop policy if exists bi_position_detalhe_select on public.bi_position_detalhe;
create policy bi_position_detalhe_select on public.bi_position_detalhe for select to authenticated
  using (
    public.bi_gerencia_arquivos()
    or (tipo = 'vendas' and (public.bi_ve_painel('portal:position-sales') or public.bi_ve_painel('portal:position-diffs')))
    or (tipo = 'compras' and public.bi_ve_painel('portal:position-purchases'))
    or (tipo like 'cert\_%' and public.bi_ve_painel('portal:cert-'))
    or (tipo = 'fisica_itens' and public.bi_ve_painel('portal:position-physical'))
    or (tipo not in ('vendas', 'compras', 'fisica_itens') and tipo not like 'cert\_%' and public.bi_ve_painel('portal:position-contracts'))
  );
-- ---------------------------------------------------------------------
-- 13. CERTIFICADOS: HISTÓRICO DA PLANILHA (compra BRC → exportação)
-- A planilha "Controle CAFE Pratices" (aba CONTROLE) é importada pela página:
-- cada compra BRC com o certificado, o que já saiu em cada exportação e a sobra.
-- A sobra das compras vencidas antes do início do controle vira o saldo inicial.
-- Pré-requisito: seção 11.
-- ---------------------------------------------------------------------
create table if not exists public.bi_cert_historico (
  id           bigint generated always as identity primary key,
  certificado  text not null default 'CP',
  ordem        int not null default 0,                -- linha da planilha
  compra       text not null,                         -- contrato BRC, como na planilha
  id_cert      text,                                  -- ID do certificado do produtor
  fornecedor   text,
  fazenda      text,
  sacas        numeric,
  usado        numeric,
  vencimento   date,
  vinculos     jsonb not null default '[]'::jsonb,    -- [{ "venda": "BRAS-0258/25-2", "sacas": 333 }]
  importado_por text,
  created_at   timestamptz not null default now()
);
create index if not exists bi_cert_historico_cert on public.bi_cert_historico (certificado, ordem);

alter table public.bi_cert_historico enable row level security;
drop policy if exists bi_cert_historico_select on public.bi_cert_historico;
create policy bi_cert_historico_select on public.bi_cert_historico for select to authenticated
  using (public.bi_ve_painel('portal:cert-') or public.bi_gerencia_arquivos());

-- Troca o histórico inteiro de um certificado (só ADM ou File manager)
create or replace function public.bi_cert_historico_importar(p_certificado text, p_linhas jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_autor text;
  v_n integer;
begin
  if not public.bi_gerencia_arquivos() then
    raise exception 'permission denied: only administrators and file managers can import the certificate history';
  end if;
  v_autor := (select nullif(nome, '') from public.bi_perfis where id = auth.uid());
  delete from public.bi_cert_historico where certificado = p_certificado;
  insert into public.bi_cert_historico (certificado, ordem, compra, id_cert, fornecedor, fazenda, sacas, usado, vencimento, vinculos, importado_por)
  select p_certificado, (l ->> 'ordem')::int, l ->> 'compra', l ->> 'id_cert', l ->> 'fornecedor', l ->> 'fazenda',
         (l ->> 'sacas')::numeric, (l ->> 'usado')::numeric, (l ->> 'vencimento')::date,
         coalesce(l -> 'vinculos', '[]'::jsonb), v_autor
  from jsonb_array_elements(p_linhas) l;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.bi_cert_historico_importar(text, jsonb) from public, anon;
grant execute on function public.bi_cert_historico_importar(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 14. CERTIFICADOS: HISTÓRICO EDITADO PELO PORTAL
-- Depois da importação (uma vez só), tudo é feito na página: incluir e editar
-- compras BRC, e vincular cada embarque às compras de onde saem as sacas.
-- As compras com o certificado que o Digisul traz a partir do início do
-- controle entram sozinhas como origem (não são gravadas aqui).
-- Pré-requisito: seções 11 e 13.
-- ---------------------------------------------------------------------
alter table public.bi_cert_historico add column if not exists origem text not null default 'planilha';
alter table public.bi_cert_historico add column if not exists obs text;
alter table public.bi_cert_historico add column if not exists alterado_por text;
alter table public.bi_cert_historico add column if not exists updated_at timestamptz;
alter table public.bi_cert_historico drop constraint if exists bi_cert_historico_origem;
alter table public.bi_cert_historico add constraint bi_cert_historico_origem check (origem in ('planilha', 'manual'));

-- quem incluiu ou alterou pela tela (não vem do navegador)
create or replace function public.bi_cert_historico_autor()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_nome text := (select nullif(nome, '') from public.bi_perfis where id = auth.uid());
begin
  if tg_op = 'INSERT' then
    if new.origem = 'manual' then new.importado_por := v_nome; new.created_at := now(); end if;
  else
    new.alterado_por := v_nome;
    new.updated_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists bi_cert_historico_autor on public.bi_cert_historico;
create trigger bi_cert_historico_autor before insert or update on public.bi_cert_historico
  for each row execute function public.bi_cert_historico_autor();

drop policy if exists bi_cert_historico_insert on public.bi_cert_historico;
create policy bi_cert_historico_insert on public.bi_cert_historico for insert to authenticated
  with check (public.bi_gerencia_arquivos());
drop policy if exists bi_cert_historico_update on public.bi_cert_historico;
create policy bi_cert_historico_update on public.bi_cert_historico for update to authenticated
  using (public.bi_gerencia_arquivos()) with check (public.bi_gerencia_arquivos());
drop policy if exists bi_cert_historico_delete on public.bi_cert_historico;
create policy bi_cert_historico_delete on public.bi_cert_historico for delete to authenticated
  using (public.bi_gerencia_arquivos());

-- Vínculo embarque → compra: quantas sacas de cada compra BRC saem em cada
-- exportação. historico_id aponta a linha do histórico; null = compra que vem
-- direto do Digisul (identificada pelo contrato).
create table if not exists public.bi_cert_vinculos (
  id           bigint generated always as identity primary key,
  certificado  text not null default 'CP',
  historico_id bigint references public.bi_cert_historico (id) on delete cascade,
  compra       text not null,
  venda        text not null,
  sacas        numeric not null check (sacas > 0),
  obs          text,
  autor        text,
  created_by   uuid default auth.uid() references public.bi_perfis (id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists bi_cert_vinculos_venda on public.bi_cert_vinculos (certificado, venda);
drop trigger if exists bi_cert_vinculos_autor on public.bi_cert_vinculos;
create trigger bi_cert_vinculos_autor before insert or update on public.bi_cert_vinculos
  for each row execute function public.bi_cert_autor();

alter table public.bi_cert_vinculos enable row level security;
drop policy if exists bi_cert_vinculos_select on public.bi_cert_vinculos;
create policy bi_cert_vinculos_select on public.bi_cert_vinculos for select to authenticated
  using (public.bi_ve_painel('portal:cert-') or public.bi_gerencia_arquivos());
drop policy if exists bi_cert_vinculos_insert on public.bi_cert_vinculos;
create policy bi_cert_vinculos_insert on public.bi_cert_vinculos for insert to authenticated
  with check (public.bi_gerencia_arquivos());
drop policy if exists bi_cert_vinculos_update on public.bi_cert_vinculos;
create policy bi_cert_vinculos_update on public.bi_cert_vinculos for update to authenticated
  using (public.bi_gerencia_arquivos()) with check (public.bi_gerencia_arquivos());
drop policy if exists bi_cert_vinculos_delete on public.bi_cert_vinculos;
create policy bi_cert_vinculos_delete on public.bi_cert_vinculos for delete to authenticated
  using (public.bi_gerencia_arquivos());

-- Troca os vínculos de um embarque de uma vez (numa transação; vale o RLS acima)
create or replace function public.bi_cert_vincular(p_certificado text, p_venda text, p_linhas jsonb)
returns integer
language plpgsql
as $$
declare
  v_n integer;
begin
  delete from public.bi_cert_vinculos where certificado = p_certificado and venda = p_venda;
  insert into public.bi_cert_vinculos (certificado, historico_id, compra, venda, sacas, obs)
  select p_certificado, nullif(l ->> 'historico_id', '')::bigint, l ->> 'compra', p_venda, (l ->> 'sacas')::numeric, nullif(l ->> 'obs', '')
  from jsonb_array_elements(p_linhas) l
  where (l ->> 'sacas')::numeric > 0;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.bi_cert_vincular(text, text, jsonb) from public, anon;
grant execute on function public.bi_cert_vincular(text, text, jsonb) to authenticated;

-- Igual à da seção 13, mas uma nova importação só troca as linhas da planilha:
-- as compras incluídas pela tela ficam (os vínculos feitos pela tela nas linhas
-- da planilha saem junto com elas)
create or replace function public.bi_cert_historico_importar(p_certificado text, p_linhas jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_autor text;
  v_n integer;
begin
  if not public.bi_gerencia_arquivos() then
    raise exception 'permission denied: only administrators and file managers can import the certificate history';
  end if;
  v_autor := (select nullif(nome, '') from public.bi_perfis where id = auth.uid());
  delete from public.bi_cert_historico where certificado = p_certificado and origem = 'planilha';
  insert into public.bi_cert_historico (certificado, origem, ordem, compra, id_cert, fornecedor, fazenda, sacas, usado, vencimento, vinculos, importado_por)
  select p_certificado, 'planilha', (l ->> 'ordem')::int, l ->> 'compra', l ->> 'id_cert', l ->> 'fornecedor', l ->> 'fazenda',
         (l ->> 'sacas')::numeric, (l ->> 'usado')::numeric, (l ->> 'vencimento')::date,
         coalesce(l -> 'vinculos', '[]'::jsonb), v_autor
  from jsonb_array_elements(p_linhas) l;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.bi_cert_historico_importar(text, jsonb) from public, anon;
grant execute on function public.bi_cert_historico_importar(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 15. DASHBOARD COMMERCIAL (antes no Power BI)
-- Vendas de exportação a partir da aba ExpSales inteira (tipo 'comercial'),
-- pela planilha ou pelo Digisul. Cria o painel na categoria Position e libera
-- a leitura dessas linhas para quem vê o painel. O resto da política continua igual.
-- ---------------------------------------------------------------------
insert into public.bi_dashboards (categoria_id, titulo, descricao, link, frequencia, ativo, ordem)
select c.id, 'Dashboard Commercial', 'Export sales: contracts, bags, average diffs, bags per client and what is left to ship.',
       'portal:position-commercial', 'diaria', true, 7
from public.bi_categorias c
where c.nome = 'Position'
  and not exists (select 1 from public.bi_dashboards d where d.link = 'portal:position-commercial');

drop policy if exists bi_position_detalhe_select on public.bi_position_detalhe;
create policy bi_position_detalhe_select on public.bi_position_detalhe for select to authenticated
  using (
    public.bi_gerencia_arquivos()
    or (tipo = 'vendas' and (public.bi_ve_painel('portal:position-sales') or public.bi_ve_painel('portal:position-diffs')))
    or (tipo = 'compras' and public.bi_ve_painel('portal:position-purchases'))
    or (tipo like 'cert\_%' and public.bi_ve_painel('portal:cert-'))
    or (tipo = 'fisica_itens' and public.bi_ve_painel('portal:position-physical'))
    or (tipo = 'comercial' and public.bi_ve_painel('portal:position-commercial'))
    or (tipo not in ('vendas', 'compras', 'fisica_itens', 'comercial') and tipo not like 'cert\_%' and public.bi_ve_painel('portal:position-contracts'))
  );

-- ---------------------------------------------------------------------
-- 16. TROCA DA FONTE OFICIAL: CARDS COM A DATA REAL
-- Ao trocar a fonte, os cards da Position passam a mostrar na hora a data
-- da última carga da nova fonte (sem notificação). Depois disso, cada
-- atualização da fonte oficial (Digisul a cada 2 h, ou upload) segue marcando.
-- ---------------------------------------------------------------------
create or replace function public.bi_position_definir_fonte(p_fonte text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_quando timestamptz;
begin
  if not public.bi_is_admin() then
    raise exception 'Access denied';
  end if;
  if p_fonte not in ('planilha', 'api') then
    raise exception 'Invalid source';
  end if;
  insert into public.bi_config (chave, valor, atualizado_em) values ('position_fonte', to_jsonb(p_fonte), now())
  on conflict (chave) do update set valor = excluded.valor, atualizado_em = now();

  select max(created_at) into v_quando from public.bi_position_cargas where fonte = p_fonte;
  if v_quando is not null then
    perform set_config('bi.sem_notificacao', '1', true);
    update public.bi_dashboards set atualizado_em = v_quando where link like 'portal:position-%';
    perform set_config('bi.sem_notificacao', '', true);
  end if;
end;
$$;
revoke all on function public.bi_position_definir_fonte(text) from public, anon;
grant execute on function public.bi_position_definir_fonte(text) to authenticated;

-- ---------------------------------------------------------------------
-- 17. CARDS DA POSITION COM A HORA DO DIGISUL
-- Cada atualização pelo Digisul (2 em 2 h ou "Atualizar agora") marca a data
-- nos cards da Position, mesmo com a planilha como fonte oficial; o upload da
-- planilha também marca. Sem notificação: avisos e alerta de fixação continuam
-- só para a fonte oficial. O resto é igual à versão da seção 11.
-- ---------------------------------------------------------------------
create or replace function public.bi_position_publicar_api(p_data_ref date, p_resumo jsonb, p_detalhes jsonb, p_origem text, p_alerta text default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  v_id bigint;
  v_tipo text;
  v_novo_dia boolean;
  v_avisa boolean;
begin
  v_novo_dia := not exists (select 1 from public.bi_position_cargas where fonte = 'api' and data_ref = p_data_ref);
  -- aviso de painel atualizado e alerta de fixação: só no 1º do dia, com o Digisul como fonte oficial
  v_avisa := v_novo_dia and (select valor #>> '{}' from public.bi_config where chave = 'position_fonte') = 'api';
  insert into public.bi_position_cargas (data_ref, nome_arquivo, resumo, enviado_por, fonte, created_by)
  values (p_data_ref, 'Digisul API', p_resumo, p_origem, 'api', null)
  on conflict (data_ref) where fonte = 'api'
  do update set resumo = excluded.resumo, enviado_por = excluded.enviado_por, created_at = now()
  returning id into v_id;

  for v_tipo in select jsonb_object_keys(p_detalhes) loop
    insert into public.bi_position_detalhe (fonte, tipo, carga_id, linhas, updated_at)
    values ('api', v_tipo, v_id, p_detalhes -> v_tipo, now())
    on conflict (fonte, tipo) do update set carga_id = excluded.carga_id, linhas = excluded.linhas, updated_at = now();
  end loop;

  -- data nos cards (Position e certificados), sem notificação, qualquer que seja a fonte oficial
  -- (o Overview fica de fora quando vai avisar: o aviso sai da atualização logo abaixo)
  perform set_config('bi.sem_notificacao', '1', true);
  update public.bi_dashboards set atualizado_em = now()
   where link like 'portal:position-%' and not (v_avisa and link = 'portal:position-overview');
  if p_detalhes ? 'cert_compras' then
    update public.bi_dashboards set atualizado_em = now() where link like 'portal:cert-%';
  end if;
  perform set_config('bi.sem_notificacao', '', true);

  if v_avisa then
    update public.bi_dashboards set atualizado_em = now() where link = 'portal:position-overview';
    if nullif(trim(p_alerta), '') is not null then
      insert into public.bi_notificacoes (dashboard_id, titulo, mensagem)
      select id, 'Fixation alert', left(p_alerta, 300) from public.bi_dashboards where link = 'portal:position-contracts';
    end if;
  end if;
  return v_id;
end;
$$;
revoke all on function public.bi_position_publicar_api(date, jsonb, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.bi_position_publicar_api(date, jsonb, jsonb, text, text) to service_role;

-- Acerta já os cards com a última atualização do Digisul (sem notificação)
do $$
declare
  v_quando timestamptz := (select max(created_at) from public.bi_position_cargas where fonte = 'api');
begin
  if v_quando is not null then
    perform set_config('bi.sem_notificacao', '1', true);
    update public.bi_dashboards set atualizado_em = v_quando
     where link like 'portal:position-%' and (atualizado_em is null or atualizado_em < v_quando);
    perform set_config('bi.sem_notificacao', '', true);
  end if;
end;
$$;


-- =====================================================================
-- 18. ESPELHO DE CORRETAGEM (tabela da conferência; acesso ajustado na seção 19)
-- A corretagem esperada vem calculada da API (brascof-api/api/corretagem.js).
-- Aqui fica só a conferência digitada: valor do espelho que o corretor mandou,
-- status, valores por contrato e lançamentos manuais. Uma linha por mês + corretor.
-- Vê e edita quem tem acesso ao painel do Payments (link com '/portal-bi/tv').
-- =====================================================================
create table if not exists public.bi_corretagem_conf (
  mes            text not null check (mes ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  corretor_cod   integer not null,
  corretor_nome  text,
  status         text not null default 'pending'
                   check (status in ('pending', 'received', 'divergent', 'checked', 'paid')),
  espelho_numero text,
  espelho_valor  numeric(14, 2),
  linhas         jsonb not null default '{}'::jsonb,   -- { "<id da linha>": valor no espelho }
  ajustes        jsonb not null default '[]'::jsonb,   -- [{ id, contrato, descricao, valor }]
  obs            text,
  autor          text,
  updated_by     uuid default auth.uid() references public.bi_perfis (id) on delete set null,
  updated_at     timestamptz not null default now(),
  primary key (mes, corretor_cod)
);

-- quem alterou: sempre o usuário logado (não vem do navegador)
create or replace function public.bi_corretagem_autor()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.updated_by := auth.uid();
  new.autor := (select nullif(nome, '') from public.bi_perfis where id = auth.uid());
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists bi_corretagem_conf_autor on public.bi_corretagem_conf;
create trigger bi_corretagem_conf_autor before insert or update on public.bi_corretagem_conf
  for each row execute function public.bi_corretagem_autor();

alter table public.bi_corretagem_conf enable row level security;
drop policy if exists bi_corretagem_conf_select on public.bi_corretagem_conf;
create policy bi_corretagem_conf_select on public.bi_corretagem_conf for select to authenticated
  using (public.bi_ve_painel('/portal-bi/tv'));
drop policy if exists bi_corretagem_conf_insert on public.bi_corretagem_conf;
create policy bi_corretagem_conf_insert on public.bi_corretagem_conf for insert to authenticated
  with check (public.bi_ve_painel('/portal-bi/tv'));
drop policy if exists bi_corretagem_conf_update on public.bi_corretagem_conf;
create policy bi_corretagem_conf_update on public.bi_corretagem_conf for update to authenticated
  using (public.bi_ve_painel('/portal-bi/tv')) with check (public.bi_ve_painel('/portal-bi/tv'));
drop policy if exists bi_corretagem_conf_delete on public.bi_corretagem_conf;
create policy bi_corretagem_conf_delete on public.bi_corretagem_conf for delete to authenticated
  using (public.bi_is_admin());


-- =====================================================================
-- 19. ESPELHO DE CORRETAGEM COM CARD PRÓPRIO
-- A página saiu de dentro do Payments (tv/corretagem.html) e virou um card
-- próprio: link https://joao2014vga.github.io/portal-bi/corretagem/
-- O acesso passa a ser o desse card (liberado por pessoa em Administração),
-- não mais o do Payments. Rode depois da seção 18.
-- =====================================================================
drop policy if exists bi_corretagem_conf_select on public.bi_corretagem_conf;
create policy bi_corretagem_conf_select on public.bi_corretagem_conf for select to authenticated
  using (public.bi_ve_painel('/portal-bi/corretagem'));
drop policy if exists bi_corretagem_conf_insert on public.bi_corretagem_conf;
create policy bi_corretagem_conf_insert on public.bi_corretagem_conf for insert to authenticated
  with check (public.bi_ve_painel('/portal-bi/corretagem'));
drop policy if exists bi_corretagem_conf_update on public.bi_corretagem_conf;
create policy bi_corretagem_conf_update on public.bi_corretagem_conf for update to authenticated
  using (public.bi_ve_painel('/portal-bi/corretagem')) with check (public.bi_ve_painel('/portal-bi/corretagem'));


-- =====================================================================
-- 20. HISTÓRICO DOS LANÇAMENTOS DE FUTUROS E CÂMBIO PELO PORTAL
-- A lista de futuros e câmbio fica num registro só (bi_position_modelo,
-- seção 9), regravado inteiro a cada mudança. Este gatilho compara a versão
-- nova com a anterior e anota cada operação lançada pela tela ("New futures
-- trade", marca _portal) que entrou ou saiu — qualquer que seja o caminho:
-- tela, lixeira, upload da planilha ou duas pessoas salvando ao mesmo tempo.
--   incluido     lançada pela tela
--   na_planilha  saiu porque a planilha enviada já tem o mesmo Trade No.
--   removido     saiu e não está na planilha (lixeira, ou gravação por cima)
-- Ninguém edita nem apaga o histórico: só o gatilho grava. Pré-requisito: seção 9.
-- =====================================================================
create table if not exists public.bi_position_lancamentos (
  id          bigint generated always as identity primary key,
  tipo        text not null check (tipo in ('futuro', 'cambio')),
  acao        text not null check (acao in ('incluido', 'na_planilha', 'removido')),
  trade_no    text,
  dados       jsonb not null,                       -- a operação como estava
  portal_em   timestamptz,                          -- quando foi lançada pela tela (_portal)
  arquivo     text,                                 -- nome_arquivo da gravação que causou a mudança
  autor       text,                                 -- quem fez essa gravação
  created_by  uuid,
  created_at  timestamptz not null default now()
);
create index if not exists bi_position_lancamentos_quando on public.bi_position_lancamentos (created_at desc);
alter table public.bi_position_lancamentos enable row level security;
drop policy if exists bi_position_lancamentos_select on public.bi_position_lancamentos;
create policy bi_position_lancamentos_select on public.bi_position_lancamentos for select to authenticated
  using (public.bi_gerencia_arquivos());
revoke insert, update, delete on public.bi_position_lancamentos from public, anon, authenticated;

create or replace function public.bi_position_registrar_lancamentos()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  k text;
  v_tipo text;
  v_novos jsonb;
  v_antigos jsonb;
begin
  foreach k in array array['futuros', 'cambios'] loop
    v_tipo := case k when 'futuros' then 'futuro' else 'cambio' end;
    v_novos := coalesce(new.modelo -> k, '[]'::jsonb);
    v_antigos := case when tg_op = 'UPDATE' then coalesce(old.modelo -> k, '[]'::jsonb) else '[]'::jsonb end;
    if jsonb_typeof(v_novos) <> 'array' then v_novos := '[]'::jsonb; end if;
    if jsonb_typeof(v_antigos) <> 'array' then v_antigos := '[]'::jsonb; end if;

    -- lançadas agora pela tela
    insert into public.bi_position_lancamentos (tipo, acao, trade_no, dados, portal_em, arquivo, autor, created_by)
    select v_tipo, 'incluido', n ->> 'Trade No.', n, case when n ->> '_portal' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' then (n ->> '_portal')::timestamptz end, new.nome_arquivo, new.enviado_por, auth.uid()
    from jsonb_array_elements(v_novos) n
    where n ? '_portal'
      and not exists (select 1 from jsonb_array_elements(v_antigos) o where o ->> '_portal' = n ->> '_portal');

    -- saíram da lista do portal
    insert into public.bi_position_lancamentos (tipo, acao, trade_no, dados, portal_em, arquivo, autor, created_by)
    select v_tipo,
           case when exists (select 1 from jsonb_array_elements(v_novos) n
                             where not n ? '_portal' and n ->> 'Trade No.' = o ->> 'Trade No.') then 'na_planilha' else 'removido' end,
           o ->> 'Trade No.', o, case when o ->> '_portal' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' then (o ->> '_portal')::timestamptz end, new.nome_arquivo, new.enviado_por, auth.uid()
    from jsonb_array_elements(v_antigos) o
    where o ? '_portal'
      and not exists (select 1 from jsonb_array_elements(v_novos) n where n ->> '_portal' = o ->> '_portal');
  end loop;
  return new;
end;
$$;
revoke all on function public.bi_position_registrar_lancamentos() from public, anon, authenticated;

drop trigger if exists bi_position_modelo_lancamentos on public.bi_position_modelo;
create trigger bi_position_modelo_lancamentos
  after insert or update of modelo on public.bi_position_modelo
  for each row execute function public.bi_position_registrar_lancamentos();

-- ---------------------------------------------------------------------
-- 21. COMPOSIÇÃO DOS NÚMEROS DO POSITION OVERVIEW
-- Ao clicar num número do Overview, o portal mostra os contratos, lotes e
-- operações de futuros que o formam e o que mudou desde a atualização anterior
-- (detalhe 'termm_itens', gravado pela planilha e pela atualização do Digisul).
-- Quem vê o Overview passa a poder ler esse detalhe.
-- ---------------------------------------------------------------------
drop policy if exists bi_position_detalhe_select on public.bi_position_detalhe;
create policy bi_position_detalhe_select on public.bi_position_detalhe for select to authenticated
  using (
    public.bi_gerencia_arquivos()
    or (tipo = 'vendas' and (public.bi_ve_painel('portal:position-sales') or public.bi_ve_painel('portal:position-diffs')))
    or (tipo = 'compras' and public.bi_ve_painel('portal:position-purchases'))
    or (tipo like 'cert\_%' and public.bi_ve_painel('portal:cert-'))
    or (tipo = 'fisica_itens' and public.bi_ve_painel('portal:position-physical'))
    or (tipo = 'termm_itens' and public.bi_ve_painel('portal:position-overview'))
    or (tipo = 'comercial' and public.bi_ve_painel('portal:position-commercial'))
    or (tipo not in ('vendas', 'compras', 'fisica_itens', 'termm_itens', 'comercial') and tipo not like 'cert\_%' and public.bi_ve_painel('portal:position-contracts'))
  );


-- =====================================================================
-- 22. ESPELHO DE CORRETAGEM: CONTRATOS INCLUÍDOS E TROCA DE CORRETOR
-- Na aba Contracts dá para:
--   * incluir no mês um contrato que vence em outro mês (incluido = true);
--   * passar um contrato para outro corretor (corretor_cod = corretor novo),
--     ex.: corretor com mais de uma corretora que pede para trocar.
-- Uma linha por mês + linha do contrato ("PURCHASE|BRC-0459/26A|<cód. corretor no Digisul>").
-- Os dados do contrato continuam vindo do Digisul (API); aqui fica só o ajuste.
-- Mesmo acesso do card do Espelho de Corretagem. Rode depois das seções 18 e 19.
-- =====================================================================
create table if not exists public.bi_corretagem_contrato (
  mes            text not null check (mes ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  linha_id       text not null,
  contrato       text not null,
  incluido       boolean not null default false,  -- trazido de outro mês pelo "Include contract"
  corretor_cod   integer,                          -- corretor novo; null = o do Digisul
  corretor_nome  text,
  obs            text,
  autor          text,
  updated_by     uuid default auth.uid() references public.bi_perfis (id) on delete set null,
  updated_at     timestamptz not null default now(),
  primary key (mes, linha_id)
);

-- quem alterou: o usuário logado (mesma função da seção 18)
drop trigger if exists bi_corretagem_contrato_autor on public.bi_corretagem_contrato;
create trigger bi_corretagem_contrato_autor before insert or update on public.bi_corretagem_contrato
  for each row execute function public.bi_corretagem_autor();

alter table public.bi_corretagem_contrato enable row level security;
drop policy if exists bi_corretagem_contrato_select on public.bi_corretagem_contrato;
create policy bi_corretagem_contrato_select on public.bi_corretagem_contrato for select to authenticated
  using (public.bi_ve_painel('/portal-bi/corretagem'));
drop policy if exists bi_corretagem_contrato_insert on public.bi_corretagem_contrato;
create policy bi_corretagem_contrato_insert on public.bi_corretagem_contrato for insert to authenticated
  with check (public.bi_ve_painel('/portal-bi/corretagem'));
drop policy if exists bi_corretagem_contrato_update on public.bi_corretagem_contrato;
create policy bi_corretagem_contrato_update on public.bi_corretagem_contrato for update to authenticated
  using (public.bi_ve_painel('/portal-bi/corretagem')) with check (public.bi_ve_painel('/portal-bi/corretagem'));
-- tirar um contrato incluído ou voltar ao corretor do Digisul apaga a linha
drop policy if exists bi_corretagem_contrato_delete on public.bi_corretagem_contrato;
create policy bi_corretagem_contrato_delete on public.bi_corretagem_contrato for delete to authenticated
  using (public.bi_ve_painel('/portal-bi/corretagem'));


-- =====================================================================
-- 23. ESPELHO DE CORRETAGEM: PASSAR UM CONTRATO PARA OUTRO MÊS
-- Ex.: o corretor prefere receber o BRV-0143/26\1 só quando o BRV-0143/26 inteiro
-- encerrar. Na linha do mês de origem (bi_corretagem_contrato), adiado_para guarda:
--   'aaaa-mm' -> o contrato sai deste mês e entra no mês indicado (lá vira incluido = true);
--   'aberto'  -> sai deste mês e fica na aba "Moved" até alguém trazer para um mês.
-- Rode depois da seção 22.
-- =====================================================================
alter table public.bi_corretagem_contrato add column if not exists adiado_para text;
alter table public.bi_corretagem_contrato drop constraint if exists bi_corretagem_contrato_adiado_para_check;
alter table public.bi_corretagem_contrato add constraint bi_corretagem_contrato_adiado_para_check
  check (adiado_para is null or adiado_para = 'aberto'
         or (adiado_para ~ '^\d{4}-(0[1-9]|1[0-2])$' and adiado_para <> mes));
-- a API do Supabase passa a enxergar a coluna nova na hora
notify pgrst, 'reload schema';


-- =====================================================================
-- 24. ESPELHO DE CORRETAGEM: CONFERÊNCIA SEPARADA POR CAFÉ
-- A tela tem uma aba para arábica e outra para conilon, cada uma com a sua
-- conferência (valor do espelho, status, check dos contratos, lançamentos).
-- A chave passa a ser mês + corretor + café. As conferências salvas antes desta
-- seção ficam com especie = 'TODOS'; a tela as entrega ao café em que o corretor
-- tem mais corretagem no mês, e ao salvar grava já no café da aba.
-- Rode depois da seção 18.
-- =====================================================================
alter table public.bi_corretagem_conf add column if not exists especie text not null default 'TODOS';
alter table public.bi_corretagem_conf drop constraint if exists bi_corretagem_conf_especie_check;
alter table public.bi_corretagem_conf add constraint bi_corretagem_conf_especie_check
  check (especie in ('TODOS', 'ARABICA', 'CONILON'));
alter table public.bi_corretagem_conf drop constraint if exists bi_corretagem_conf_pkey;
alter table public.bi_corretagem_conf add primary key (mes, corretor_cod, especie);
notify pgrst, 'reload schema';


-- =====================================================================
-- 25. QUALIDADE: RETRATO DIÁRIO DO DIGISUL
-- Os painéis da Qualidade (portal:qualidade-*) não consultam o Digisul a cada
-- abertura de tela: a brascof-api consulta uma vez por dia (6h de Brasília) e
-- guarda aqui o resultado de cada consulta, já tratado. O botão "Refresh" do
-- portal consulta de novo na hora e atualiza o retrato para todos.
-- Só a brascof-api (chave service_role) lê e grava: a tabela não tem policy,
-- e quem vê os dados nas telas é conferido pelo acesso a cada card.
-- O segredo do agendamento é o mesmo do position-sync (seção 10).
-- Pré-requisito: seção 10. Pode rodar de novo à vontade.
-- =====================================================================
create table if not exists public.bi_qualidade_cache (
  consulta       text primary key,          -- compras | vendas | exportacao | estoque | lotes | guias | despejo | chegada
  linhas         jsonb not null,
  consultado_em  timestamptz not null default now()
);
alter table public.bi_qualidade_cache enable row level security;
revoke all on public.bi_qualidade_cache from anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'qualidade-diario') then
    perform cron.unschedule('qualidade-diario');
  end if;
end $$;
-- 9h UTC = 6h de Brasília, todos os dias
select cron.schedule('qualidade-diario', '0 9 * * *', $job$
  select net.http_post(
    url := 'https://brascof-api.vercel.app/api/qualidade-diario',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'position_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000);
$job$);
notify pgrst, 'reload schema';

-- Para conferir:
--   select consulta, jsonb_array_length(linhas) as linhas, consultado_em from public.bi_qualidade_cache order by consulta;
--   select * from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'qualidade-diario') order by start_time desc limit 5;

-- ---------------------------------------------------------------------
-- 26. PRICE LIST ("Prices updated")
-- Diffs por cliente editados no portal e mandados no grupo interno como
-- imagem ou PDF. Cada card com link 'portal:precos-<chave>' é uma lista
-- (ex.: portal:precos-europe); a lista inteira fica num jsonb:
--   { titulo, periodo, grupos: [{ nome, linhas: [{ cliente, qualidade, padrao, dif, peneiras: [{ peneira, dif }] }] }],
--     extras: [{ nome, valor }], nota }   (peneiras: o diff fica nelas, por peneira; o dif da linha
--     é das listas antigas e vira a primeira peneira, sem nome, ao abrir; extras: EUDR, RFA…;
--     nota: observações, uma por linha). Só formato do jsonb: não precisa rodar nada no banco.
-- Vê e edita quem tem acesso ao card (ADM vê tudo). Salvar marca a data do
-- card, e quem tem acesso recebe o aviso no sininho.
-- ---------------------------------------------------------------------
create table if not exists public.bi_precos (
  chave          text primary key,
  dados          jsonb not null,
  atualizado_em  timestamptz not null default now(),
  atualizado_por text,
  updated_by     uuid default auth.uid() references public.bi_perfis (id) on delete set null
);

-- quem salvou e quando: sempre o usuário logado (não vem do navegador);
-- e a data do card da lista avança (gera o aviso "… was updated")
create or replace function public.bi_precos_salvo()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.updated_by := auth.uid();
  new.atualizado_por := (select nullif(nome, '') from public.bi_perfis where id = auth.uid());
  new.atualizado_em := now();
  update public.bi_dashboards set atualizado_em = now() where link = 'portal:precos-' || new.chave;
  return new;
end;
$$;
drop trigger if exists bi_precos_salvo on public.bi_precos;
create trigger bi_precos_salvo before insert or update on public.bi_precos
  for each row execute function public.bi_precos_salvo();

alter table public.bi_precos enable row level security;
drop policy if exists bi_precos_select on public.bi_precos;
create policy bi_precos_select on public.bi_precos for select to authenticated
  using (public.bi_ve_painel('portal:precos-' || chave));
drop policy if exists bi_precos_insert on public.bi_precos;
create policy bi_precos_insert on public.bi_precos for insert to authenticated
  with check (public.bi_ve_painel('portal:precos-' || chave));
drop policy if exists bi_precos_update on public.bi_precos;
create policy bi_precos_update on public.bi_precos for update to authenticated
  using (public.bi_ve_painel('portal:precos-' || chave))
  with check (public.bi_ve_painel('portal:precos-' || chave));

-- Card "Price List" na mesma categoria do Dashboard Commercial (ou na
-- primeira categoria, se ele não existir). Depois é só liberar o acesso
-- em Administração → Usuários. Outra lista: crie um card com link
-- portal:precos-<nome> (ex.: portal:precos-usa).
insert into public.bi_dashboards (categoria_id, titulo, descricao, link, frequencia, ativo, ordem)
select coalesce(
         (select categoria_id from public.bi_dashboards where link = 'portal:position-commercial'),
         (select id from public.bi_categorias order by ordem, id limit 1)),
       'Price List', 'Diffs by client, edited here and shared as an image or PDF on WhatsApp, e-mail or Teams.',
       'portal:precos-europe', 'manual', true, 8
where not exists (select 1 from public.bi_dashboards d where d.link = 'portal:precos-europe');

-- ---------------------------------------------------------------------
-- 27. SHIPMENT (programação de embarque)
-- A tela portal:shipment mostra as exportações ainda não embarcadas com os
-- dados do Digisul (retrato diário da seção 25) e três campos que o time
-- preenche à mão, porque o Digisul não liga guia a contrato BRAS:
--   guia  "R-667", "BRC-0006/26", "OK", "SEM GUIA", "COMPRA BANCO"...
--   obs   texto livre
--   local armazém onde o café está / vai ser preparado
-- Uma linha por contrato. Vê e edita quem tem acesso ao card.
-- Pré-requisito: seções 1 a 3 (bi_ve_painel). Pode rodar de novo à vontade.
-- ---------------------------------------------------------------------
create table if not exists public.bi_shipment (
  contrato       text primary key,
  guia           text,
  obs            text,
  local          text,
  atualizado_em  timestamptz not null default now(),
  atualizado_por text,
  updated_by     uuid default auth.uid() references public.bi_perfis (id) on delete set null
);

-- quem alterou e quando: sempre o usuário logado (não vem do navegador)
create or replace function public.bi_shipment_salvo()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.updated_by := auth.uid();
  new.atualizado_por := (select nullif(nome, '') from public.bi_perfis where id = auth.uid());
  new.atualizado_em := now();
  return new;
end;
$$;
drop trigger if exists bi_shipment_salvo on public.bi_shipment;
create trigger bi_shipment_salvo before insert or update on public.bi_shipment
  for each row execute function public.bi_shipment_salvo();

alter table public.bi_shipment enable row level security;
drop policy if exists bi_shipment_select on public.bi_shipment;
create policy bi_shipment_select on public.bi_shipment for select to authenticated
  using (public.bi_ve_painel('portal:shipment'));
drop policy if exists bi_shipment_insert on public.bi_shipment;
create policy bi_shipment_insert on public.bi_shipment for insert to authenticated
  with check (public.bi_ve_painel('portal:shipment'));
drop policy if exists bi_shipment_update on public.bi_shipment;
create policy bi_shipment_update on public.bi_shipment for update to authenticated
  using (public.bi_ve_painel('portal:shipment'))
  with check (public.bi_ve_painel('portal:shipment'));

-- Card "Shipment" na mesma categoria do Export Shipments da Qualidade (ou na
-- primeira categoria). Depois é só liberar o acesso em Administração → Usuários.
insert into public.bi_dashboards (categoria_id, titulo, descricao, link, frequencia, ativo, ordem)
select coalesce(
         (select categoria_id from public.bi_dashboards where link = 'portal:qualidade-exports'),
         (select id from public.bi_categorias order by ordem, id limit 1)),
       'Shipment', 'Export contracts to ship, with the service order, notes and warehouse filled in by the team and checked against Digisul.',
       'portal:shipment', 'diaria', true, 9
where not exists (select 1 from public.bi_dashboards d where d.link = 'portal:shipment');
notify pgrst, 'reload schema';

-- Para conferir:
--   select count(*), max(atualizado_em) from public.bi_shipment;
-- =====================================================================
-- 28. SEGURANÇA: TABELAS DO INFORMATIVO DIÁRIO E SOBRAS DE OUTROS APPS
-- =====================================================================
-- O Informativo Diário (outro repositório, aberto dentro do Portal BI)
-- usa lancamentos, negociacoes e perfis neste mesmo projeto. As policies
-- antigas liberavam tudo para "public" (inclusive sem login, só com a
-- chave anon que fica no HTML). Agora:
--  - ler e lançar: quem está ativo no portal e tem o card "Daily Report";
--  - editar/excluir lançamento: admin do Informativo (perfis.role) ou do portal;
--  - perfis: cada um lê só a própria linha (o Informativo busca o role assim);
--  - contratos: nenhum app usa — fica fechada (só service_role), dados mantidos.
-- =====================================================================

create or replace function public.bi_ve_informativo()
returns boolean language sql stable security definer set search_path = public as $$
  select public.bi_ve_painel('informativo-diario');
$$;

create or replace function public.bi_informativo_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.bi_is_admin() or (public.bi_is_ativo() and exists (
    select 1 from public.perfis p where p.id = auth.uid() and p.role = 'admin'));
$$;

revoke all on function public.bi_ve_informativo() from public, anon;
revoke all on function public.bi_informativo_admin() from public, anon;
grant execute on function public.bi_ve_informativo() to authenticated;
grant execute on function public.bi_informativo_admin() to authenticated;

-- lancamentos
drop policy if exists acesso_publico on public.lancamentos;
drop policy if exists lancamentos_select on public.lancamentos;
drop policy if exists lancamentos_insert on public.lancamentos;
drop policy if exists lancamentos_update on public.lancamentos;
drop policy if exists lancamentos_delete on public.lancamentos;
create policy lancamentos_select on public.lancamentos for select to authenticated
  using (public.bi_ve_informativo());
create policy lancamentos_insert on public.lancamentos for insert to authenticated
  with check (public.bi_ve_informativo());
create policy lancamentos_update on public.lancamentos for update to authenticated
  using (public.bi_informativo_admin()) with check (public.bi_informativo_admin());
create policy lancamentos_delete on public.lancamentos for delete to authenticated
  using (public.bi_informativo_admin());

-- negociacoes (Pricing: o histórico é editado por quem usa o Pricing)
drop policy if exists acesso_negociacoes on public.negociacoes;
drop policy if exists negociacoes_acesso on public.negociacoes;
create policy negociacoes_acesso on public.negociacoes for all to authenticated
  using (public.bi_ve_informativo()) with check (public.bi_ve_informativo());

-- perfis do Informativo
drop policy if exists perfis_publico on public.perfis;
drop policy if exists perfis_select on public.perfis;
create policy perfis_select on public.perfis for select to authenticated
  using (id = auth.uid() or public.bi_is_admin());

-- contratos: sem uso, fechada
drop policy if exists acesso_contratos on public.contratos;

-- sem login não há o que fazer nessas tabelas
revoke all on public.lancamentos, public.negociacoes, public.perfis, public.contratos from anon;

-- =====================================================================
-- 29. SEGURANÇA: QUALIDADE ANTIGA (qualidade_contratos, qualidade_log)
-- =====================================================================
-- Sobras de uma versão antiga da Qualidade; nenhum app usa. A policy
-- "auth read/write" liberava tudo para qualquer usuário logado — inclusive
-- quem se cadastrasse sozinho. Ficam fechadas (só service_role), dados mantidos.
-- =====================================================================
drop policy if exists "auth read/write" on public.qualidade_contratos;
drop policy if exists "auth read/write" on public.qualidade_log;
revoke all on public.qualidade_contratos, public.qualidade_log from anon, authenticated;

-- =====================================================================
-- 30. PERMISSÕES: "FILE MANAGER" SÓ CUIDA DE ARQUIVOS; DAILY REPORT
-- =====================================================================
-- Regra: só o administrador cadastra usuários, libera painéis e opera o
-- Position e o Certificado. Quem tem gerencia_arquivos ("File manager")
-- só envia arquivos no Files e escolhe quem baixa cada um.
-- Daily Report: todos com o card leem; lançar, editar e apagar só os
-- admins do Informativo (perfis.role = 'admin') e o admin do portal.
-- O Pricing (negociacoes) só é usado pelo link direto do admin.
-- =====================================================================

-- Certificado: ver segue o card; mexer só o admin
drop policy if exists bi_cert_historico_select on public.bi_cert_historico;
drop policy if exists bi_cert_historico_insert on public.bi_cert_historico;
drop policy if exists bi_cert_historico_update on public.bi_cert_historico;
drop policy if exists bi_cert_historico_delete on public.bi_cert_historico;
create policy bi_cert_historico_select on public.bi_cert_historico for select to authenticated using (public.bi_ve_painel('portal:cert-'));
create policy bi_cert_historico_insert on public.bi_cert_historico for insert to authenticated with check (public.bi_is_admin());
create policy bi_cert_historico_update on public.bi_cert_historico for update to authenticated using (public.bi_is_admin()) with check (public.bi_is_admin());
create policy bi_cert_historico_delete on public.bi_cert_historico for delete to authenticated using (public.bi_is_admin());

drop policy if exists bi_cert_ajustes_select on public.bi_cert_ajustes;
drop policy if exists bi_cert_ajustes_insert on public.bi_cert_ajustes;
drop policy if exists bi_cert_ajustes_update on public.bi_cert_ajustes;
drop policy if exists bi_cert_ajustes_delete on public.bi_cert_ajustes;
create policy bi_cert_ajustes_select on public.bi_cert_ajustes for select to authenticated using (public.bi_ve_painel('portal:cert-'));
create policy bi_cert_ajustes_insert on public.bi_cert_ajustes for insert to authenticated with check (public.bi_is_admin());
create policy bi_cert_ajustes_update on public.bi_cert_ajustes for update to authenticated using (public.bi_is_admin()) with check (public.bi_is_admin());
create policy bi_cert_ajustes_delete on public.bi_cert_ajustes for delete to authenticated using (public.bi_is_admin());

drop policy if exists bi_cert_vinculos_select on public.bi_cert_vinculos;
drop policy if exists bi_cert_vinculos_insert on public.bi_cert_vinculos;
drop policy if exists bi_cert_vinculos_update on public.bi_cert_vinculos;
drop policy if exists bi_cert_vinculos_delete on public.bi_cert_vinculos;
create policy bi_cert_vinculos_select on public.bi_cert_vinculos for select to authenticated using (public.bi_ve_painel('portal:cert-'));
create policy bi_cert_vinculos_insert on public.bi_cert_vinculos for insert to authenticated with check (public.bi_is_admin());
create policy bi_cert_vinculos_update on public.bi_cert_vinculos for update to authenticated using (public.bi_is_admin()) with check (public.bi_is_admin());
create policy bi_cert_vinculos_delete on public.bi_cert_vinculos for delete to authenticated using (public.bi_is_admin());

-- Position: ver segue os cards; bastidores (modelo, lançamentos do portal) só o admin
drop policy if exists bi_position_cargas_select on public.bi_position_cargas;
create policy bi_position_cargas_select on public.bi_position_cargas for select to authenticated
  using (public.bi_ve_painel('portal:position-'));

drop policy if exists bi_position_detalhe_select on public.bi_position_detalhe;
create policy bi_position_detalhe_select on public.bi_position_detalhe for select to authenticated using (
  public.bi_is_admin()
  or (tipo = 'vendas' and (public.bi_ve_painel('portal:position-sales') or public.bi_ve_painel('portal:position-diffs')))
  or (tipo = 'compras' and public.bi_ve_painel('portal:position-purchases'))
  or (tipo like 'cert\_%' and public.bi_ve_painel('portal:cert-'))
  or (tipo = 'fisica_itens' and public.bi_ve_painel('portal:position-physical'))
  or (tipo = 'termm_itens' and public.bi_ve_painel('portal:position-overview'))
  or (tipo = 'comercial' and public.bi_ve_painel('portal:position-commercial'))
  or (tipo <> all (array['vendas', 'compras', 'fisica_itens', 'termm_itens', 'comercial']) and tipo not like 'cert\_%'
      and public.bi_ve_painel('portal:position-contracts')));

drop policy if exists bi_position_lancamentos_select on public.bi_position_lancamentos;
create policy bi_position_lancamentos_select on public.bi_position_lancamentos for select to authenticated using (public.bi_is_admin());
drop policy if exists bi_position_modelo_select on public.bi_position_modelo;
create policy bi_position_modelo_select on public.bi_position_modelo for select to authenticated using (public.bi_is_admin());

-- Funções de escrita do Position e do Certificado: só o admin
create or replace function public.bi_position_publicar(p_data_ref date, p_nome text, p_resumo jsonb, p_detalhes jsonb, p_alerta text default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_tipo text;
begin
  if not public.bi_is_admin() then
    raise exception 'Access denied';
  end if;
  insert into public.bi_position_cargas (data_ref, nome_arquivo, resumo, enviado_por)
  values (p_data_ref, p_nome, p_resumo,
          (select nullif(split_part(nome, ' ', 1), '') from public.bi_perfis where id = auth.uid()))
  returning id into v_id;

  for v_tipo in select jsonb_object_keys(p_detalhes) loop
    insert into public.bi_position_detalhe (fonte, tipo, carga_id, linhas, updated_at)
    values ('planilha', v_tipo, v_id, p_detalhes -> v_tipo, now())
    on conflict (fonte, tipo) do update set carga_id = excluded.carga_id, linhas = excluded.linhas, updated_at = now();
  end loop;

  -- painéis e notificações só acompanham a fonte que está valendo
  if (select valor #>> '{}' from public.bi_config where chave = 'position_fonte') is distinct from 'api' then
    perform set_config('bi.sem_notificacao', '1', true);
    update public.bi_dashboards set atualizado_em = now()
     where link like 'portal:position-%' and link <> 'portal:position-overview';
    perform set_config('bi.sem_notificacao', '', true);
    update public.bi_dashboards set atualizado_em = now() where link = 'portal:position-overview';

    if nullif(trim(p_alerta), '') is not null then
      insert into public.bi_notificacoes (dashboard_id, titulo, mensagem)
      select id, 'Fixation alert', left(p_alerta, 300) from public.bi_dashboards where link = 'portal:position-contracts';
    end if;
  end if;
  return v_id;
end;
$$;

create or replace function public.bi_position_salvar_modelo(p_modelo jsonb, p_nome text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.bi_is_admin() then
    raise exception 'Access denied';
  end if;
  insert into public.bi_position_modelo (id, modelo, nome_arquivo, enviado_por, atualizado_em)
  values (1, p_modelo, p_nome, (select nullif(split_part(nome, ' ', 1), '') from public.bi_perfis where id = auth.uid()), now())
  on conflict (id) do update set modelo = excluded.modelo, nome_arquivo = excluded.nome_arquivo,
    enviado_por = excluded.enviado_por, atualizado_em = now();
end;
$$;

create or replace function public.bi_cert_historico_importar(p_certificado text, p_linhas jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_autor text;
  v_n integer;
begin
  if not public.bi_is_admin() then
    raise exception 'permission denied: only administrators can import the certificate history';
  end if;
  v_autor := (select nullif(nome, '') from public.bi_perfis where id = auth.uid());
  delete from public.bi_cert_historico where certificado = p_certificado and origem = 'planilha';
  insert into public.bi_cert_historico (certificado, origem, ordem, compra, id_cert, fornecedor, fazenda, sacas, usado, vencimento, vinculos, importado_por)
  select p_certificado, 'planilha', (l ->> 'ordem')::int, l ->> 'compra', l ->> 'id_cert', l ->> 'fornecedor', l ->> 'fazenda',
         (l ->> 'sacas')::numeric, (l ->> 'usado')::numeric, (l ->> 'vencimento')::date,
         coalesce(l -> 'vinculos', '[]'::jsonb), v_autor
  from jsonb_array_elements(p_linhas) l;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Daily Report: lançar fica com os admins do Informativo (antes: qualquer leitor)
drop policy if exists lancamentos_insert on public.lancamentos;
create policy lancamentos_insert on public.lancamentos for insert to authenticated
  with check (public.bi_informativo_admin());

-- Pricing: só o admin do portal (é usado pelo link direto do Informativo)
drop policy if exists negociacoes_acesso on public.negociacoes;
create policy negociacoes_acesso on public.negociacoes for all to authenticated
  using (public.bi_is_admin()) with check (public.bi_is_admin());

-- =====================================================================
-- 31. BUYER BIDS (planilha "Base comprador - Negócios realizados")
-- =====================================================================
-- Cotações das tradings/exportadoras por qualidade e catação (aba "Base
-- Comprador SAFRA NOVA") e os negócios fechados (aba "Negócios Realizados").
-- A planilha é lida no navegador e cada envio vira uma carga nova (as
-- anteriores ficam guardadas: um envio errado não apaga o que havia).
--   dados = { qualidades: [{ k, nome }], qualidades_neg: [{ k, nome }],
--             base:     [{ d: "2026-11-17", e: "STONEX", q: { "GC 20%": [preço, diff] } }],
--             negocios: [{ d, e, s: sacas, q: { "Good Cup": [preço, diff] } }] }
-- Vê quem tem acesso ao card portal:compradores; enviar a planilha: o admin (e quem ele liberar na seção 32).
-- Pré-requisito: seções 1 a 3 (bi_ve_painel, bi_is_admin). Pode rodar de novo.
-- ---------------------------------------------------------------------
create table if not exists public.bi_compradores_cargas (
  id             bigint generated always as identity primary key,
  dados          jsonb not null,
  nome_arquivo   text,
  cotacoes       integer,
  negocios       integer,
  enviado_em     timestamptz not null default now(),
  enviado_por    text,
  created_by     uuid default auth.uid() references public.bi_perfis (id) on delete set null
);

-- quem enviou e quando: sempre o usuário logado (não vem do navegador);
-- e a data do card avança (gera o aviso "… was updated" no sininho)
create or replace function public.bi_compradores_enviado()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.created_by := auth.uid();
  new.enviado_por := (select nullif(nome, '') from public.bi_perfis where id = auth.uid());
  new.enviado_em := now();
  new.cotacoes := jsonb_array_length(coalesce(new.dados -> 'base', '[]'::jsonb));
  new.negocios := jsonb_array_length(coalesce(new.dados -> 'negocios', '[]'::jsonb));
  update public.bi_dashboards set atualizado_em = now() where link = 'portal:compradores';
  return new;
end;
$$;
drop trigger if exists bi_compradores_enviado on public.bi_compradores_cargas;
create trigger bi_compradores_enviado before insert on public.bi_compradores_cargas
  for each row execute function public.bi_compradores_enviado();

alter table public.bi_compradores_cargas enable row level security;
drop policy if exists bi_compradores_select on public.bi_compradores_cargas;
create policy bi_compradores_select on public.bi_compradores_cargas for select to authenticated
  using (public.bi_ve_painel('portal:compradores'));
drop policy if exists bi_compradores_insert on public.bi_compradores_cargas;
create policy bi_compradores_insert on public.bi_compradores_cargas for insert to authenticated
  with check (public.bi_is_admin());
-- sem update/delete pelo portal: cada envio é uma carga nova

-- Card "Buyer Bids" na categoria do Dashboard Commercial / Price List (ou na
-- primeira categoria). Depois é só liberar o acesso em Administração → Usuários.
insert into public.bi_dashboards (categoria_id, titulo, descricao, link, frequencia, ativo, ordem)
select coalesce(
         (select categoria_id from public.bi_dashboards where link = 'portal:precos-europe'),
         (select id from public.bi_categorias order by ordem, id limit 1)),
       'Buyer Bids', 'Diffs offered by buyers by quality and screen cleaning, who pays best, and the deals closed.',
       'portal:compradores', 'diaria', true, 9
where not exists (select 1 from public.bi_dashboards d where d.link = 'portal:compradores');
notify pgrst, 'reload schema';

-- Para conferir:
--   select id, nome_arquivo, cotacoes, negocios, enviado_em, enviado_por from public.bi_compradores_cargas order by id desc;

-- =====================================================================
-- 32. BUYER BIDS: QUEM PODE ENVIAR A PLANILHA ALÉM DO ADMIN
-- =====================================================================
-- Quem mantém a planilha (ex.: Gustavo) envia sem virar administrador.
-- Fica numa tabela à parte (e não em bi_perfis, que cada um edita na própria
-- linha) e só o admin inclui ou retira alguém. Para enviar a pessoa também
-- precisa ter o card portal:compradores.
--   Liberar:  insert into public.bi_compradores_envio (user_id)
--             select id from public.bi_perfis where email = 'fulano@brascof.com';
--   Retirar:  delete from public.bi_compradores_envio where user_id = (select id from public.bi_perfis where email = 'fulano@brascof.com');
-- Pré-requisito: seção 31. Pode rodar de novo.
-- ---------------------------------------------------------------------
create table if not exists public.bi_compradores_envio (
  user_id    uuid primary key references public.bi_perfis (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.bi_compradores_envio enable row level security;
drop policy if exists bi_compradores_envio_select on public.bi_compradores_envio;
create policy bi_compradores_envio_select on public.bi_compradores_envio for select to authenticated
  using (user_id = auth.uid() or public.bi_is_admin());
drop policy if exists bi_compradores_envio_admin on public.bi_compradores_envio;
create policy bi_compradores_envio_admin on public.bi_compradores_envio for all to authenticated
  using (public.bi_is_admin()) with check (public.bi_is_admin());

-- o usuário logado pode enviar a planilha? (o portal usa para mostrar o botão)
create or replace function public.bi_envia_compradores()
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.bi_is_admin() or (
    public.bi_is_ativo()
    and public.bi_ve_painel('portal:compradores')
    and exists (select 1 from public.bi_compradores_envio where user_id = auth.uid())
  );
$$;
revoke all on function public.bi_envia_compradores() from public, anon;
grant execute on function public.bi_envia_compradores() to authenticated;

drop policy if exists bi_compradores_insert on public.bi_compradores_cargas;
create policy bi_compradores_insert on public.bi_compradores_cargas for insert to authenticated
  with check (public.bi_envia_compradores());
notify pgrst, 'reload schema';

-- Para conferir:
--   select p.nome, p.email from public.bi_compradores_envio e join public.bi_perfis p on p.id = e.user_id;

-- =====================================================================
-- 33. DASHBOARD PURCHASES (compras por mês, fornecedor, corretor e qualidade)
-- Card portal:position-purchasing na mesma categoria do Dashboard Commercial.
-- Lê do Position as compras (tipo 'compras', histórico inteiro) e os contratos de
-- compra em aberto (tipo 'purchases', para as sacas a entregar); o corretor vem ao
-- vivo do Digisul pelo brascof-api (/api/compras-corretores, confere o acesso ao card).
-- A política abaixo é a da seção 30 com a linha do card novo. Pode rodar de novo.
-- =====================================================================
insert into public.bi_dashboards (categoria_id, titulo, descricao, link, frequencia, ativo, ordem)
select coalesce((select categoria_id from public.bi_dashboards where link = 'portal:position-commercial'),
                (select id from public.bi_categorias where nome = 'Position')),
       'Dashboard Purchases', 'Purchases: bags by month, suppliers, brokers, average diffs per quality and bags to be delivered.',
       'portal:position-purchasing', 'diaria', true, 8
where not exists (select 1 from public.bi_dashboards d where d.link = 'portal:position-purchasing');

drop policy if exists bi_position_detalhe_select on public.bi_position_detalhe;
create policy bi_position_detalhe_select on public.bi_position_detalhe for select to authenticated using (
  public.bi_is_admin()
  or (tipo = 'vendas' and (public.bi_ve_painel('portal:position-sales') or public.bi_ve_painel('portal:position-diffs')))
  or (tipo = 'compras' and public.bi_ve_painel('portal:position-purchases'))
  or (tipo in ('compras', 'purchases') and public.bi_ve_painel('portal:position-purchasing'))
  or (tipo like 'cert\_%' and public.bi_ve_painel('portal:cert-'))
  or (tipo = 'fisica_itens' and public.bi_ve_painel('portal:position-physical'))
  or (tipo = 'termm_itens' and public.bi_ve_painel('portal:position-overview'))
  or (tipo = 'comercial' and public.bi_ve_painel('portal:position-commercial'))
  or (tipo <> all (array['vendas', 'compras', 'fisica_itens', 'termm_itens', 'comercial']) and tipo not like 'cert\_%'
      and public.bi_ve_painel('portal:position-contracts')));
notify pgrst, 'reload schema';

-- =====================================================================
-- 34. ORGANIZAÇÃO: CATEGORIA "Position" E PAINÉIS FORA DE USO
-- A categoria "Position TESTES" passa a se chamar "Position" (a "Position" vazia,
-- criada à parte, sai). Open Contracts, Export Sales, Purchases e Export Sale Diffs
-- ficam desativados: somem da tela de todos e voltam marcando "ativo" na
-- Administração. O código dos painéis continua no portal. Pode rodar de novo.
-- =====================================================================
delete from public.bi_categorias c
where c.nome = 'Position'
  and exists (select 1 from public.bi_categorias where nome = 'Position TESTES')
  and not exists (select 1 from public.bi_dashboards d where d.categoria_id = c.id);
update public.bi_categorias set nome = 'Position' where nome = 'Position TESTES';
update public.bi_dashboards set ativo = false
where link in ('portal:position-contracts', 'portal:position-sales', 'portal:position-purchases', 'portal:position-diffs');

-- =====================================================================
-- 35. DASHBOARD COMMERCIAL PASSA A SE CHAMAR "Dashboard Sales"
-- Mesmo painel (link portal:position-commercial), agora com as abas
-- Sales Overview e By client. Pode rodar de novo.
-- =====================================================================
update public.bi_dashboards
set titulo = 'Dashboard Sales',
    descricao = 'Export sales: contracts, bags, average diffs, bags per client, a per-client view by quality and screen, and what is left to ship.'
where link = 'portal:position-commercial' and titulo = 'Dashboard Commercial';

-- =====================================================================
-- 36. CONTRATOS FUTUROS (contrato de compra e venda em Word e controle da ClickSign)
-- Card portal:contratos-futuros. Os contratos vêm ao vivo do Digisul pelo brascof-api
-- (/api/contratos-futuros: modalidade "Futuro", emitidos a partir de 2026). Aqui fica:
--   bi_ctr_futuros     o controle de cada contrato: gerado → enviado (ClickSign) → assinado,
--                      com quem e quando; "dispensado" = não precisa do documento.
--                      `dados` guarda os campos do último documento gerado (refaz igual).
--   bi_ctr_vendedores  qualificação de cada vendedor no contrato (CPF/CNPJ, IE, município),
--                      pelo nome do fornecedor no Digisul; preenchida com os contratos já feitos.
--   bi_ctr_modelos     o modelo do contrato (.docx em base64) com os marcadores {{...}}.
-- Vê e trabalha quem tem o card; o modelo só o admin troca. Pode rodar de novo.
-- =====================================================================
create table if not exists public.bi_ctr_futuros (
  contrato      text primary key,
  status        text not null default 'gerado' check (status in ('gerado', 'enviado', 'assinado', 'dispensado')),
  email         text,
  dados         jsonb,
  obs           text,
  origem        text not null default 'portal' check (origem in ('portal', 'planilha')),
  gerado_em     timestamptz,
  gerado_por    text,
  enviado_em    timestamptz,
  enviado_por   text,
  assinado_em   timestamptz,
  assinado_por  text,
  atualizado_em timestamptz not null default now(),
  atualizado_por text,
  updated_by    uuid default auth.uid() references public.bi_perfis (id) on delete set null
);

create table if not exists public.bi_ctr_vendedores (
  nome          text primary key,             -- fornecedor como vem do Digisul
  documento     text,                         -- CPF ou CNPJ
  ie            text,
  cidade        text,
  uf            text,
  qualificacao  text,                         -- o texto depois do nome no contrato
  email         text,
  atualizado_em timestamptz not null default now(),
  atualizado_por text
);

create table if not exists public.bi_ctr_modelos (
  id            text primary key,             -- 'futuro'
  nome_arquivo  text,
  conteudo      text not null,                -- .docx em base64
  atualizado_em timestamptz not null default now(),
  atualizado_por text
);

-- quem mudou e quando: sempre o usuário logado (não vem do navegador). No controle, cada
-- passo guarda quando aconteceu; gerar de novo (dados diferentes) atualiza o gerado_em.
-- Importação da planilha (origem 'planilha', ou sem usuário no SQL Editor): as datas ficam
-- como vieram (vazias), porque a planilha não diz quando cada passo aconteceu.
create or replace function public.bi_ctr_autor()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  quem text := (select nullif(nome, '') from public.bi_perfis where id = auth.uid());
  antes text;
begin
  new.atualizado_em := now();
  new.atualizado_por := coalesce(quem, new.atualizado_por);
  -- (ifs separados: o plpgsql não pode ler new.origem nas tabelas que não têm a coluna)
  if tg_table_name <> 'bi_ctr_futuros' or auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' and new.origem = 'planilha' then return new; end if;
  if tg_op = 'UPDATE' then antes := old.status; end if;
  new.updated_by := auth.uid();
  if new.dados is not null and (tg_op = 'INSERT' or new.dados is distinct from old.dados) then
    new.gerado_em := now(); new.gerado_por := coalesce(quem, new.gerado_por);
  end if;
  -- as datas de envio e assinatura marcam a mudança de status (não uma edição qualquer)
  if new.status in ('enviado', 'assinado') and new.enviado_em is null and coalesce(antes, '') not in ('enviado', 'assinado') then
    new.enviado_em := now(); new.enviado_por := coalesce(quem, new.enviado_por);
  end if;
  if new.status = 'assinado' and new.assinado_em is null and coalesce(antes, '') <> 'assinado' then
    new.assinado_em := now(); new.assinado_por := coalesce(quem, new.assinado_por);
  end if;
  -- voltou um passo: limpa o que deixou de valer
  if new.status in ('gerado', 'dispensado') then new.enviado_em := null; new.enviado_por := null; end if;
  if new.status <> 'assinado' then new.assinado_em := null; new.assinado_por := null; end if;
  return new;
end;
$$;
drop trigger if exists bi_ctr_futuros_autor on public.bi_ctr_futuros;
create trigger bi_ctr_futuros_autor before insert or update on public.bi_ctr_futuros
  for each row execute function public.bi_ctr_autor();
drop trigger if exists bi_ctr_vendedores_autor on public.bi_ctr_vendedores;
create trigger bi_ctr_vendedores_autor before insert or update on public.bi_ctr_vendedores
  for each row execute function public.bi_ctr_autor();
drop trigger if exists bi_ctr_modelos_autor on public.bi_ctr_modelos;
create trigger bi_ctr_modelos_autor before insert or update on public.bi_ctr_modelos
  for each row execute function public.bi_ctr_autor();

alter table public.bi_ctr_futuros    enable row level security;
alter table public.bi_ctr_vendedores enable row level security;
alter table public.bi_ctr_modelos    enable row level security;

drop policy if exists bi_ctr_futuros_select on public.bi_ctr_futuros;
create policy bi_ctr_futuros_select on public.bi_ctr_futuros for select to authenticated
  using (public.bi_ve_painel('portal:contratos-futuros'));
drop policy if exists bi_ctr_futuros_insert on public.bi_ctr_futuros;
create policy bi_ctr_futuros_insert on public.bi_ctr_futuros for insert to authenticated
  with check (public.bi_ve_painel('portal:contratos-futuros'));
drop policy if exists bi_ctr_futuros_update on public.bi_ctr_futuros;
create policy bi_ctr_futuros_update on public.bi_ctr_futuros for update to authenticated
  using (public.bi_ve_painel('portal:contratos-futuros')) with check (public.bi_ve_painel('portal:contratos-futuros'));
drop policy if exists bi_ctr_futuros_delete on public.bi_ctr_futuros;
create policy bi_ctr_futuros_delete on public.bi_ctr_futuros for delete to authenticated
  using (public.bi_is_admin());

drop policy if exists bi_ctr_vendedores_select on public.bi_ctr_vendedores;
create policy bi_ctr_vendedores_select on public.bi_ctr_vendedores for select to authenticated
  using (public.bi_ve_painel('portal:contratos-futuros'));
drop policy if exists bi_ctr_vendedores_insert on public.bi_ctr_vendedores;
create policy bi_ctr_vendedores_insert on public.bi_ctr_vendedores for insert to authenticated
  with check (public.bi_ve_painel('portal:contratos-futuros'));
drop policy if exists bi_ctr_vendedores_update on public.bi_ctr_vendedores;
create policy bi_ctr_vendedores_update on public.bi_ctr_vendedores for update to authenticated
  using (public.bi_ve_painel('portal:contratos-futuros')) with check (public.bi_ve_painel('portal:contratos-futuros'));

drop policy if exists bi_ctr_modelos_select on public.bi_ctr_modelos;
create policy bi_ctr_modelos_select on public.bi_ctr_modelos for select to authenticated
  using (public.bi_ve_painel('portal:contratos-futuros'));
drop policy if exists bi_ctr_modelos_admin on public.bi_ctr_modelos;
create policy bi_ctr_modelos_admin on public.bi_ctr_modelos for all to authenticated
  using (public.bi_is_admin()) with check (public.bi_is_admin());

-- Card na categoria do Dashboard Purchases. Depois é só liberar o acesso em Administração → Usuários.
insert into public.bi_dashboards (categoria_id, titulo, descricao, link, frequencia, ativo, ordem)
select coalesce((select categoria_id from public.bi_dashboards where link = 'portal:position-purchasing'),
                (select id from public.bi_categorias order by ordem, id limit 1)),
       'Future Contracts', 'Future purchase contracts from Digisul: generate the contract in Word and track what was sent through ClickSign and signed.',
       'portal:contratos-futuros', 'manual', true, 10
where not exists (select 1 from public.bi_dashboards d where d.link = 'portal:contratos-futuros');
notify pgrst, 'reload schema';

-- Para conferir:
--   select status, origem, count(*) from public.bi_ctr_futuros group by 1, 2 order by 1, 2;
--   select count(*), count(documento), count(qualificacao), count(email) from public.bi_ctr_vendedores;

-- =====================================================================
-- 37. POSITION PUBLICADA (o dia que os usuários veem no Overview e na Physical Position)
-- O admin escolhe o dia e publica: o resumo é copiado (congelado), porque a versão do
-- Digisul de um dia é reescrita a cada sincronização. Sem publicação, todos veem a última.
-- =====================================================================
create table if not exists public.bi_position_publicada (
  fonte text primary key check (fonte in ('planilha', 'api')),
  carga_id bigint,
  data_ref date not null,
  nome_arquivo text,
  enviado_por text,
  created_at timestamptz,
  resumo jsonb not null,
  publicado_em timestamptz not null default now(),
  publicado_por text
);
alter table public.bi_position_publicada enable row level security;
drop policy if exists bi_position_publicada_select on public.bi_position_publicada;
create policy bi_position_publicada_select on public.bi_position_publicada for select using (public.bi_ve_painel('portal:position-'::text));
grant select on public.bi_position_publicada to authenticated;

create or replace function public.bi_position_publicar_dia(p_data_ref date)
returns date
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_fonte text;
  v_quem text;
  v_n int := 0;
  c record;
begin
  if not public.bi_publica_position() then
    raise exception 'Access denied';
  end if;
  v_quem := (select nullif(split_part(nome, ' ', 1), '') from public.bi_perfis where id = auth.uid());
  foreach v_fonte in array array['planilha', 'api'] loop
    select id, data_ref, nome_arquivo, enviado_por, created_at, resumo into c
      from public.bi_position_cargas
     where fonte = v_fonte and data_ref <= p_data_ref
     order by data_ref desc, id desc limit 1;
    if found then
      insert into public.bi_position_publicada (fonte, carga_id, data_ref, nome_arquivo, enviado_por, created_at, resumo, publicado_em, publicado_por)
      values (v_fonte, c.id, c.data_ref, c.nome_arquivo, c.enviado_por, c.created_at, c.resumo, now(), v_quem)
      on conflict (fonte) do update set carga_id = excluded.carga_id, data_ref = excluded.data_ref, nome_arquivo = excluded.nome_arquivo,
        enviado_por = excluded.enviado_por, created_at = excluded.created_at, resumo = excluded.resumo,
        publicado_em = excluded.publicado_em, publicado_por = excluded.publicado_por;
      v_n := v_n + 1;
    end if;
  end loop;
  if v_n = 0 then
    raise exception 'There is no Position on or before %', p_data_ref;
  end if;
  -- data nos cards; a notificação (sino) sai só do Overview
  perform set_config('bi.sem_notificacao', '1', true);
  update public.bi_dashboards set atualizado_em = now() where link = 'portal:position-physical';
  perform set_config('bi.sem_notificacao', '', true);
  update public.bi_dashboards set atualizado_em = now() where link = 'portal:position-overview';
  return p_data_ref;
end;
$$;
revoke all on function public.bi_position_publicar_dia(date) from public, anon;
grant execute on function public.bi_position_publicar_dia(date) to authenticated;
-- (bi_position_publicar, do upload da planilha, passou a não notificar o Overview quando há Position publicada)

-- =====================================================================
-- 38. "POSITION PUBLISHER": vê a Position como o admin e publica o dia (sem ser admin)
-- =====================================================================
alter table public.bi_perfis add column if not exists publica_position boolean not null default false;
grant select (publica_position), update (publica_position) on public.bi_perfis to authenticated;

create or replace function public.bi_protege_perfil()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  if auth.uid() is not null and not public.bi_is_admin() then
    new.is_admin := old.is_admin;
    new.gerencia_arquivos := old.gerencia_arquivos;
    new.publica_position := old.publica_position;
    new.ativo    := old.ativo;
    new.email    := old.email;
  end if;
  return new;
end;
$function$;

create or replace function public.bi_publica_position()
 returns boolean language sql stable security definer set search_path to 'public'
as $$
  select coalesce((select (p.is_admin or p.publica_position) and p.ativo from public.bi_perfis p where p.id = auth.uid()), false);
$$;
-- e bi_position_publicar_dia (seção 37) passa a checar public.bi_publica_position() em vez de bi_is_admin()

-- =====================================================================
-- 39. DASHBOARD PURCHASES, ABA DOMESTIC SALES (todas as vendas internas)
-- A sincronização grava o tipo 'vendas_internas' (a IntSales inteira, não só as em aberto).
-- Quem vê o Dashboard Purchases lê esse tipo; ele sai da regra "o resto" do Open Contracts.
-- Mesma política da seção 33 com as duas linhas mudadas. Pode rodar de novo.
-- =====================================================================
drop policy if exists bi_position_detalhe_select on public.bi_position_detalhe;
create policy bi_position_detalhe_select on public.bi_position_detalhe for select to authenticated using (
  public.bi_is_admin()
  or (tipo = 'vendas' and (public.bi_ve_painel('portal:position-sales') or public.bi_ve_painel('portal:position-diffs')))
  or (tipo = 'compras' and public.bi_ve_painel('portal:position-purchases'))
  or (tipo in ('compras', 'purchases', 'vendas_internas') and public.bi_ve_painel('portal:position-purchasing'))
  or (tipo like 'cert\_%' and public.bi_ve_painel('portal:cert-'))
  or (tipo = 'fisica_itens' and public.bi_ve_painel('portal:position-physical'))
  or (tipo = 'termm_itens' and public.bi_ve_painel('portal:position-overview'))
  or (tipo = 'comercial' and public.bi_ve_painel('portal:position-commercial'))
  or (tipo <> all (array['vendas', 'compras', 'fisica_itens', 'termm_itens', 'comercial', 'vendas_internas']) and tipo not like 'cert\_%'
      and public.bi_ve_painel('portal:position-contracts')));
notify pgrst, 'reload schema';

-- =====================================================================
-- 40. DASHBOARD PURCHASES PASSA A SE CHAMAR "Dashboard Purchases & Domestic Sales"
-- Mesmo painel (link portal:position-purchasing), agora com a aba Domestic Sales. Pode rodar de novo.
-- =====================================================================
update public.bi_dashboards
set titulo = 'Dashboard Purchases & Domestic Sales',
    descricao = 'Purchases and domestic sales: bags by month, suppliers and clients, brokers, average diffs per quality, bags to receive and to deliver, and fixations.'
where link = 'portal:position-purchasing';

-- =====================================================================
-- 41. DASHBOARD SALES, ABA CONTRACTS: CONTRATOS MARCADOS PARA PASSAR PARA A HACOFCO
-- Uma linha por contrato de exportação marcado; quem vê o Dashboard Sales marca e desmarca.
-- =====================================================================
create table if not exists public.bi_comercial_hacofco (
  contrato text primary key,
  marcado_por text,
  marcado_em timestamptz not null default now()
);
alter table public.bi_comercial_hacofco enable row level security;
drop policy if exists bi_comercial_hacofco_select on public.bi_comercial_hacofco;
drop policy if exists bi_comercial_hacofco_insert on public.bi_comercial_hacofco;
drop policy if exists bi_comercial_hacofco_delete on public.bi_comercial_hacofco;
create policy bi_comercial_hacofco_select on public.bi_comercial_hacofco for select using (public.bi_ve_painel('portal:position-commercial'));
create policy bi_comercial_hacofco_insert on public.bi_comercial_hacofco for insert with check (public.bi_ve_painel('portal:position-commercial'));
create policy bi_comercial_hacofco_delete on public.bi_comercial_hacofco for delete using (public.bi_ve_painel('portal:position-commercial'));
grant select, insert, delete on public.bi_comercial_hacofco to authenticated;
create or replace function public.bi_comercial_hacofco_autor() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  new.marcado_por := (select nullif(split_part(nome, ' ', 1), '') from public.bi_perfis where id = auth.uid());
  new.marcado_em := now();
  return new;
end $$;
drop trigger if exists bi_comercial_hacofco_autor on public.bi_comercial_hacofco;
create trigger bi_comercial_hacofco_autor before insert on public.bi_comercial_hacofco for each row execute function public.bi_comercial_hacofco_autor();

-- =====================================================================
-- 42. CHECK-UP MTM: APONTAMENTOS MARCADOS COMO "OK, CIENTE"
-- Uma linha por apontamento aceito (ex.: diferença do cálculo inverso que a mesa conhece).
-- A chave leva tipo|contrato|categoria|texto do apontamento: se o valor mudar no Digisul,
-- o texto muda e o apontamento volta a aparecer. Quem vê o card MTM Check-up marca e desmarca.
-- =====================================================================
create table if not exists public.bi_checkup_ok (
  chave text primary key,
  tipo text not null,
  contrato text not null,
  categoria text,
  mensagem text,
  marcado_por text,
  marcado_em timestamptz not null default now()
);
alter table public.bi_checkup_ok enable row level security;
drop policy if exists bi_checkup_ok_select on public.bi_checkup_ok;
drop policy if exists bi_checkup_ok_insert on public.bi_checkup_ok;
drop policy if exists bi_checkup_ok_delete on public.bi_checkup_ok;
create policy bi_checkup_ok_select on public.bi_checkup_ok for select using (public.bi_ve_painel('portal:checkup-mtm'));
create policy bi_checkup_ok_insert on public.bi_checkup_ok for insert with check (public.bi_ve_painel('portal:checkup-mtm'));
create policy bi_checkup_ok_delete on public.bi_checkup_ok for delete using (public.bi_ve_painel('portal:checkup-mtm'));
grant select, insert, delete on public.bi_checkup_ok to authenticated;
create or replace function public.bi_checkup_ok_autor() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  new.marcado_por := (select nullif(split_part(nome, ' ', 1), '') from public.bi_perfis where id = auth.uid());
  new.marcado_em := now();
  return new;
end $$;
drop trigger if exists bi_checkup_ok_autor on public.bi_checkup_ok;
create trigger bi_checkup_ok_autor before insert on public.bi_checkup_ok for each row execute function public.bi_checkup_ok_autor();
-- =====================================================================
-- 43. POSITION PUBLICADA: CONTRATOS DE CADA DIA GUARDADOS
-- bi_position_detalhe só guarda os contratos da versão mais recente de cada fonte:
-- a sincronização do Digisul do dia seguinte sobrescreve os do dia anterior. Quem
-- publicava um dia que já não era o mais recente ficava sem a cópia dos contratos
-- (bi_position_detalhe_pub) e a tela avisava "The contracts behind each number are
-- only kept for the latest Position." ao clicar num número (caso de 15/12/2026).
-- Agora, antes de gravar uma versão nova, os contratos da versão que sai vão para
-- bi_position_detalhe_dia (as 15 últimas de cada fonte), e bi_position_publicar_dia
-- copia de lá quando o dia publicado já não é o mais recente.
-- Também registra aqui o que já existia no banco e faltava neste arquivo:
-- bi_position_detalhe_pub, bi_position_simulacoes e bi_position_peneiras.
-- Pode rodar de novo à vontade. Depois de rodar, publique o dia de novo.
-- =====================================================================

-- cópia dos contratos da versão publicada (feita ao publicar o dia)
create table if not exists public.bi_position_detalhe_pub (
  fonte      text not null,
  tipo       text not null,
  carga_id   bigint not null,
  linhas     jsonb,
  copiado_em timestamptz not null default now(),
  primary key (fonte, tipo)
);
alter table public.bi_position_detalhe_pub enable row level security;
drop policy if exists bi_position_detalhe_pub_select on public.bi_position_detalhe_pub;
create policy bi_position_detalhe_pub_select on public.bi_position_detalhe_pub for select using (
  public.bi_is_admin()
  or (tipo = 'vendas' and (public.bi_ve_painel('portal:position-sales') or public.bi_ve_painel('portal:position-diffs')))
  or (tipo = 'compras' and public.bi_ve_painel('portal:position-purchases'))
  or (tipo in ('compras', 'purchases', 'vendas_internas') and public.bi_ve_painel('portal:position-purchasing'))
  or (tipo = 'fisica_itens' and public.bi_ve_painel('portal:position-physical'))
  or (tipo = 'termm_itens' and public.bi_ve_painel('portal:position-overview'))
  or (tipo = 'comercial' and public.bi_ve_painel('portal:position-commercial'))
  or (tipo not in ('vendas', 'compras', 'fisica_itens', 'termm_itens', 'comercial', 'vendas_internas')
      and tipo not like 'cert\_%' and public.bi_ve_painel('portal:position-contracts')));
grant select on public.bi_position_detalhe_pub to authenticated;

-- simulações da Physical (retirar contratos): só o admin
create table if not exists public.bi_position_simulacoes (
  id         bigint generated by default as identity primary key,
  nome       text not null check (length(trim(nome)) > 0),
  contratos  jsonb not null default '[]'::jsonb,
  criado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.bi_position_simulacoes enable row level security;
drop policy if exists bi_position_simulacoes_admin on public.bi_position_simulacoes;
create policy bi_position_simulacoes_admin on public.bi_position_simulacoes for all using (public.bi_is_admin()) with check (public.bi_is_admin());

-- contratos das versões anteriores de cada fonte (só as funções abaixo leem e gravam)
create table if not exists public.bi_position_detalhe_dia (
  fonte       text not null,
  tipo        text not null,
  carga_id    bigint not null,
  linhas      jsonb,
  guardado_em timestamptz not null default now(),
  primary key (carga_id, tipo)
);
create index if not exists bi_position_detalhe_dia_fonte on public.bi_position_detalhe_dia (fonte, carga_id desc);
alter table public.bi_position_detalhe_dia enable row level security;
revoke all on public.bi_position_detalhe_dia from public, anon, authenticated;

-- guarda os contratos da versão que vai ser substituída (chamada antes de gravar uma versão nova)
create or replace function public.bi_position_guardar_dia(p_fonte text, p_carga_nova bigint)
returns void
language plpgsql security definer set search_path to 'public'
as $$
begin
  insert into public.bi_position_detalhe_dia (fonte, tipo, carga_id, linhas)
  select d.fonte, d.tipo, d.carga_id, d.linhas from public.bi_position_detalhe d
   where d.fonte = p_fonte and d.carga_id is distinct from p_carga_nova and d.tipo not like 'cert\_%'
  on conflict (carga_id, tipo) do update set linhas = excluded.linhas, guardado_em = now();
  -- só as 15 últimas versões de cada fonte (cerca de 0,7 MB cada)
  delete from public.bi_position_detalhe_dia
   where fonte = p_fonte
     and carga_id not in (select x.carga_id from (select distinct carga_id from public.bi_position_detalhe_dia
                                                    where fonte = p_fonte order by carga_id desc limit 15) x);
end;
$$;
revoke all on function public.bi_position_guardar_dia(text, bigint) from public, anon, authenticated;

-- Digisul: igual à versão do banco, guardando antes os contratos do dia anterior
create or replace function public.bi_position_publicar_api(p_data_ref date, p_resumo jsonb, p_detalhes jsonb, p_origem text, p_alerta text default null)
returns bigint
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_id bigint;
  v_tipo text;
  v_novo_dia boolean;
  v_avisa boolean;
begin
  v_novo_dia := not exists (select 1 from public.bi_position_cargas where fonte = 'api' and data_ref = p_data_ref);
  -- aviso de painel atualizado e alerta de fixação: só no 1º do dia, com o Digisul como fonte oficial
  v_avisa := v_novo_dia and (select valor #>> '{}' from public.bi_config where chave = 'position_fonte') = 'api';
  insert into public.bi_position_cargas (data_ref, nome_arquivo, resumo, enviado_por, fonte, created_by)
  values (p_data_ref, 'Digisul API', p_resumo, p_origem, 'api', null)
  on conflict (data_ref) where fonte = 'api'
  do update set resumo = excluded.resumo, enviado_por = excluded.enviado_por, created_at = now()
  returning id into v_id;

  -- seção 43: os contratos do dia anterior vão para bi_position_detalhe_dia antes de serem sobrescritos
  perform public.bi_position_guardar_dia('api', v_id);

  for v_tipo in select jsonb_object_keys(p_detalhes) loop
    insert into public.bi_position_detalhe (fonte, tipo, carga_id, linhas, updated_at)
    values ('api', v_tipo, v_id, p_detalhes -> v_tipo, now())
    on conflict (fonte, tipo) do update set carga_id = excluded.carga_id, linhas = excluded.linhas, updated_at = now();
  end loop;

  -- data nos cards (Position e certificados), sem notificação, qualquer que seja a fonte oficial
  -- (o Overview fica de fora quando vai avisar: o aviso sai da atualização logo abaixo)
  perform set_config('bi.sem_notificacao', '1', true);
  update public.bi_dashboards set atualizado_em = now()
   where link like 'portal:position-%' and not (v_avisa and link = 'portal:position-overview');
  if p_detalhes ? 'cert_compras' then
    update public.bi_dashboards set atualizado_em = now() where link like 'portal:cert-%';
  end if;
  perform set_config('bi.sem_notificacao', '', true);

  if v_avisa then
    update public.bi_dashboards set atualizado_em = now() where link = 'portal:position-overview';
    if nullif(trim(p_alerta), '') is not null then
      insert into public.bi_notificacoes (dashboard_id, titulo, mensagem)
      select id, 'Fixation alert', left(p_alerta, 300) from public.bi_dashboards where link = 'portal:position-contracts';
    end if;
  end if;
  return v_id;
end;
$$;
revoke all on function public.bi_position_publicar_api(date, jsonb, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.bi_position_publicar_api(date, jsonb, jsonb, text, text) to service_role;

-- planilha: igual à versão do banco, guardando antes os contratos do upload anterior
create or replace function public.bi_position_publicar(p_data_ref date, p_nome text, p_resumo jsonb, p_detalhes jsonb, p_alerta text default null)
returns bigint
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_id bigint;
  v_tipo text;
begin
  if not public.bi_is_admin() then
    raise exception 'Access denied';
  end if;
  insert into public.bi_position_cargas (data_ref, nome_arquivo, resumo, enviado_por)
  values (p_data_ref, p_nome, p_resumo,
          (select nullif(split_part(nome, ' ', 1), '') from public.bi_perfis where id = auth.uid()))
  returning id into v_id;

  -- seção 43: os contratos do upload anterior vão para bi_position_detalhe_dia
  perform public.bi_position_guardar_dia('planilha', v_id);

  for v_tipo in select jsonb_object_keys(p_detalhes) loop
    insert into public.bi_position_detalhe (fonte, tipo, carga_id, linhas, updated_at)
    values ('planilha', v_tipo, v_id, p_detalhes -> v_tipo, now())
    on conflict (fonte, tipo) do update set carga_id = excluded.carga_id, linhas = excluded.linhas, updated_at = now();
  end loop;

  -- painéis e notificações só acompanham a fonte que está valendo
  if (select valor #>> '{}' from public.bi_config where chave = 'position_fonte') is distinct from 'api' then
    perform set_config('bi.sem_notificacao', '1', true);
    update public.bi_dashboards set atualizado_em = now()
     where link like 'portal:position-%' and link <> 'portal:position-overview';
    if exists (select 1 from public.bi_position_publicada) then
      update public.bi_dashboards set atualizado_em = now() where link = 'portal:position-overview';
    end if;
    perform set_config('bi.sem_notificacao', '', true);
    if not exists (select 1 from public.bi_position_publicada) then
      update public.bi_dashboards set atualizado_em = now() where link = 'portal:position-overview';
    end if;

    if nullif(trim(p_alerta), '') is not null then
      insert into public.bi_notificacoes (dashboard_id, titulo, mensagem)
      select id, 'Fixation alert', left(p_alerta, 300) from public.bi_dashboards where link = 'portal:position-contracts';
    end if;
  end if;
  return v_id;
end;
$$;
revoke all on function public.bi_position_publicar(date, text, jsonb, jsonb, text) from public, anon;
grant execute on function public.bi_position_publicar(date, text, jsonb, jsonb, text) to authenticated;

-- publicar o dia: copia os contratos da versão mais recente ou, se ela já foi substituída, dos guardados
-- (sem os contratos do Digisul ou da fonte oficial não publica: dá erro e a publicação anterior continua)
create or replace function public.bi_position_publicar_dia(p_data_ref date)
returns date
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_fonte text;
  v_quem text;
  v_n int := 0;
  v_linhas int;
  v_oficial text;
  c record;
begin
  if not public.bi_publica_position() then
    raise exception 'Access denied';
  end if;
  v_quem := (select nullif(split_part(nome, ' ', 1), '') from public.bi_perfis where id = auth.uid());
  v_oficial := coalesce((select valor #>> '{}' from public.bi_config where chave = 'position_fonte'), 'planilha');
  foreach v_fonte in array array['planilha', 'api'] loop
    select id, data_ref, nome_arquivo, enviado_por, created_at, resumo into c
      from public.bi_position_cargas
     where fonte = v_fonte and data_ref <= p_data_ref
     order by data_ref desc, id desc limit 1;
    if found then
      insert into public.bi_position_publicada (fonte, carga_id, data_ref, nome_arquivo, enviado_por, created_at, resumo, publicado_em, publicado_por)
      values (v_fonte, c.id, c.data_ref, c.nome_arquivo, c.enviado_por, c.created_at, c.resumo, now(), v_quem)
      on conflict (fonte) do update set carga_id = excluded.carga_id, data_ref = excluded.data_ref, nome_arquivo = excluded.nome_arquivo,
        enviado_por = excluded.enviado_por, created_at = excluded.created_at, resumo = excluded.resumo,
        publicado_em = excluded.publicado_em, publicado_por = excluded.publicado_por;
      -- guarda os contratos dessa versão: da tabela atual se ela ainda é a mais recente, senão dos dias guardados
      delete from public.bi_position_detalhe_pub where fonte = v_fonte;
      insert into public.bi_position_detalhe_pub (fonte, tipo, carga_id, linhas)
        select d.fonte, d.tipo, d.carga_id, d.linhas from public.bi_position_detalhe d
         where d.fonte = v_fonte and d.carga_id = c.id and d.tipo not like 'cert\_%';
      get diagnostics v_linhas = row_count;
      if v_linhas = 0 then
        insert into public.bi_position_detalhe_pub (fonte, tipo, carga_id, linhas)
          select d.fonte, d.tipo, d.carga_id, d.linhas from public.bi_position_detalhe_dia d
           where d.fonte = v_fonte and d.carga_id = c.id;
        get diagnostics v_linhas = row_count;
      end if;
      -- nunca publicar sem os contratos o Digisul (Physical, Commercial e Purchasing usam sempre ele) nem a fonte oficial:
      -- a exceção desfaz tudo e a publicação anterior continua
      if v_linhas = 0 and (v_fonte = 'api' or v_fonte = v_oficial) then
        raise exception 'The contracts of the % Position are no longer stored, so it cannot be published. Publish a more recent day.',
          to_char(c.data_ref, 'DD/MM/YYYY');
      end if;
      v_n := v_n + 1;
    end if;
  end loop;
  if v_n = 0 then
    raise exception 'There is no Position on or before %', p_data_ref;
  end if;
  perform set_config('bi.sem_notificacao', '1', true);
  update public.bi_dashboards set atualizado_em = now() where link = 'portal:position-physical';
  perform set_config('bi.sem_notificacao', '', true);
  update public.bi_dashboards set atualizado_em = now() where link = 'portal:position-overview';
  return p_data_ref;
end;
$$;
revoke all on function public.bi_position_publicar_dia(date) from public, anon;
grant execute on function public.bi_position_publicar_dia(date) to authenticated;

-- peneiras da Physical (registro do que já estava no banco; sem mudança)
create or replace function public.bi_position_peneiras(p_fonte text, p_carga_id bigint default null)
returns jsonb
language sql stable security definer set search_path to 'public'
as $$
  select case when not public.bi_ve_painel('portal:position-physical') then null else coalesce((
    select jsonb_object_agg(t.k, t.m) from (
      select case d.tipo when 'inventory' then 'e' when 'purchases' then 'c' when 'expsales' then 'v' when 'intsales' then 'i' end as k,
        (select coalesce(jsonb_object_agg(x.chave, x.pen), '{}'::jsonb) from (
           select case when d.tipo = 'inventory' then r->>'lote' else r->>'contrato' end as chave,
                  case when d.tipo = 'inventory' then r->>'peneiras' else r->>'peneira' end as pen
           from jsonb_array_elements(case when jsonb_typeof(d.linhas) = 'array' then d.linhas else '[]'::jsonb end) r
        ) x where x.chave is not null and coalesce(x.pen, '') <> '') as m
      from (
        select tipo, linhas from public.bi_position_detalhe
          where p_carga_id is null and fonte = p_fonte and tipo in ('inventory', 'purchases', 'expsales', 'intsales')
        union all
        select tipo, linhas from public.bi_position_detalhe_pub
          where p_carga_id is not null and fonte = p_fonte and carga_id = p_carga_id and tipo in ('inventory', 'purchases', 'expsales', 'intsales')
      ) d
    ) t), '{}'::jsonb) end;
$$;

-- =====================================================================
-- 44. SHIPMENT: HISTÓRICO DO QUE MUDOU NO DIGISUL
-- Toda vez que o retrato das exportações é regravado (6h ou "Refresh"), este
-- gatilho compara o retrato novo com o anterior e guarda, por contrato e campo,
-- o valor de antes e o de agora: é o PROCV que o time fazia na planilha, feito
-- uma vez por dia para todos. Entram os contratos a embarcar no retrato anterior
-- ou no novo (o que embarcou aparece com data_saida, status_embarque…).
--   campo '_novo'  contrato que entrou na lista a embarcar (novo no Digisul)
--   campo '_saiu'  contrato a embarcar que sumiu do Digisul (renomeado, dividido, cancelado)
-- Ignora campos que mudam sem interessar à programação (saldo em US$, sacas saídas).
-- Se o retrato novo vier com bem menos linhas (consulta incompleta), não registra nada.
-- Um erro aqui nunca impede a gravação do retrato (só vira aviso no log).
-- Vê quem tem acesso ao card Shipment; ninguém grava pela API (só o gatilho).
-- Pré-requisitos: seções 25 e 27. Pode rodar de novo à vontade.
-- =====================================================================
create table if not exists public.bi_shipment_mudancas (
  id            bigint generated always as identity primary key,
  contrato      text not null,
  campo         text not null,
  de            text,
  para          text,
  detectado_em  timestamptz not null default now(),
  retrato_de    timestamptz,   -- hora da consulta ao Digisul do retrato anterior
  retrato_para  timestamptz    -- e a do novo
);
create index if not exists bi_shipment_mudancas_em on public.bi_shipment_mudancas (detectado_em desc);
create index if not exists bi_shipment_mudancas_contrato on public.bi_shipment_mudancas (contrato);

-- diferenças entre dois retratos (separada do gatilho para dar para testar com select)
create or replace function public.bi_shipment_diferencas(p_antes jsonb, p_depois jsonb)
returns table (contrato text, campo text, de text, para text)
language sql immutable set search_path = public
as $$
  with a as (select e->>'contrato' as c, e as v from jsonb_array_elements(p_antes) e),
       d as (select e->>'contrato' as c, e as v from jsonb_array_elements(p_depois) e)
  select d.c, k.k, a.v->>k.k, d.v->>k.k
  from d
  join a on a.c = d.c
  cross join lateral (select jsonb_object_keys(a.v || d.v) as k) k
  where (a.v->>'status_embarque' = 'To be Shipped' or d.v->>'status_embarque' = 'To be Shipped')
    and k.k <> all (array['saldo_usd', 'saida', 'com_bl'])
    and (a.v->k.k) is distinct from (d.v->k.k)
  union all
  select d.c, '_novo', null, d.v->>'status_embarque'
  from d
  where d.v->>'status_embarque' = 'To be Shipped' and not exists (select 1 from a where a.c = d.c)
  union all
  select a.c, '_saiu', a.v->>'status_embarque', null
  from a
  where a.v->>'status_embarque' = 'To be Shipped' and not exists (select 1 from d where d.c = a.c)
$$;

create or replace function public.bi_shipment_registra_mudancas()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if jsonb_typeof(old.linhas) <> 'array' or jsonb_typeof(new.linhas) <> 'array'
     or jsonb_array_length(new.linhas) < jsonb_array_length(old.linhas) * 0.8 then
    raise warning 'bi_shipment_registra_mudancas: retrato com % linhas (antes %), nada registrado',
      jsonb_array_length(new.linhas), jsonb_array_length(old.linhas);
    return null;
  end if;
  insert into public.bi_shipment_mudancas (contrato, campo, de, para, retrato_de, retrato_para)
  select x.contrato, x.campo, x.de, x.para, old.consultado_em, new.consultado_em
  from public.bi_shipment_diferencas(old.linhas, new.linhas) x;
  return null;
exception when others then
  raise warning 'bi_shipment_registra_mudancas: %', sqlerrm;
  return null;
end;
$$;
drop trigger if exists bi_shipment_registra_mudancas on public.bi_qualidade_cache;
create trigger bi_shipment_registra_mudancas after update on public.bi_qualidade_cache
  for each row
  when (new.consulta = 'exportacao' and old.linhas is distinct from new.linhas)
  execute function public.bi_shipment_registra_mudancas();

alter table public.bi_shipment_mudancas enable row level security;
revoke all on public.bi_shipment_mudancas from anon, authenticated;
grant select on public.bi_shipment_mudancas to authenticated;
drop policy if exists bi_shipment_mudancas_select on public.bi_shipment_mudancas;
create policy bi_shipment_mudancas_select on public.bi_shipment_mudancas for select to authenticated
  using (public.bi_ve_painel('portal:shipment'));
revoke all on function public.bi_shipment_diferencas(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.bi_shipment_registra_mudancas() from public, anon, authenticated;
notify pgrst, 'reload schema';

-- Para conferir:
--   select date_trunc('day', detectado_em) dia, count(*), count(distinct contrato) from public.bi_shipment_mudancas group by 1 order by 1 desc;
--   select * from public.bi_shipment_mudancas order by id desc limit 50;

-- =====================================================================
-- 45. SHIPMENT: LOGÍSTICA DE CADA CONTRATO (clique no navio)
-- O balão do navio na tela Shipment mostra em que ponto está o embarque, com as
-- mesmas etapas do Export & Domestic Sales: booking → estufagem → contêiner vazio
-- → contêiner cheio no terminal → NF de exportação → DU-E → embarque (BL).
-- A logística vem do último sync do Digisul da Position (bi_position_detalhe,
-- fonte 'api', tipo 'logistica'). Devolve só a logística, só para quem tem o
-- card Shipment (null para os demais). Pode rodar de novo à vontade.
-- =====================================================================
create or replace function public.bi_shipment_logistica()
returns jsonb
language sql stable security definer set search_path = public
as $$
  with ok as (select public.bi_ve_painel('portal:shipment') as v),
  lo as (
    select r->>'contrato' as c, r
    from public.bi_position_detalhe, jsonb_array_elements(linhas) r, ok
    where ok.v and fonte = 'api' and tipo = 'logistica' and coalesce(r->>'contrato', '') <> ''
  ),
  por as (
    select c, jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'navio', nullif(r->>'navio', ''), 'booking', nullif(r->>'booking', ''), 'terminal', nullif(r->>'terminal', ''),
      'estufagem', nullif(r->>'estufagem', ''), 'prev_carga', nullif(r->>'prev_carga', ''), 'dead_cafe', nullif(r->>'dead_cafe', ''),
      'etd', nullif(r->>'etd', ''), 'eta', nullif(r->>'eta', ''), 'vazio', nullif(r->>'vazio', ''), 'cheio', nullif(r->>'cheio', ''),
      'nfs', nullif((r->>'nfs')::numeric, 0), 'due', nullif(r->>'due', ''), 'bl', nullif(r->>'bl', ''), 'data_bl', nullif(r->>'data_bl', ''),
      'containers', (r->>'containers')::numeric, 'tipo_container', nullif(r->>'tipo_container', ''), 'sacas', (r->>'sacas')::numeric))
      order by r->>'etd', r->>'booking') as log
    from lo group by c
  )
  select case when (select v from ok) then jsonb_build_object(
    'carga', (select max(created_at) from public.bi_position_cargas where fonte = 'api'),
    'contratos', coalesce((select jsonb_object_agg(c, log) from por), '{}'::jsonb)) end;
$$;
revoke all on function public.bi_shipment_logistica() from public, anon;
grant execute on function public.bi_shipment_logistica() to authenticated;

-- Para conferir (como usuário logado com o card Shipment):
--   select jsonb_object_keys(public.bi_shipment_logistica()->'contratos');

-- =====================================================================
-- 46. SHIPMENT: FORMATAÇÃO E COMENTÁRIOS (como no Excel)
-- Na tela Shipment dá para selecionar linhas ou células e pintar o fundo,
-- mudar a cor da letra, pôr negrito e deixar um comentário na célula, como a
-- Qualidade fazia na planilha. Vale para todos que veem o card.
-- Uma linha por contrato e coluna; coluna '' = a linha inteira do contrato
-- (a cor da célula vale por cima da cor da linha). Linha sem nada = apagada.
-- fundo e cor: cor em hexadecimal (#ffeb3b); comentário: texto livre.
-- Pré-requisito: seção 27. Pode rodar de novo à vontade.
-- =====================================================================
create table if not exists public.bi_shipment_formato (
  contrato       text not null,
  coluna         text not null default '',
  fundo          text check (fundo is null or fundo ~ '^#[0-9a-fA-F]{6}$'),
  cor            text check (cor is null or cor ~ '^#[0-9a-fA-F]{6}$'),
  negrito        boolean not null default false,
  comentario     text check (comentario is null or length(comentario) <= 2000),
  atualizado_em  timestamptz not null default now(),
  atualizado_por text,
  updated_by     uuid default auth.uid() references public.bi_perfis (id) on delete set null,
  primary key (contrato, coluna)
);

-- quem alterou e quando: sempre o usuário logado (mesmo gatilho da seção 27)
drop trigger if exists bi_shipment_formato_salvo on public.bi_shipment_formato;
create trigger bi_shipment_formato_salvo before insert or update on public.bi_shipment_formato
  for each row execute function public.bi_shipment_salvo();

alter table public.bi_shipment_formato enable row level security;
drop policy if exists bi_shipment_formato_select on public.bi_shipment_formato;
create policy bi_shipment_formato_select on public.bi_shipment_formato for select to authenticated
  using (public.bi_ve_painel('portal:shipment'));
drop policy if exists bi_shipment_formato_insert on public.bi_shipment_formato;
create policy bi_shipment_formato_insert on public.bi_shipment_formato for insert to authenticated
  with check (public.bi_ve_painel('portal:shipment'));
drop policy if exists bi_shipment_formato_update on public.bi_shipment_formato;
create policy bi_shipment_formato_update on public.bi_shipment_formato for update to authenticated
  using (public.bi_ve_painel('portal:shipment'))
  with check (public.bi_ve_painel('portal:shipment'));
drop policy if exists bi_shipment_formato_delete on public.bi_shipment_formato;
create policy bi_shipment_formato_delete on public.bi_shipment_formato for delete to authenticated
  using (public.bi_ve_painel('portal:shipment'));
revoke all on public.bi_shipment_formato from anon;

-- =====================================================================
-- 47. SHIPMENT: DATA DE EMBARQUE QUE MUDOU NO DIGISUL FICA PINTADA
-- Quando o Digisul muda o Embarque ou a Prev. Carga de um contrato (registrado
-- em bi_shipment_mudancas, seção 44), a célula ganha fundo laranja e um
-- comentário "Digisul mudou de X para Y", como a Qualidade fazia no Excel.
-- Fica até alguém usar "Limpar formatação"; se mudar de novo, pinta de novo e
-- o comentário ganha a linha nova em cima. Quem aparece no comentário: Digisul.
-- =====================================================================

-- quem salva pelo portal fica carimbado; o que o servidor grava (sem usuário)
-- mantém o nome que veio (ex.: 'Digisul')
create or replace function public.bi_shipment_salvo()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.updated_by := auth.uid();
  if auth.uid() is not null or new.atualizado_por is null then
    new.atualizado_por := (select nullif(nome, '') from public.bi_perfis where id = auth.uid());
  end if;
  new.atualizado_em := now();
  return new;
end;
$$;

create or replace function public.bi_shipment_marca_data()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  rot  text := case new.campo when 'embarque' then 'Embarque' else 'Prev. carga' end;
  dt   text := to_char(new.detectado_em at time zone 'America/Sao_Paulo', 'DD/MM/YYYY');
  txt  text;
begin
  txt := format('Digisul mudou %s: %s → %s (em %s)', rot,
    coalesce(case when new.de ~ '^\d{4}-\d{2}-\d{2}' then to_char(left(new.de, 10)::date, 'DD/MM/YYYY') else new.de end, '(vazio)'),
    coalesce(case when new.para ~ '^\d{4}-\d{2}-\d{2}' then to_char(left(new.para, 10)::date, 'DD/MM/YYYY') else new.para end, '(vazio)'),
    dt);
  insert into public.bi_shipment_formato as f (contrato, coluna, fundo, comentario, atualizado_por)
  values (new.contrato, new.campo, '#f4b084', txt, 'Digisul')
  on conflict (contrato, coluna) do update
    set fundo = excluded.fundo,
        comentario = left(case when coalesce(f.comentario, '') = '' then excluded.comentario
                               else excluded.comentario || chr(10) || f.comentario end, 2000),
        atualizado_por = 'Digisul';
  return null;
exception when others then
  raise warning 'bi_shipment_marca_data: %', sqlerrm;
  return null;
end;
$$;
drop trigger if exists bi_shipment_marca_data on public.bi_shipment_mudancas;
create trigger bi_shipment_marca_data after insert on public.bi_shipment_mudancas
  for each row
  when (new.campo in ('embarque', 'prev_carga') and new.de is not null)
  execute function public.bi_shipment_marca_data();
revoke all on function public.bi_shipment_marca_data() from public, anon, authenticated;

-- =====================================================================
-- 48. EXPORT & DOMESTIC SALES: COMPRAS NA MESMA TABELA
-- bi_sales_delivery (card portal:sales-delivery) devolve, do último sync do Digisul (fonte 'api'):
--   mk 'Exportação'  expsales + comercial + cert_vendas + logística, com saldo a embarcar;
--   mk 'Interno'     intsales + vendas_internas, com saldo a entregar;
--   mk 'Compra'      purchases com saldo a receber (a_entregar >= 5: abaixo disso o Digisul/Power BI
--                    já considera entregue) — SÓ para quem também tem
--                    o card do Dashboard Purchases (portal:position-purchasing): as compras são
--                    confidenciais e nem todo mundo das vendas as vê. `compras` diz se vieram.
-- Pode rodar de novo.
-- =====================================================================
create or replace function public.bi_sales_delivery()
returns jsonb
language sql stable security definer set search_path = public
as $function$
with ok as (select public.bi_ve_painel('portal:sales-delivery') v),
okc as (select (select v from ok) and public.bi_ve_painel('portal:position-purchasing') v),
e as (select r from bi_position_detalhe, jsonb_array_elements(linhas) r, ok where ok.v and fonte='api' and tipo='expsales'),
co as (select distinct on (r->>'contrato') r->>'contrato' c, r from bi_position_detalhe, jsonb_array_elements(linhas) r, ok where ok.v and fonte='api' and tipo='comercial'),
ce as (select distinct on (r->>'contrato') r->>'contrato' c, r from bi_position_detalhe, jsonb_array_elements(linhas) r, ok where ok.v and fonte='api' and tipo='cert_vendas'),
lo as (select r->>'contrato' c, r from bi_position_detalhe, jsonb_array_elements(linhas) r, ok where ok.v and fonte='api' and tipo='logistica'),
i as (select r from bi_position_detalhe, jsonb_array_elements(linhas) r, ok where ok.v and fonte='api' and tipo='intsales' and (r->>'a_entregar')::numeric >= 1 and coalesce((r->>'entregue')::numeric,0) < coalesce((r->>'sacas_ctr')::numeric,0) - 1),
vi as (select distinct on (r->>'contrato') r->>'contrato' c, r from bi_position_detalhe, jsonb_array_elements(linhas) r, ok where ok.v and fonte='api' and tipo='vendas_internas'),
pu as (select r from bi_position_detalhe, jsonb_array_elements(linhas) r, okc where okc.v and fonte='api' and tipo='purchases' and (r->>'a_entregar')::numeric >= 5),
-- compra sem previsão de entrega (as Normais recém-lançadas): vale o vencimento do contrato
cc as (select distinct on (r->>'contrato') r->>'contrato' c, r->>'vencimento' venc from bi_position_detalhe, jsonb_array_elements(linhas) r, okc where okc.v and fonte='api' and tipo='cert_compras'),
cr as (select max(created_at) quando, (max(created_at) at time zone 'America/Sao_Paulo')::date hoje from bi_position_cargas where fonte='api'),
u as (
 select jsonb_strip_nulls(jsonb_build_object('mk','Exportação','c',e.r->>'contrato','emb',e.r->>'embarque','ref',coalesce(co.r->>'referencia', ce.r->>'referencia'),
  'em',left(coalesce(co.r->>'emissao', ce.r->>'emissao'),10),
  'cli',e.r->>'importador','fin',coalesce(co.r->>'alertas', ce.r->>'alertas'),'pd',e.r->>'padrao','pn',e.r->>'peneira','q',co.r->>'qualidade','cert',e.r->>'certificacao',
  'inc',e.r->>'incoterm','sc',(e.r->>'saldo')::numeric,'tot',(e.r->>'sacas')::numeric,'pc',nullif(e.r->>'prev_carga',''),
  'st',e.r->>'status_fix','op',e.r->>'fixador','bo',e.r->>'bolsa','fm',e.r->>'fixar_mes',
  'lt',(e.r->>'lotes')::numeric,'lf',(e.r->>'lotes_fixados')::numeric,'la',(e.r->>'lotes_a_fixar')::numeric,
  'pny',nullif(greatest((co.r->>'vlr_fixado')::numeric,0),0),'dif',(e.r->>'diferencial')::numeric,'pf',case when (e.r->>'vlr_final')::numeric > 1 then (e.r->>'vlr_final')::numeric end,
  'un',lower(e.r->>'unidade'),'df',ce.r->>'data_fix','sf',e.r->>'safra',
  'sit', case when l.bl is not null then 'Já embarcado (falta baixar)' when e.r->>'embarque' < to_char((select hoje from cr),'YYYY-MM-01') then 'Atrasado' when l.c is not null then 'Programado na logística' else 'A embarcar' end,
  'nav',l.navio,'etd',l.etd,'bl',l.bl,'log',l.log)) o
 from e left join co on co.c = e.r->>'contrato' left join ce on ce.c = e.r->>'contrato'
 left join lateral (select lo.c, string_agg(distinct nullif(lo.r->>'navio',''),', ') navio, min(nullif(lo.r->>'etd','')) etd,
   string_agg(distinct coalesce(nullif(lo.r->>'bl',''), case when coalesce(lo.r->>'data_bl','')<>'' then 'BL '||(lo.r->>'data_bl') end),', ') bl,
   jsonb_agg(jsonb_strip_nulls(jsonb_build_object('navio',nullif(lo.r->>'navio',''),'booking',nullif(lo.r->>'booking',''),'terminal',nullif(lo.r->>'terminal',''),
     'estufagem',nullif(lo.r->>'estufagem',''),'prev_carga',nullif(lo.r->>'prev_carga',''),'dead_cafe',nullif(lo.r->>'dead_cafe',''),
     'etd',nullif(lo.r->>'etd',''),'eta',nullif(lo.r->>'eta',''),'vazio',nullif(lo.r->>'vazio',''),'cheio',nullif(lo.r->>'cheio',''),
     'nfs',nullif((lo.r->>'nfs')::numeric,0),'due',nullif(lo.r->>'due',''),'bl',nullif(lo.r->>'bl',''),'data_bl',nullif(lo.r->>'data_bl',''),
     'containers',(lo.r->>'containers')::numeric,'tipo_container',nullif(lo.r->>'tipo_container',''),'sacas',(lo.r->>'sacas')::numeric))
     order by lo.r->>'etd', lo.r->>'booking') log
   from lo where lo.c = e.r->>'contrato' group by lo.c) l on true
 union all
 select jsonb_strip_nulls(jsonb_build_object('mk','Interno','c',i.r->>'contrato','emb',i.r->>'prev_embarque','em',left(coalesce(i.r->>'emissao', vi.r->>'emissao'),10),'cli',i.r->>'cliente','pd',i.r->>'padrao','pn',i.r->>'peneira',
  'inc',i.r->>'modalidade','sc',(i.r->>'a_entregar')::numeric,'tot',(i.r->>'sacas_ctr')::numeric,'ent',(i.r->>'entregue')::numeric,
  'st',coalesce(i.r->>'status_fix', case when (i.r->>'preco')::numeric > 1 then 'Preço fixo' end),'op',i.r->>'fixador','bo',coalesce(i.r->>'bolsa', vi.r->>'bolsa'),'fm',i.r->>'fixar_mes',
  'lt',(i.r->>'lotes')::numeric,'lf',(i.r->>'lotes_fixados')::numeric,'la',(i.r->>'lotes_a_fixar')::numeric,
  'dif',(vi.r->>'diferencial')::numeric,'pf',case when (i.r->>'preco')::numeric > 1 then (i.r->>'preco')::numeric end,'un','R$/saca','sf',i.r->>'safra',
  'sit', case when i.r->>'prev_embarque' < (select hoje from cr)::text then 'Atrasado' else 'A entregar' end))
 from i left join vi on vi.c = i.r->>'contrato'
 union all
 select jsonb_strip_nulls(jsonb_build_object('mk','Compra','c',pu.r->>'contrato','emb',coalesce(nullif(pu.r->>'prev_entrega',''), pv.venc),'em',left(pu.r->>'emissao',10),'cli',pu.r->>'fornecedor',
  'pd',pu.r->>'padrao','pn',pu.r->>'peneira','q',pu.r->>'bebida','cert',pu.r->>'certificador','inc',pu.r->>'modalidade',
  'sc',(pu.r->>'a_entregar')::numeric,'tot',(pu.r->>'sacas')::numeric,
  'st',coalesce(pu.r->>'status_fix', case when (pu.r->>'preco')::numeric > 1 then 'Preço fixo' end),'op',pu.r->>'fixador','bo',pu.r->>'bolsa','fm',pu.r->>'mes_bolsa',
  'lt',(pu.r->>'lotes')::numeric,'lf',(pu.r->>'lotes_fixados')::numeric,'la',(pu.r->>'lotes_a_fixar')::numeric,
  'dif',(pu.r->>'diferencial')::numeric,'pf',case when (pu.r->>'preco')::numeric > 1 then (pu.r->>'preco')::numeric end,'un','R$/saca','sf',pu.r->>'safra',
  'sit', case when coalesce(nullif(pu.r->>'prev_entrega',''), pv.venc) < (select hoje from cr)::text then 'Atrasado' else 'A receber' end))
 from pu left join cc pv on pv.c = pu.r->>'contrato')
select case when (select v from ok) then jsonb_build_object(
  'carga', (select to_char(quando at time zone 'America/Sao_Paulo','DD/MM/YYYY HH24:MI') from cr),
  'hoje', (select hoje from cr),
  'compras', (select v from okc),
  'linhas', coalesce((select jsonb_agg(o) from u), '[]'::jsonb)) end;
$function$;
