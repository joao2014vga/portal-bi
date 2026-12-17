// Camada de dados. Usa o Supabase quando configurado; senão, o modo demonstração.
import { CONFIG } from "./config.js";

export const MODO_DEMO = !CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_ANON_KEY;

// Captura o tipo de link de e-mail (convite / recuperação) ANTES do supabase-js
// limpar o endereço. Ex.: #access_token=...&type=invite
const hashParams = new URLSearchParams(location.hash.replace(/^#\/?/, ""));
export const ACAO_URL = ["invite", "recovery"].includes(hashParams.get("type"))
  ? hashParams.get("type")
  : null;
export const ERRO_URL = hashParams.get("error_description");

// URL para onde os e-mails de convite/senha devem voltar
export const REDIRECT_URL = location.origin + location.pathname;

function check({ data, error }) {
  if (error) throw new Error(traduzErro(error.message));
  return data;
}

function traduzErro(msg = "") {
  if (/Invalid login credentials/i.test(msg)) return "Incorrect e-mail or password.";
  if (/Email not confirmed/i.test(msg)) return "Your invitation has not been accepted yet. Please check your e-mail.";
  if (/Password should be at least/i.test(msg)) return "The password must be at least 8 characters long.";
  if (/New password should be different/i.test(msg)) return "The new password must be different from the previous one.";
  if (/duplicate key/i.test(msg)) return "A record with this name already exists.";
  if (/rate limit/i.test(msg)) return "Too many attempts. Please wait a few minutes.";
  if (/Failed to fetch/i.test(msg)) return "Unable to connect to the server.";
  return msg;
}

// partes do resumo que as telas usam (a "pegada" dos contratos fica de fora)
const CHAVES_RESUMO = ["versao", "termm", "fisica", "variacao", "kpis", "origem", "alteracoes", "alteracoes_ultima"];
const PARTES_RESUMO = CHAVES_RESUMO.map((k) => `r_${k}:resumo->${k}`).join(", ");
function montarCarga(c) {
  if (!c) return c;
  const resumo = {};
  for (const k of CHAVES_RESUMO) { if (c[`r_${k}`] != null) resumo[k] = c[`r_${k}`]; delete c[`r_${k}`]; }
  return { ...c, resumo };
}

// coluna "fonte" ainda não existe (seção 9 do schema não rodada)
const semColunaFonte = (error) => /fonte/i.test(error?.message ?? "") && /does not exist|column/i.test(error.message);

function erroPosition(msg = "") {
  if (/bi_position_publicada|publicar_dia/i.test(msg)) return "Publishing the Position is not set up yet: run section 37 of supabase/schema.sql in the Supabase SQL Editor.";
  if (/bi_position_modelo|bi_config|salvar_modelo|definir_fonte|publicar_api/i.test(msg)) return "The Digisul update is not set up yet: run section 9 of supabase/schema.sql in the Supabase SQL Editor.";
  if (/bi_position|schema cache|does not exist|Could not find the function/i.test(msg)) return "Position is not set up yet: run section 7 of supabase/schema.sql in the Supabase SQL Editor.";
  if (/Access denied/i.test(msg)) return "Only administrators and file managers can upload the Position.";
  return traduzErro(msg);
}

function erroCertEdicao(msg = "") {
  if (/bi_cert_vinc|origem|alterado_por|schema cache|does not exist|could not find/i.test(msg)) return "Editing the certificate history is not set up yet: run section 14 of supabase/schema.sql in the Supabase SQL Editor.";
  return erroCert(msg);
}
function erroCert(msg = "") {
  if (/bi_cert_ajustes|schema cache|does not exist/i.test(msg)) return "Certificates are not set up yet: run section 11 of supabase/schema.sql in the Supabase SQL Editor.";
  if (/row-level security|permission denied/i.test(msg)) return "Only administrators and file managers can change the certificate list.";
  return traduzErro(msg);
}
function erroShipment(msg = "") {
  if (/bi_shipment|schema cache|does not exist/i.test(msg)) return "The shipment table is not set up yet: run section 27 of supabase/schema.sql in the Supabase SQL Editor.";
  if (/row-level security|permission denied/i.test(msg)) return "Your user cannot change the shipment schedule. Ask the administrator for access to it.";
  return traduzErro(msg);
}
function erroCompradores(msg = "") {
  if (/bi_compradores|schema cache|does not exist/i.test(msg)) return "Buyer Bids is not set up yet: run section 31 of supabase/schema.sql in the Supabase SQL Editor.";
  if (/row-level security|permission denied/i.test(msg)) return "Your user cannot upload the buyer bids spreadsheet. Ask the administrator to allow it.";
  return traduzErro(msg);
}
function erroCtr(msg = "") {
  if (/bi_ctr_|schema cache|does not exist/i.test(msg)) return "Future contracts are not set up yet: run section 36 of supabase/schema.sql in the Supabase SQL Editor.";
  if (/row-level security|permission denied/i.test(msg)) return "Your user cannot change the future contracts. Ask the administrator for access to the card.";
  return traduzErro(msg);
}
function erroPrecos(msg = "") {
  if (/bi_precos|schema cache|does not exist/i.test(msg)) return "The price list is not set up yet: run section 26 of supabase/schema.sql in the Supabase SQL Editor.";
  if (/row-level security|permission denied/i.test(msg)) return "Your user cannot change this price list. Ask the administrator for access to it.";
  return traduzErro(msg);
}

// =====================================================================
// IMPLEMENTAÇÃO SUPABASE
// =====================================================================
async function criarApiSupabase() {
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm");
  const sb = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit" },
  });

  async function edge(action, payload = {}) {
    const { data, error } = await sb.functions.invoke("bi-admin-users", {
      body: { action, redirectTo: REDIRECT_URL, ...payload },
    });
    if (error) {
      let msg = error.message;
      try { msg = (await error.context.json()).error ?? msg; } catch { /* mantém */ }
      throw new Error(traduzErro(msg));
    }
    if (data?.error) throw new Error(data.error);
    return data;
  }

  async function sincronizar(tabela, campoFixo, valorFixo, campoLista, novos) {
    const atuais = check(await sb.from(tabela).select(campoLista).eq(campoFixo, valorFixo)).map((r) => r[campoLista]);
    const add = novos.filter((x) => !atuais.includes(x));
    const rem = atuais.filter((x) => !novos.includes(x));
    if (rem.length) check(await sb.from(tabela).delete().eq(campoFixo, valorFixo).in(campoLista, rem));
    if (add.length) check(await sb.from(tabela).insert(add.map((x) => ({ [campoFixo]: valorFixo, [campoLista]: x }))));
  }

  return {
    // ----------------------------------------------------------- auth
    async sessao() {
      const { data } = await sb.auth.getSession();
      return data.session;
    },
    onAuth(cb) { sb.auth.onAuthStateChange((evt, s) => cb(evt, s)); },
    async entrar(email, senha) { check(await sb.auth.signInWithPassword({ email, password: senha })); },
    async sair() { await sb.auth.signOut(); },
    async recuperarSenha(email) {
      check(await sb.auth.resetPasswordForEmail(email, { redirectTo: REDIRECT_URL }));
    },
    // grava a nova senha e encerra a troca obrigatória (senha provisória)
    async definirSenha(senha) { check(await sb.auth.updateUser({ password: senha, data: { trocar_senha: false } })); },
    async meuPerfil() {
      const { data: { user } } = await sb.auth.getUser();
      if (!user) return null;
      return check(await sb.from("bi_perfis").select("*").eq("id", user.id).maybeSingle());
    },

    // ----------------------------------------------------------- categorias
    async categorias() { return check(await sb.from("bi_categorias").select("*").order("ordem").order("nome")); },
    async salvarCategoria({ id, ...c }) {
      if (id) check(await sb.from("bi_categorias").update(c).eq("id", id));
      else check(await sb.from("bi_categorias").insert(c));
    },
    async excluirCategoria(id) { check(await sb.from("bi_categorias").delete().eq("id", id)); },

    // ----------------------------------------------------------- dashboards
    async dashboards() {
      return check(await sb.from("bi_dashboards").select("*").order("ordem").order("titulo"));
    },
    async dashboard(id) {
      return check(await sb.from("bi_dashboards").select("*").eq("id", id).maybeSingle());
    },
    async salvarDashboard({ id, ...d }, usuarios) {
      let dashId = id;
      if (id) check(await sb.from("bi_dashboards").update(d).eq("id", id));
      else dashId = check(await sb.from("bi_dashboards").insert(d).select("id").single()).id;
      if (usuarios) await sincronizar("bi_acessos", "dashboard_id", dashId, "user_id", usuarios);
    },
    async excluirDashboard(id) { check(await sb.from("bi_dashboards").delete().eq("id", id)); },
    async marcarAtualizado(id) {
      check(await sb.from("bi_dashboards").update({ atualizado_em: new Date().toISOString() }).eq("id", id));
    },
    async acessosDoDashboard(id) {
      return check(await sb.from("bi_acessos").select("user_id").eq("dashboard_id", id)).map((r) => r.user_id);
    },
    async acessosDoUsuario(uid) {
      return check(await sb.from("bi_acessos").select("dashboard_id").eq("user_id", uid)).map((r) => r.dashboard_id);
    },
    async contagemAcessos() {
      const rows = check(await sb.from("bi_acessos").select("dashboard_id, user_id"));
      return rows;
    },

    // ----------------------------------------------------------- usuários
    async usuarios() {
      const perfis = check(await sb.from("bi_perfis").select("*").order("nome"));
      let status = {};
      try { status = (await edge("status")).status ?? {}; } catch { /* função não publicada */ }
      return perfis.map((p) => ({ ...p, ...(status[p.id] ?? { confirmado: null, trocar_senha: null, ultimo_acesso: null }) }));
    },
    async criarUsuario(u) { return edge("criar", u); },
    async salvarUsuario({ id, nome, is_admin, ativo, gerencia_arquivos, publica_position }, dashboards) {
      // gerencia_arquivos só vai quando a coluna existe no banco (schema.sql)
      const dados = { nome, is_admin, ativo, ...(gerencia_arquivos !== undefined ? { gerencia_arquivos } : {}), ...(publica_position !== undefined ? { publica_position } : {}) };
      check(await sb.from("bi_perfis").update(dados).eq("id", id));
      if (dashboards) await sincronizar("bi_acessos", "user_id", id, "dashboard_id", dashboards);
    },
    async redefinirSenha(id, senha) { return edge("redefinir", { user_id: id, senha }); },
    async excluirUsuario(id) { return edge("excluir", { user_id: id }); },

    // ----------------------------------------------------------- avisos
    async avisos() {
      return check(await sb.from("bi_avisos").select("*").order("inicio", { ascending: false }));
    },
    async salvarAviso({ id, ...a }) {
      if (id) check(await sb.from("bi_avisos").update(a).eq("id", id));
      else {
        const { data: { user } } = await sb.auth.getUser();
        check(await sb.from("bi_avisos").insert({ ...a, created_by: user.id }));
      }
    },
    async excluirAviso(id) { check(await sb.from("bi_avisos").delete().eq("id", id)); },

    // ----------------------------------------------------------- arquivos
    // null = recurso ainda não instalado no banco (schema.sql, seção 6)
    async arquivos() {
      const { data, error } = await sb.from("bi_arquivos").select("*").order("ordem").order("titulo");
      return error ? null : data;
    },
    async enviarArquivo(file) {
      const seguro = file.name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "_");
      const caminho = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${seguro}`;
      check(await sb.storage.from("bi-arquivos").upload(caminho, file, { upsert: false, contentType: file.type || undefined }));
      return { caminho, nome_arquivo: file.name, tamanho: file.size };
    },
    async salvarArquivo({ id, ...a }, usuarios) {
      let arqId = id;
      if (id) check(await sb.from("bi_arquivos").update(a).eq("id", id));
      else arqId = check(await sb.from("bi_arquivos").insert(a).select("id").single()).id;
      if (usuarios) await sincronizar("bi_arquivo_acessos", "arquivo_id", arqId, "user_id", usuarios);
    },
    async removerObjetoArquivo(caminho) { await sb.storage.from("bi-arquivos").remove([caminho]); },
    async excluirArquivo(a) {
      check(await sb.from("bi_arquivos").delete().eq("id", a.id));
      await sb.storage.from("bi-arquivos").remove([a.caminho]);
    },
    async acessosDoArquivo(id) {
      return check(await sb.from("bi_arquivo_acessos").select("user_id").eq("arquivo_id", id)).map((r) => r.user_id);
    },
    async contagemAcessosArquivos() { return check(await sb.from("bi_arquivo_acessos").select("arquivo_id, user_id")); },
    // link temporário (1 min) que já baixa com o nome original
    async linkDownload(a) {
      return check(await sb.storage.from("bi-arquivos").createSignedUrl(a.caminho, 60, { download: a.nome_arquivo })).signedUrl;
    },

    // ----------------------------------------------------------- position (painéis nativos)
    // fonte: "planilha" (upload) ou "api" (sincronização com o Digisul). Sem a seção 9
    // do schema ainda não existe a coluna "fonte" e tudo é planilha.
    // última publicação da fonte (null = nenhuma ainda)
    // com data_ref: a última versão daquele dia (Position de um dia anterior)
    async positionUltima(fonte = "planilha", data_ref = null) {
      // o resumo vem por partes: a "pegada" dos contratos (usada só na comparação) fica no banco
      const consulta = (comFonte) => {
        let q = sb.from("bi_position_cargas").select(`id, data_ref, nome_arquivo, enviado_por, created_at, ${PARTES_RESUMO}`);
        if (data_ref) q = q.eq("data_ref", data_ref);
        if (comFonte) q = q.eq("fonte", fonte);
        return q.order("data_ref", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
      };
      let { data, error } = await consulta(true);
      if (error && semColunaFonte(error)) {
        if (fonte === "api") return null;
        ({ data, error } = await consulta(false));
      }
      if (error) throw new Error(erroPosition(error.message));
      return montarCarga(data);
    },
    // comparação planilha × API por data: a última versão da fonte naquele dia (só TermM e KPIs)
    async positionVersaoDia(fonte, data_ref) {
      const { data, error } = await sb.from("bi_position_cargas")
        .select("id, data_ref, nome_arquivo, created_at, r_termm:resumo->termm, r_kpis:resumo->kpis")
        .eq("fonte", fonte).eq("data_ref", data_ref).order("id", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new Error(erroPosition(error.message));
      return montarCarga(data);
    },
    // dias que têm versão da fonte, do mais recente para o mais antigo
    async positionDatas(fonte) {
      const { data, error } = await sb.from("bi_position_cargas").select("data_ref").eq("fonte", fonte)
        .order("data_ref", { ascending: false }).limit(500);
      if (error) throw new Error(erroPosition(error.message));
      return [...new Set(data.map((c) => c.data_ref))];
    },
    // quando a fonte recebeu a última versão (null = nunca), para o lembrete do upload diário
    async positionUltimoEnvio(fonte = "planilha") {
      const { data, error } = await sb.from("bi_position_cargas").select("created_at").eq("fonte", fonte)
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new Error(erroPosition(error.message));
      return data?.created_at ?? null;
    },
    // Position publicada pelo admin (cópia congelada): o que os demais usuários veem no Overview
    // e na Physical Position. null = nada publicado ainda (todos veem a última versão)
    async positionPublicada(fonte) {
      const { data, error } = await sb.from("bi_position_publicada")
        .select(`carga_id, data_ref, nome_arquivo, enviado_por, created_at, publicado_em, publicado_por, ${PARTES_RESUMO}`)
        .eq("fonte", fonte).maybeSingle();
      if (error || !data) return null;
      return { ...montarCarga(data), id: data.carga_id, publicada: true };
    },
    // Dashboard Sales, aba Contracts: contratos marcados para passar para a HACOFCO
    // (Map contrato → { marcado_por, marcado_em }; null = tabela ainda não criada)
    async hacofcoMarcados() {
      const { data, error } = await sb.from("bi_comercial_hacofco").select("contrato, marcado_por, marcado_em");
      if (error) return null;
      return new Map(data.map((r) => [r.contrato, r]));
    },
    async marcarHacofco(contrato, marcado) {
      const { error } = marcado
        ? await sb.from("bi_comercial_hacofco").upsert({ contrato }, { onConflict: "contrato", ignoreDuplicates: true })
        : await sb.from("bi_comercial_hacofco").delete().eq("contrato", contrato);
      if (error) throw new Error(/row-level security|permission/i.test(error.message ?? "") ? "You cannot change this list. Ask the administrator for access to Dashboard Sales." : traduzErro(error.message));
    },
    // a publicação mais recente (de qualquer fonte), para o lembrete das 15:00
    async positionPublicacao() {
      const { data, error } = await sb.from("bi_position_publicada").select("data_ref, publicado_em, publicado_por")
        .order("publicado_em", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new Error(erroPosition(error.message));
      return data ?? null;
    },
    // publica para os usuários a Position do dia (a última versão de cada fonte até esse dia)
    async publicarDiaPosition(data_ref) {
      const { error } = await sb.rpc("bi_position_publicar_dia", { p_data_ref: data_ref });
      if (error) throw new Error(erroPosition(error.message));
    },
    // pegada da última versão de um dia anterior (null = não há);
    // sem data_ref: a versão mais recente, de qualquer dia ("desde a última atualização")
    async positionPegadaAnterior(fonte, data_ref = null) {
      const consulta = (comFonte) => {
        let q = sb.from("bi_position_cargas").select("data_ref, created_at, pegada:resumo->pegada").not("resumo->pegada", "is", null);
        if (data_ref) q = q.lt("data_ref", data_ref);
        if (comFonte) q = q.eq("fonte", fonte);
        return q.order("data_ref", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
      };
      let { data, error } = await consulta(true);
      if (error && semColunaFonte(error)) ({ data, error } = await consulta(false));
      return error || !data ? null : data;
    },
    // indicadores de cada dia (última publicação do dia), para os gráficos de evolução
    async positionHistorico(fonte = "planilha") {
      const consulta = (comFonte) => {
        let q = sb.from("bi_position_cargas").select("id, data_ref, kpis:resumo->kpis");
        if (comFonte) q = q.eq("fonte", fonte);
        return q.order("data_ref").order("id");
      };
      let { data, error } = await consulta(true);
      if (error && semColunaFonte(error)) ({ data, error } = fonte === "api" ? { data: [], error: null } : await consulta(false));
      if (error) throw new Error(erroPosition(error.message));
      const porDia = new Map(data.map((c) => [c.data_ref, c]));
      return [...porDia.values()].slice(-120);
    },
    // tipos: purchases | expsales | intsales | inventory (Open Contracts), vendas | compras (crop over crop)
    async positionDetalhe(tipos, fonte = "planilha") {
      const consulta = (comFonte) => {
        let q = sb.from("bi_position_detalhe").select("tipo, linhas").in("tipo", tipos);
        if (comFonte) q = q.eq("fonte", fonte);
        return q;
      };
      let { data, error } = await consulta(true);
      if (error && semColunaFonte(error) && fonte !== "api") ({ data, error } = await consulta(false));
      if (error) throw new Error(erroPosition(error.message));
      if (!data.length) throw new Error("No data available — you may not have access, or the Position needs to be uploaded again.");
      return Object.fromEntries(data.map((r) => [r.tipo, r.linhas]));
    },
    // contratos da versão publicada (copiados ao publicar o dia; a tabela acima só guarda os da mais recente)
    async positionDetalhePub(tipos, fonte, carga_id) {
      const { data, error } = await sb.from("bi_position_detalhe_pub").select("tipo, linhas")
        .eq("fonte", fonte).eq("carga_id", carga_id).in("tipo", tipos);
      if (error) throw new Error(erroPosition(error.message));
      if (!data.length) throw new Error("No data available — you may not have access, or the Position needs to be published again.");
      return Object.fromEntries(data.map((r) => [r.tipo, r.linhas]));
    },
    // a versão publicada ainda tem os contratos guardados? (false também se a tabela não existe)
    async positionTemDetalhePub(fonte, carga_id) {
      const { data, error } = await sb.from("bi_position_detalhe_pub").select("tipo").eq("fonte", fonte).eq("carga_id", carga_id).limit(1);
      return !error && data.length > 0;
    },
    // só a peneira de cada lote/contrato (Physical por peneira), para quem vê a Physical Position:
    // { e: {lote: peneiras}, c|v|i: {contrato: peneira} }; carga_id = versão publicada (null = a mais recente)
    async positionPeneiras(fonte, carga_id = null) {
      const { data, error } = await sb.rpc("bi_position_peneiras", { p_fonte: fonte, p_carga_id: carga_id });
      if (error) throw new Error(erroPosition(error.message));
      if (!data) throw new Error("No access to the screens of this Position.");
      return data;
    },
    // simulações salvas da Physical (retirar contratos); só o admin (RLS)
    async positionSimulacoes() {
      const { data, error } = await sb.from("bi_position_simulacoes").select("id, nome, contratos, updated_at").order("nome");
      if (error) throw new Error(erroPosition(error.message));
      return data;
    },
    async salvarPositionSimulacao({ id = null, nome, contratos }) {
      const linha = { nome, contratos, updated_at: new Date().toISOString() };
      const { data, error } = id
        ? await sb.from("bi_position_simulacoes").update(linha).eq("id", id).select("id, nome, contratos, updated_at").single()
        : await sb.from("bi_position_simulacoes").insert(linha).select("id, nome, contratos, updated_at").single();
      if (error) throw new Error(erroPosition(error.message));
      return data;
    },
    async apagarPositionSimulacao(id) {
      const { error } = await sb.from("bi_position_simulacoes").delete().eq("id", id);
      if (error) throw new Error(erroPosition(error.message));
    },
    // qual fonte os painéis mostram (configurada pelo ADM)
    async positionFonte() {
      const { data, error } = await sb.from("bi_config").select("valor").eq("chave", "position_fonte").maybeSingle();
      return !error && data?.valor === "api" ? "api" : "planilha";
    },
    async definirFontePosition(fonte) {
      const { error } = await sb.rpc("bi_position_definir_fonte", { p_fonte: fonte });
      if (error) throw new Error(erroPosition(error.message));
    },
    // quando e de qual arquivo vieram as fórmulas e os futuros usados pela API (null = ainda não há)
    async positionModeloInfo() {
      const { data, error } = await sb.from("bi_position_modelo").select("atualizado_em, nome_arquivo, enviado_por, futuros:modelo->futuros")
        .eq("id", 1).maybeSingle();
      if (error || !data) return null;
      return { ...data, futuros: data.futuros?.length ?? 0 };
    },
    async positionModelo() {
      const { data, error } = await sb.from("bi_position_modelo").select("modelo").eq("id", 1).maybeSingle();
      if (error) throw new Error(erroPosition(error.message));
      return data?.modelo ?? null;
    },
    // só a lista de futuros do modelo (para a nova operação de futuros e o upload)
    async positionFuturos() {
      const { data, error } = await sb.from("bi_position_modelo").select("futuros:modelo->futuros").eq("id", 1).maybeSingle();
      if (error) throw new Error(erroPosition(error.message));
      return data?.futuros ?? null;
    },
    // câmbio da aba Currency Data (guardado para as telas de câmbio)
    async positionCambios() {
      const { data, error } = await sb.from("bi_position_modelo").select("cambios:modelo->cambios").eq("id", 1).maybeSingle();
      if (error) throw new Error(erroPosition(error.message));
      return data?.cambios ?? null;
    },
    // histórico das operações lançadas pela tela (schema.sql, seção 20); null = seção ainda não rodada
    async positionLancamentos(limite = 100) {
      const { data, error } = await sb.from("bi_position_lancamentos")
        .select("id, tipo, acao, trade_no, dados, portal_em, arquivo, autor, created_at")
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limite);
      if (error) {
        if (/bi_position_lancamentos/i.test(error.message ?? "")) return null;
        throw new Error(erroPosition(error.message));
      }
      return data;
    },
    async salvarPositionModelo(modelo, nome_arquivo) {
      const { error } = await sb.rpc("bi_position_salvar_modelo", { p_modelo: modelo, p_nome: nome_arquivo });
      if (error) throw new Error(erroPosition(error.message));
    },
    // pede ao servidor (brascof-api) para buscar o Digisul e recalcular agora
    async sincronizarPosition() {
      const { data: { session } } = await sb.auth.getSession();
      let res;
      try {
        res = await fetch(`${CONFIG.API_BRASCOF}/api/position-sync`, { method: "POST", headers: { Authorization: `Bearer ${session?.access_token ?? ""}` } });
      } catch {
        throw new Error("Unable to reach the update service. Please try again.");
      }
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `The update failed (${res.status}).`);
      return j;
    },
    // painéis da Qualidade: lidos ao vivo do Digisul pelo brascof-api (fresco = sem o cache de 5 min)
    async qualidade(view, fresco = false) {
      const { data: { session } } = await sb.auth.getSession();
      let res;
      try {
        res = await fetch(`${CONFIG.API_BRASCOF}/api/qualidade?view=${encodeURIComponent(view)}${fresco ? "&fresh=1" : ""}`,
          { headers: { Authorization: `Bearer ${session?.access_token ?? ""}` } });
      } catch {
        throw new Error("Unable to reach the Digisul service. Please try again.");
      }
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `Digisul data could not be loaded (${res.status}).`);
      return j;
    },
    // Dashboard Purchases: corretor e % de cada contrato de compra, ao vivo do Digisul pelo brascof-api
    async comprasCorretores() {
      const { data: { session } } = await sb.auth.getSession();
      let res;
      try {
        res = await fetch(`${CONFIG.API_BRASCOF}/api/compras-corretores`, { headers: { Authorization: `Bearer ${session?.access_token ?? ""}` } });
      } catch {
        throw new Error("Unable to reach the Digisul service. Please try again.");
      }
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `Brokers could not be loaded (${res.status}).`);
      return j;
    },
    // grava resumo + contratos e marca os painéis como atualizados, tudo numa transação
    async publicarPosition({ data_ref, nome_arquivo, resumo, detalhes, alerta = null }) {
      const { error } = await sb.rpc("bi_position_publicar", { p_data_ref: data_ref, p_nome: nome_arquivo, p_resumo: resumo, p_detalhes: detalhes, p_alerta: alerta });
      if (error) throw new Error(erroPosition(error.message));
    },

    // ----------------------------------------------------------- certificados
    // todas as compras e exportações gravadas pela sincronização (null = ainda não há)
    async certBase() {
      const { data, error } = await sb.from("bi_position_detalhe").select("tipo, linhas, updated_at")
        .eq("fonte", "api").in("tipo", ["cert_compras", "cert_vendas"]);
      if (error) throw new Error(erroCert(error.message));
      if (data.length < 2) return null;
      const d = Object.fromEntries(data.map((r) => [r.tipo, r]));
      return { compras: d.cert_compras.linhas, vendas: d.cert_vendas.linhas, atualizado_em: d.cert_compras.updated_at };
    },
    async certAjustes(certificado) {
      const { data, error } = await sb.from("bi_cert_ajustes").select("*").eq("certificado", certificado).order("created_at");
      if (error) throw new Error(erroCert(error.message));
      return data;
    },
    // um ajuste ou uma lista (inclusão em lote)
    async salvarCertAjuste(ajustes) {
      const linhas = [].concat(ajustes).map(({ certificado, tipo, contrato, acao = "incluir", sacas = null, obs = null }) =>
        ({ certificado, tipo, contrato, acao, sacas, obs }));
      const { error } = await sb.from("bi_cert_ajustes").upsert(linhas, { onConflict: "certificado,tipo,contrato" });
      if (error) throw new Error(erroCert(error.message));
    },
    async removerCertAjuste(id) {
      const { error } = await sb.from("bi_cert_ajustes").delete().eq("id", id);
      if (error) throw new Error(erroCert(error.message));
    },
    // histórico importado da planilha (null = seção 13 do schema ainda não rodada)
    async certHistorico(certificado) {
      const { data, error } = await sb.from("bi_cert_historico").select("*").eq("certificado", certificado).order("ordem");
      if (error) {
        if (/bi_cert_historico|schema cache|does not exist/i.test(error.message)) return null;
        throw new Error(erroCert(error.message));
      }
      return data;
    },
    // vínculos embarque → compra BRC feitos pela tela (null = seção 14 ainda não rodada)
    async certVinculos(certificado) {
      const { data, error } = await sb.from("bi_cert_vinculos").select("*").eq("certificado", certificado).order("created_at");
      if (error) {
        if (/bi_cert_vinculos|schema cache|does not exist/i.test(error.message)) return null;
        throw new Error(erroCert(error.message));
      }
      return data;
    },
    // troca todos os vínculos de um embarque: [{ historico_id, compra, sacas }]
    async salvarCertVinculos(certificado, venda, linhas) {
      const { error } = await sb.rpc("bi_cert_vincular", { p_certificado: certificado, p_venda: venda, p_linhas: linhas });
      if (error) throw new Error(erroCertEdicao(error.message));
    },
    // compra do histórico: inclui (sem id) ou altera
    async salvarCertCompra({ id, certificado, ordem, compra, id_cert, fornecedor, fazenda, sacas, usado, vencimento, obs }) {
      const linha = { certificado, compra, id_cert, fornecedor, fazenda, sacas, usado, vencimento, obs };
      const { error } = id
        ? await sb.from("bi_cert_historico").update(linha).eq("id", id)
        : await sb.from("bi_cert_historico").insert({ ...linha, ordem, origem: "manual" });
      if (error) throw new Error(erroCertEdicao(error.message));
    },
    // tira um vínculo da planilha de uma compra do histórico (devolve as sacas para a sobra)
    async desvincularCertHistorico(id, { vinculos, usado, obs }) {
      const { error } = await sb.from("bi_cert_historico").update({ vinculos, usado, obs }).eq("id", id);
      if (error) throw new Error(erroCertEdicao(error.message));
    },
    async removerCertCompra(id) {
      const { error } = await sb.from("bi_cert_historico").delete().eq("id", id);
      if (error) throw new Error(erroCertEdicao(error.message));
    },
    async importarCertHistorico(certificado, linhas) {
      const { data, error } = await sb.rpc("bi_cert_historico_importar", { p_certificado: certificado, p_linhas: linhas });
      if (error) {
        if (/bi_cert_historico|schema cache|does not exist/i.test(error.message)) throw new Error("The certificate history is not set up yet: run section 13 of supabase/schema.sql in the Supabase SQL Editor.");
        throw new Error(erroCert(error.message));
      }
      return data;
    },

    // ----------------------------------------------------------- price list (portal:precos-<chave>)
    // null = lista ainda não salva (a tela começa do modelo)
    async precos(chave) {
      const { data, error } = await sb.from("bi_precos").select("dados, atualizado_em, atualizado_por").eq("chave", chave).maybeSingle();
      if (error) throw new Error(erroPrecos(error.message));
      return data;
    },
    // quem salvou e quando vêm do banco (gatilho), não do navegador.
    // base = atualizado_em da versão que a tela abriu (null: a lista ainda não existia).
    // Com base, só grava se ninguém salvou depois; se alguém salvou, devolve null.
    async salvarPrecos(chave, dados, base) {
      const campos = "dados, atualizado_em, atualizado_por";
      if (base === undefined) {
        const { data, error } = await sb.from("bi_precos").upsert({ chave, dados }, { onConflict: "chave" })
          .select(campos).single();
        if (error) throw new Error(erroPrecos(error.message));
        return data;
      }
      const q = base
        ? sb.from("bi_precos").update({ dados }).eq("chave", chave).eq("atualizado_em", base)
        : sb.from("bi_precos").insert({ chave, dados });
      const { data, error } = await q.select(campos);
      if (error?.code === "23505") return null; // outra pessoa criou a lista enquanto esta estava aberta
      if (error) throw new Error(erroPrecos(error.message));
      return data?.[0] ?? null; // nenhuma linha: a lista foi salva de novo depois que a tela abriu
    },

    // ----------------------------------------------------------- buyer bids (portal:compradores)
    // a última planilha enviada (null = nenhuma ainda); cada envio é uma carga nova
    async compradores() {
      const { data, error } = await sb.from("bi_compradores_cargas").select("dados, nome_arquivo, enviado_em, enviado_por")
        .order("id", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new Error(erroCompradores(error.message));
      return data;
    },
    // o admin e quem ele liberou em bi_compradores_envio (seção 32)
    async podeEnviarCompradores() {
      const { data, error } = await sb.rpc("bi_envia_compradores");
      if (error) return false;
      return data === true;
    },
    // quem enviou e quando vêm do banco (gatilho), não do navegador
    async enviarCompradores(dados, nome_arquivo) {
      const { error } = await sb.from("bi_compradores_cargas").insert({ dados, nome_arquivo });
      if (error) throw new Error(erroCompradores(error.message));
    },

    // ----------------------------------------------------------- shipment (portal:shipment)
    // guia / obs / local digitados pelo time, um registro por contrato
    async shipmentEdicoes() {
      const { data, error } = await sb.from("bi_shipment").select("contrato, guia, obs, local, atualizado_em, atualizado_por");
      if (error) throw new Error(erroShipment(error.message));
      return data;
    },
    // o que mudou no Digisul desde `desde` (ISO), gravado pelo gatilho da seção 44 a cada retrato novo.
    // { lista: [{ contrato, campo, de, para, detectado_em }], inicio: 1º registro do histórico }
    // null = histórico ainda não instalado no banco
    async shipmentMudancas(desde) {
      const lista = [];
      for (let de = 0; ; de += 1000) { // o PostgREST devolve no máximo 1000 por vez
        const { data, error } = await sb.from("bi_shipment_mudancas").select("contrato, campo, de, para, detectado_em")
          .gte("detectado_em", desde).order("id").range(de, de + 999);
        if (error) {
          if (/bi_shipment_mudancas|schema cache|does not exist/i.test(error.message)) return null;
          throw new Error(erroShipment(error.message));
        }
        lista.push(...data);
        if (data.length < 1000) break;
      }
      const { data: pri } = await sb.from("bi_shipment_mudancas").select("detectado_em").order("id").limit(1);
      return { lista, inicio: pri?.[0]?.detectado_em ?? null };
    },
    // logística de cada contrato (balão do navio): { carga, contratos: { "BRAS-…": [{ booking, navio, … }] } }
    // vem do último sync da Position (seção 45); null = sem acesso ou função não instalada
    async shipmentLogistica() {
      const { data, error } = await sb.rpc("bi_shipment_logistica");
      if (error) return null;
      return data;
    },
    // quem salvou e quando vêm do banco (gatilho); aceita um registro ou uma lista (importação).
    // Só grava os campos presentes em cada registro: campo ausente fica como está no banco
    // (nunca vira null). No upsert em lote o PostgREST usa a união das chaves e põe null
    // onde faltar, por isso os registros vão agrupados pelo mesmo conjunto de campos.
    async salvarShipment(linhas) {
      const grupos = new Map();
      for (const l of [].concat(linhas)) {
        const o = { contrato: l.contrato };
        for (const f of ["guia", "obs", "local"]) if (f in l) o[f] = l[f] ?? null;
        if (Object.keys(o).length < 2) continue; // nada a gravar
        const k = Object.keys(o).join(",");
        if (!grupos.has(k)) grupos.set(k, []);
        grupos.get(k).push(o);
      }
      const salvos = [];
      for (const lista of grupos.values()) {
        const { data, error } = await sb.from("bi_shipment").upsert(lista, { onConflict: "contrato" })
          .select("contrato, guia, obs, local, atualizado_em, atualizado_por");
        if (error) throw new Error(erroShipment(error.message));
        salvos.push(...(data ?? []));
      }
      return salvos;
    },
    // formatação estilo Excel (seção 46): cor de fundo, cor da letra, negrito e comentário por
    // contrato e coluna (coluna "" = linha inteira). null = tabela ainda não instalada
    async shipmentFormatos() {
      const lista = [];
      for (let de = 0; ; de += 1000) {
        const { data, error } = await sb.from("bi_shipment_formato")
          .select("contrato, coluna, fundo, cor, negrito, comentario, atualizado_em, atualizado_por").order("contrato").range(de, de + 999);
        if (error) {
          if (/bi_shipment_formato|schema cache|does not exist/i.test(error.message)) return null;
          throw new Error(erroShipment(error.message));
        }
        lista.push(...data);
        if (data.length < 1000) break;
      }
      return lista;
    },
    // grava os formatos (registro completo: { contrato, coluna, fundo, cor, negrito, comentario });
    // registro sem nada (sem cor, sem negrito, sem comentário) é apagado
    async salvarFormatos(lista) {
      const vazio = (f) => !f.fundo && !f.cor && !f.negrito && !f.comentario;
      const gravar = lista.filter((f) => !vazio(f)).map((f) => ({
        contrato: f.contrato, coluna: f.coluna ?? "", fundo: f.fundo || null, cor: f.cor || null, negrito: !!f.negrito, comentario: f.comentario || null,
      }));
      const apagar = new Map();
      for (const f of lista.filter(vazio)) { if (!apagar.has(f.contrato)) apagar.set(f.contrato, []); apagar.get(f.contrato).push(f.coluna ?? ""); }
      const salvos = [];
      if (gravar.length) {
        const { data, error } = await sb.from("bi_shipment_formato").upsert(gravar, { onConflict: "contrato,coluna" })
          .select("contrato, coluna, fundo, cor, negrito, comentario, atualizado_em, atualizado_por");
        if (error) throw new Error(erroShipment(error.message));
        salvos.push(...(data ?? []));
      }
      await Promise.all([...apagar].map(async ([contrato, cols]) => {
        const { error } = await sb.from("bi_shipment_formato").delete().eq("contrato", contrato).in("coluna", cols);
        if (error) throw new Error(erroShipment(error.message));
      }));
      return salvos;
    },

    // ----------------------------------------------------------- notificações
    // null = recurso ainda não instalado no banco (schema.sql, seção 5)
    async notificacoes() {
      const { data, error } = await sb.from("bi_notificacoes").select("*")
        .order("created_at", { ascending: false }).limit(30);
      return error ? null : data;
    },
    async marcarNotificacoesVistas() {
      const { data: { user } } = await sb.auth.getUser();
      const agora = new Date().toISOString();
      check(await sb.from("bi_perfis").update({ notif_vistas_em: agora }).eq("id", user.id));
      return agora;
    },
    ouvirNotificacoes(cb) {
      sb.removeAllChannels();
      sb.channel("bi-notificacoes")
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "bi_notificacoes" }, (p) => cb(p.new))
        .subscribe();
    },
    pararNotificacoes() { sb.removeAllChannels(); },

    // ----------------------------------------------------------- Export & Domestic Sales (portal:sales-delivery)
    // vendas de exportação e internas a entregar (e as compras a receber, para quem tem o Dashboard
    // Purchases), do último sync do Digisul; null = sem acesso ao card
    async vendasAEntregar() {
      const { data, error } = await sb.rpc("bi_sales_delivery");
      if (error) throw new Error(error.message);
      if (!data) throw new Error("You do not have access to this dashboard.");
      return data;
    },

    // ----------------------------------------------------------- contratos futuros (seção 36)
    // Dashboard Brokers: tudo de cada corretor (compra e venda), ao vivo do Digisul pelo brascof-api
    async corretoresDigisul(fresco = false) {
      const { data: { session } } = await sb.auth.getSession();
      let res;
      try {
        res = await fetch(`${CONFIG.API_BRASCOF}/api/corretores${fresco ? "?fresh=1" : ""}`,
          { headers: { Authorization: `Bearer ${session?.access_token ?? ""}` } });
      } catch {
        throw new Error("Unable to reach the Digisul service. Please try again.");
      }
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `Brokers could not be loaded (${res.status}).`);
      return j;
    },
    // espelhos do Espelho de Corretagem (status e valor por mês, corretor e café): o RLS só
    // devolve linhas para quem tem acesso ao card do Espelho
    async corretagemEspelhos() {
      const { data, error } = await sb.from("bi_corretagem_conf")
        .select("mes, corretor_cod, corretor_nome, especie, status, espelho_numero, espelho_valor, updated_at");
      if (error) throw new Error(error.message);
      return data;
    },
    // contratos "Futuro" ao vivo do Digisul pelo brascof-api (fresco = sem o cache de 2 min)
    async contratosFuturosDigisul(fresco = false) {
      const { data: { session } } = await sb.auth.getSession();
      let res;
      try {
        res = await fetch(`${CONFIG.API_BRASCOF}/api/contratos-futuros${fresco ? "?fresh=1" : ""}`,
          { headers: { Authorization: `Bearer ${session?.access_token ?? ""}` } });
      } catch {
        throw new Error("Unable to reach the Digisul service. Please try again.");
      }
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `Digisul contracts could not be loaded (${res.status}).`);
      return j;
    },
    // Check-up MTM: apontamentos marcados como "OK, ciente" (Map chave → { marcado_por, marcado_em };
    // null = tabela bi_checkup_ok ainda não criada). A chave leva o texto do apontamento: mudou o valor, volta a aparecer.
    async checkupOks() {
      const { data, error } = await sb.from("bi_checkup_ok").select("chave, marcado_por, marcado_em");
      if (error) return null;
      return new Map(data.map((r) => [r.chave, r]));
    },
    async marcarCheckupOk({ chave, tipo, contrato, categoria, mensagem }, ok) {
      const { error } = ok
        ? await sb.from("bi_checkup_ok").upsert({ chave, tipo, contrato, categoria, mensagem }, { onConflict: "chave", ignoreDuplicates: true })
        : await sb.from("bi_checkup_ok").delete().eq("chave", chave);
      if (error) throw new Error(/row-level security|permission/i.test(error.message ?? "") ? "Você não tem permissão para alterar o check-up MTM. Peça acesso ao administrador." : traduzErro(error.message));
    },
    // Check-up MTM: contratos em aberto de compra, venda interna e exportação, ao vivo do Digisul
    async checkupMtm(fresco = false) {
      const { data: { session } } = await sb.auth.getSession();
      let res;
      try {
        res = await fetch(`${CONFIG.API_BRASCOF}/api/checkup-mtm${fresco ? "?fresh=1" : ""}`,
          { headers: { Authorization: `Bearer ${session?.access_token ?? ""}` } });
      } catch {
        throw new Error("Não foi possível falar com o serviço do Digisul. Tente de novo.");
      }
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `Não foi possível carregar os contratos do Digisul (${res.status}).`);
      return j;
    },
    async ctrControle() {
      const { data, error } = await sb.from("bi_ctr_futuros").select("*");
      if (error) throw new Error(erroCtr(error.message));
      return data;
    },
    async ctrVendedores() {
      const { data, error } = await sb.from("bi_ctr_vendedores").select("*");
      if (error) throw new Error(erroCtr(error.message));
      return data;
    },
    // um registro ou uma lista (importação da planilha)
    async ctrSalvar(linhas) {
      const { data, error } = await sb.from("bi_ctr_futuros").upsert([].concat(linhas), { onConflict: "contrato" }).select();
      if (error) throw new Error(erroCtr(error.message));
      return data;
    },
    async ctrSalvarVendedor(linhas) {
      const { error } = await sb.from("bi_ctr_vendedores").upsert([].concat(linhas), { onConflict: "nome" });
      if (error) throw new Error(erroCtr(error.message));
    },
    // modelo do contrato (.docx em base64); null = ainda não enviado
    async ctrModelo(id = "futuro") {
      const { data, error } = await sb.from("bi_ctr_modelos").select("id, nome_arquivo, conteudo, atualizado_em, atualizado_por").eq("id", id).maybeSingle();
      if (error) throw new Error(erroCtr(error.message));
      return data;
    },
    async ctrSalvarModelo({ id = "futuro", nome_arquivo, conteudo }) {
      const { error } = await sb.from("bi_ctr_modelos").upsert({ id, nome_arquivo, conteudo }, { onConflict: "id" });
      if (error) throw new Error(erroCtr(error.message));
    },
    async enviarImagem(file) {
      const ext = (file.name.split(".").pop() || "png").toLowerCase();
      const caminho = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      check(await sb.storage.from("bi-avisos").upload(caminho, file, { upsert: false, contentType: file.type }));
      return sb.storage.from("bi-avisos").getPublicUrl(caminho).data.publicUrl;
    },
  };
}

// =====================================================================
// IMPLEMENTAÇÃO DEMONSTRAÇÃO (dados fictícios no navegador)
// =====================================================================
async function criarApiDemo() {
  const { criarDemo } = await import("./demo.js");
  return criarDemo();
}

export const api = MODO_DEMO ? await criarApiDemo() : await criarApiSupabase();
