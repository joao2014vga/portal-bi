// Position: painéis nativos do portal a partir da planilha diária
// "Brascof Position Overview" (.xlsm). O upload lê a planilha no próprio
// navegador (sem macros), extrai os resumos e os contratos em aberto e grava
// tudo no Supabase de uma vez (função bi_position_publicar).
// Os mesmos painéis podem vir do Digisul (fonte "api"): o servidor brascof-api
// recalcula com position-calc.js e grava pela função bi_position_publicar_api.
//
// Painéis (link cadastrado em bi_dashboards):
//   portal:position-overview   posição por mês de vencimento + variação do dia
//   portal:position-physical   posição física por mês e por qualidade
//   portal:position-contracts  contratos em aberto, contrato a contrato
//   portal:position-commercial Dashboard Sales (vendas de exportação; era um Power BI): abas Sales Overview e By client
//   portal:position-purchasing Dashboard Purchases (compras por mês, fornecedor, corretor e qualidade)
import { esc, $, $$, icon, toast, modal, tempoRelativo, dataBR, dataHoraBR } from "./ui.js";
import {
  ABAS, COLS_TERMM, norm, num, arred, montarPosition, extrairModelo, extrairFuturos, aplicarPtax,
  prazoFixacao, alertasFixacao, textoAlertaFixacao, saldoAcimaDoContrato, textoSaldoAcimaDoContrato, textoFixacaoPerdida, semContrapartida, textoSemContrapartida, textoForaDaMatriz, CAMPO_MES, ALERTA_DIAS, AVISO_DIAS, pegadaPosition, alteracoesPosition,
  calcularPosition, basesDaGrade, ABA_CAMBIO, encadearComposicao,
} from "./position-calc.js";
import { t as tr, LOCALE, IDIOMA } from "./i18n.js";

const XLSX_URL = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
const CHART_URL = "https://cdn.jsdelivr.net/npm/chart.js@4.4.1/+esm";

export const ehPainelPosition = (link) => /^portal:position-/.test(link ?? "");

// =====================================================================
// LEITURA DA PLANILHA (o cálculo e as regras ficam em position-calc.js)
// =====================================================================
let xlsxPromise;
export function carregarXlsx() {
  xlsxPromise ??= new Promise((ok, falha) => {
    if (window.XLSX) return ok(window.XLSX);
    const s = document.createElement("script");
    s.src = XLSX_URL;
    s.onload = () => ok(window.XLSX);
    s.onerror = () => { xlsxPromise = null; falha(new Error("Unable to load the spreadsheet reader. Check your connection.")); };
    document.head.appendChild(s);
  });
  return xlsxPromise;
}

// Aba como matriz [linha][coluna] a partir de A1 (células com erro viram null)
function grade(XLSX, ws) {
  if (!ws?.["!ref"]) return [];
  const r = XLSX.utils.decode_range(ws["!ref"]);
  const linhas = [];
  for (let R = 0; R <= r.e.r; R++) {
    const l = new Array(r.e.c + 1).fill(null);
    for (let C = r.s.c; C <= r.e.c; C++) {
      const c = ws[XLSX.utils.encode_cell({ r: R, c: C })];
      if (c && c.t !== "e") l[C] = c.v;
    }
    linhas.push(l);
  }
  return linhas;
}

// Lê a planilha no navegador (sem macros): resumo e contratos com os valores
// calculados pelo Excel e, junto, o modelo das fórmulas + futuros que a
// sincronização pela API usa. Uma planilha só com a aba OpenFutures atualiza só os futuros.
export async function lerPlanilhaPosition(file) {
  const XLSX = await carregarXlsx();
  const wb = XLSX.read(await file.arrayBuffer(), {
    type: "array", sheets: [...Object.values(ABAS), "OpenFutures", "List", ABA_CAMBIO], cellFormula: true, cellHTML: false, cellText: false, cellStyles: false,
  });
  if (!wb.Sheets[ABAS.termm] && wb.Sheets.OpenFutures) return { futuros: extrairFuturos(XLSX, wb) };
  const faltam = Object.values(ABAS).filter((n) => !wb.Sheets[n]);
  if (faltam.length) throw new Error(`Sheet(s) not found: ${faltam.join(", ")}. Is this the Position Overview spreadsheet?`);
  // cada aba vira matriz uma vez só (vendas e expsales, por exemplo, usam a mesma)
  const grades = new Map();
  const gAba = (nome) => (grades.has(nome) ? grades.get(nome) : grades.set(nome, grade(XLSX, wb.Sheets[nome])).get(nome));
  const { data_ref, resumo, detalhes } = montarPosition(gAba);
  const avisos = [];
  let modelo = null;
  try { modelo = extrairModelo(XLSX, wb); }
  catch (e) { avisos.push(`The Digisul update could not read this spreadsheet's formulas: ${e.message}`); }
  // composição da matriz da Posição Física: recalcula a própria planilha com as fórmulas dela
  // (mesmo resultado do Excel) para saber que linhas formam cada célula
  if (modelo) {
    try {
      const recalc = calcularPosition(modelo, basesDaGrade(gAba), { hoje: data_ref }).detalhes;
      detalhes.fisica_itens = recalc.fisica_itens;
      // composição do Position Overview (encadeada com a versão anterior na publicação)
      if (recalc.termm_itens) detalhes.termm_itens = recalc.termm_itens;
    } catch { /* segue sem a composição */ }
  }
  // receita em R$: PTAX de compra D-1 de cada embarque (se o Banco Central não responder, segue sem)
  try {
    const semPtax = await aplicarPtax(detalhes.vendas);
    if (semPtax) avisos.push(`${semPtax} shipments without PTAX.`);
  } catch {
    avisos.push("PTAX could not be loaded from the Central Bank — revenue in R$ will be missing for this upload.");
  }
  return { data_ref, resumo, detalhes, modelo, avisos };
}

const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

// =====================================================================
// FORMATAÇÃO E GRÁFICOS
// =====================================================================
// Padrão do portal: negativo entre parênteses, "(1.234)" — e em vermelho (marcarNegativos).
// `suf` entra dentro do parêntese: "(12%)", "(3,5k)".
export const fmtN = (v, dec = 0, suf = "") => {
  if (v == null) return "—";
  const txt = Math.abs(Number(v)).toLocaleString(LOCALE, { minimumFractionDigits: dec, maximumFractionDigits: dec });
  // -0,4 arredondado para 0 não é negativo
  return Number(v) < 0 && /[1-9]/.test(txt) ? `(${txt}${suf})` : `${txt}${suf}`;
};
const fmtSinal = (v) => (v > 0 ? "+" : "") + fmtN(v);

// Pinta de vermelho os números negativos "(…)" de células, indicadores e variações.
// Roda sozinho a cada redesenho do painel (MutationObserver em renderPosition).
const RE_NEG = /^[▲▼]?\s*\([^()]*\d[^()]*\)$/;
function marcarNegativos(raiz) {
  for (const el of raiz.querySelectorAll("td, th, .pos-kpi-v, .pos-kpi-s span, .pos-kpi-d b, .yoy, .cel-barra b, .pos-alt-ef")) {
    if (el.children.length && !el.matches(".yoy")) continue;
    el.classList.toggle("neg", RE_NEG.test(el.textContent.trim()));
  }
}
export function vigiarNegativos(alvo) {
  if (alvo._vigiaNeg) return;
  let quadro = 0;
  alvo._vigiaNeg = new MutationObserver(() => { cancelAnimationFrame(quadro); quadro = requestAnimationFrame(() => marcarNegativos(alvo)); });
  alvo._vigiaNeg.observe(alvo, { childList: true, subtree: true, characterData: true });
}
// mês curto: "Dec-26" em inglês, "Dez/26" em português
const MESES_CURTOS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const fmtMes = (iso) => (iso ? `${tr(MESES_CURTOS[Number(iso.slice(5, 7)) - 1])}${IDIOMA === "pt" ? "/" : "-"}${iso.slice(2, 4)}` : "—");
export const fmtData = (iso) => (iso ? dataBR(iso + "T12:00:00") : "—");
const fmtK = (v) => (Math.abs(v) >= 1000 ? fmtN(v / 1000, Math.abs(v) >= 10000 ? 0 : 1, "k") : fmtN(v));

const NOME_GRUPO = { arabica: "Arabica", robusta: "Robusta", exportable: "Exportable", lowgrade: "Low Grade" };

let chartPromise;
// se o CDN falhar, esquece a promessa rejeitada para tentar de novo na próxima vez
const carregarChart = () => (chartPromise ??= import(CHART_URL).then((m) => { m.Chart.register(...m.registerables); return m.Chart; })
  .catch((e) => { chartPromise = null; throw e; }));
let graficos = [];
function limparGraficos() { graficos.forEach((c) => c.destroy()); graficos = []; }
// desenha sem derrubar o painel: se o Chart.js não carregar, KPIs e tabelas ficam e o gráfico vira um aviso
async function semQuebrar(fn, canvas, ...args) {
  try {
    await fn(canvas, ...args);
  } catch (e) {
    console.error(e);
    const caixa = canvas?.closest(".pos-grafico") ?? canvas;
    if (!caixa) return;
    const aviso = document.createElement("p");
    aviso.className = "vazio-td";
    aviso.textContent = "Chart unavailable. Check your connection.";
    caixa.replaceWith(aviso);
  }
}

// cores e tinta vêm das variáveis do tema (claro/escuro) no momento do desenho
// el: lê as variáveis de um painel (ex.: o Dashboard Sales tem séries no verde da marca)
function tema(el = document.documentElement) {
  const s = getComputedStyle(el);
  const v = (n) => s.getPropertyValue(n).trim();
  return {
    s1: v("--serie-1"), s2: v("--serie-2"), s3: v("--serie-3"), tinta: v("--texto"), tinta2: v("--texto-2"),
    muda: v("--texto-3"), grade: v("--borda"), sup: v("--sup"),
  };
}

async function graficoLinha(canvas, { rotulos, dados, rotulo }) {
  const Chart = await carregarChart();
  const t = tema();
  const c = new Chart(canvas, {
    type: "line",
    data: { labels: rotulos, datasets: [{ label: tr(rotulo), data: dados, borderColor: t.s1, backgroundColor: t.s1, borderWidth: 2,
      pointRadius: 3, pointHoverRadius: 5, pointBorderColor: t.sup, pointBorderWidth: 2, tension: 0 }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
      interaction: { mode: "index", intersect: false },
      scales: {
        x: { grid: { display: false }, border: { color: t.grade }, ticks: { color: t.muda, font: { size: 11 } } },
        y: { grid: { color: t.grade }, border: { display: false }, ticks: { color: t.muda, font: { size: 11 }, callback: (v) => fmtK(v) } },
      },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => ` ${tr(rotulo)}: ${fmtN(ctx.raw)} ${tr("bags")}` } } },
    },
  });
  graficos.push(c);
}

// Botões de escolha (segmented control); `ao` recebe a chave escolhida
export function segmentos(id, opcoes, atual) {
  return `<div class="seg" role="tablist" id="${id}">${opcoes.map(([k, t]) =>
    `<button type="button" role="tab" data-k="${k}" class="${k === atual ? "on" : ""}" aria-selected="${k === atual}">${esc(t)}</button>`).join("")}</div>`;
}
export function ligarSegmentos(raiz, id, ao) {
  $$(`#${id} button`, raiz).forEach((b) => b.addEventListener("click", () => ao(b.dataset.k)));
}

const celNum = (v, { forte = false } = {}) =>
  `<td class="num ${v < 0 ? "neg" : ""} ${forte ? "forte" : ""}">${v == null ? "—" : v === 0 ? `<span class="zero">–</span>` : fmtN(v)}</td>`;

// =====================================================================
// PAINÉIS
// =====================================================================
// Ponto de entrada: monta o painel `link` dentro de `alvo`.
// ctx = { api, gerente (pode publicar), admin, recarregar }
// Fonte dos números: a oficial (bi_config) para todos; quem publica pode alternar
// entre planilha e API nesta sessão do navegador, para conferir as duas.
const CHAVE_FONTE = "bi-position-fonte";
const fonteVista = () => { try { return sessionStorage.getItem(CHAVE_FONTE); } catch { return null; } };
const guardarFonteVista = (f) => { try { sessionStorage.setItem(CHAVE_FONTE, f); } catch { /* sem armazenamento: fica a oficial */ } };
const NOME_FONTE = { planilha: "Spreadsheet", api: "Digisul API" };
// Painéis em que a oficial é sempre o Digisul, qualquer que seja a de bi_config
const PAINEIS_SO_API = new Set(["portal:position-commercial", "portal:position-physical", "portal:position-purchasing"]);
// Painéis em que só o administrador vê o Digisul: os demais (inclusive quem publica) ficam na planilha
const PAINEIS_SO_PLANILHA = new Set(["portal:position-overview"]);
// Painéis só do Digisul, sem nada da planilha no topo: nem a troca de fonte (nem para o admin),
// nem "New futures trade", nem "Upload Position". Fica só o "Update now".
const PAINEIS_SO_DIGISUL = new Set(["portal:position-purchasing", "portal:position-commercial"]);
// Painéis que mudam com a data escolhida no topo: só usam o resumo, que cada versão guarda.
// Os demais (contratos, vendas, compras…) vêm do detalhe, que existe só para a última versão.
const PAINEIS_COM_DATA = new Set(["portal:position-overview", "portal:position-physical"]);
const CHAVE_DATA = "bi-position-data";
const dataVista = () => { try { return sessionStorage.getItem(CHAVE_DATA); } catch { return null; } };
const guardarDataVista = (d) => { try { if (d) sessionStorage.setItem(CHAVE_DATA, d); else sessionStorage.removeItem(CHAVE_DATA); } catch { /* fica a última */ } };

export async function renderPosition(link, alvo, ctx) {
  // ve: enxerga a Position como o admin (ao vivo, datas, planilha × Digisul) e publica o dia (admin ou "Position publisher")
  ctx = { ...ctx, ve: !!(ctx.admin || ctx.revisor) };
  limparGraficos();
  vigiarNegativos(alvo);
  alvo.innerHTML = `<div class="pos-carregando"><span class="spinner"></span> Loading Position…</div>`;
  let carga, oficial, fonte, datas = [], publicada = null, ultima = null;
  const soPlanilha = PAINEIS_SO_PLANILHA.has(link) && !ctx.ve;
  const soDigisul = PAINEIS_SO_DIGISUL.has(link);
  try {
    oficial = soPlanilha ? "planilha" : PAINEIS_SO_API.has(link) ? "api" : await ctx.api.positionFonte();
    fonte = soPlanilha ? "planilha" : soDigisul ? "api" : (ctx.ve && fonteVista()) || oficial;
    carga = ultima = await ctx.api.positionUltima(fonte);
    // data escolhida no topo: a última versão da fonte naquele dia (sem dia escolhido, a mais recente)
    if (carga && PAINEIS_COM_DATA.has(link)) {
      [datas, publicada] = await Promise.all([
        ctx.api.positionDatas?.(fonte).catch(() => null),
        ctx.api.positionPublicada?.(fonte).catch(() => null),
      ]);
      datas = datas ?? [];
      const pedida = dataVista();
      if (publicada && !ctx.ve) {
        // usuários: a Position que o admin publicou (congelada) e os dias anteriores a ela
        datas = [publicada.data_ref, ...datas.filter((d) => d < publicada.data_ref)];
        carga = pedida && pedida < publicada.data_ref && datas.includes(pedida)
          ? (await ctx.api.positionUltima(fonte, pedida)) ?? publicada : publicada;
      } else if (pedida === "pub" && publicada) {
        carga = publicada;  // admin conferindo o que os usuários veem
      } else if (pedida && pedida !== carga.data_ref && datas.includes(pedida)) {
        carga = (await ctx.api.positionUltima(fonte, pedida)) ?? carga;
      }
    }
  } catch (e) {
    alvo.innerHTML = `<div class="vazio">${icon("alert")}<h3>Position data is not available</h3><p>${esc(e.message)}</p></div>`;
    return;
  }
  // historico: a tela mostra um dia que não é o mais recente (sem a composição dos números)
  // congelada: a versão publicada já não é a que está no banco (o Digisul atualizou depois)
  const congelada = !!carga?.publicada && (carga.id !== ultima?.id || carga.created_at !== ultima?.created_at);
  // a versão publicada guarda uma cópia dos contratos (feita ao publicar): o detalhe vem de lá
  const detalhePub = congelada && !!(await ctx.api.positionTemDetalhePub?.(fonte, carga.id).catch(() => false));
  // a mesma API, presa à fonte que está na tela
  const api = {
    ...ctx.api, positionDetalhe: (tipos) => (detalhePub ? ctx.api.positionDetalhePub(tipos, fonte, carga.id) : ctx.api.positionDetalhe(tipos, fonte)),
    // usuários: a evolução vai só até o dia publicado (com os números congelados dele)
    positionHistorico: () => ctx.api.positionHistorico(fonte).then((h) => (!publicada || ctx.ve ? h
      : h.filter((x) => x.data_ref < publicada.data_ref).concat(publicada.resumo?.kpis ? [{ id: publicada.id, data_ref: publicada.data_ref, kpis: publicada.resumo.kpis }] : []))),
    // dados que só existem pela API (logística), qualquer que seja a fonte na tela
    positionDetalheApi: (tipos) => ctx.api.positionDetalhe(tipos, "api"),
    // só as peneiras (quem vê a Physical, sem acesso aos cadastros de contratos)
    positionPeneiras: ctx.api.positionPeneiras ? () => ctx.api.positionPeneiras(fonte, detalhePub ? carga.id : null) : undefined,
  };
  const c = { ...ctx, api, fonte, oficial, datas, soPlanilha, soDigisul, publicada, ultima,
    historico: !!carga && datas.length > 0 && (congelada ? !detalhePub : carga.data_ref !== datas[0]),
    // versão publicada sem a cópia dos contratos (publicada antes da seção 43 do schema): publicar de novo resolve
    semCopiaPub: congelada && !detalhePub };
  const topo = barraTopo(carga, c);
  if (!carga) {
    alvo.innerHTML = `<div class="pos">${topo}<div class="vazio">${icon("chart")}<h3>${fonte === "api" ? "No Digisul update yet" : "No Position uploaded yet"}</h3>
      <p>${!ctx.gerente ? "The BI team has not published the Position yet."
        : fonte === "api" ? "Click “Update now” to build these views from Digisul. The spreadsheet must have been uploaded once (its formulas and futures are used)."
        : "Upload the daily Position Overview spreadsheet to build these views."}</p></div></div>`;
    ligarTopo(alvo, c);
    return;
  }
  const painel = {
    "portal:position-overview": painelOverview, "portal:position-physical": painelFisica, "portal:position-contracts": painelContratos,
    "portal:position-sales": painelVendas, "portal:position-purchases": painelCompras, "portal:position-diffs": painelDiffs,
    "portal:position-commercial": painelComercial, "portal:position-purchasing": painelComprasDash,
  }[link];
  if (!painel) { alvo.innerHTML = `<div class="vazio">${icon("alert")}<h3>Unknown Position view</h3></div>`; return; }
  alvo.innerHTML = `<div class="pos">${topo}<div id="posCorpo"></div></div>`;
  ligarTopo(alvo, c);
  await painel($("#posCorpo", alvo), carga, c);
}

function barraTopo(carga, ctx) {
  const api = ctx.fonte === "api";
  const pub = ctx.publicada;
  const quando = !carga ? "" : carga.publicada && !ctx.ve
    ? `published ${tempoRelativo(carga.publicado_em)}${carga.publicado_por ? ` by ${carga.publicado_por}` : ""}`
    : api
    ? `updated from Digisul ${tempoRelativo(carga.created_at)}${carga.enviado_por === "Manual" ? " (manual)" : ""}`
    : `uploaded ${tempoRelativo(carga.created_at)}${carga.enviado_por ? ` by ${carga.enviado_por}` : ""}`;
  // dia da Position: com mais de uma versão, vira um seletor (Overview e Physical Position).
  // O admin tem também a versão publicada (o que os usuários veem), separada da do banco.
  const opcaoPub = ctx.ve && pub
    ? `<option value="pub" ${carga?.publicada ? "selected" : ""}>${esc(fmtData(pub.data_ref))} · published to users</option>` : "";
  const dia = carga && (ctx.datas?.length > 1 || opcaoPub)
    ? `<select id="posDia" class="pos-dia" aria-label="Position date">${opcaoPub}${ctx.datas.map((d, i) => `<option value="${d}" ${d === carga.data_ref && (!carga.publicada || !ctx.ve) ? "selected" : ""}>${esc(fmtData(d))}${i === 0 ? (ctx.ve || !pub ? " · latest" : " · published") : ""}</option>`).join("")}</select>`
    : carga ? `<strong>${esc(fmtData(carga.data_ref))}</strong>` : "";
  // admin: o que os usuários estão vendo e o botão para publicar o dia da tela
  const podePublicar = ctx.ve && carga && ctx.datas?.length > 0;
  const mesmaDaPub = pub && !carga?.publicada && pub.id === carga?.id && pub.created_at === carga?.created_at;
  const faixaPub = !podePublicar ? "" : `<div class="pos-publicacao ${pub ? "" : "pos-pub-nenhuma"}">${icon("users")}
    <span>${pub
      ? `Users see the <strong>Position of ${esc(fmtData(pub.data_ref))}</strong>, published ${esc(tempoRelativo(pub.publicado_em))}${pub.publicado_por ? ` by ${esc(pub.publicado_por)}` : ""}${carga.publicada ? " — this is the version on screen." : mesmaDaPub ? " — the same version on screen." : "."}`
      : "Nothing published yet: users see the latest Position, changing with every Digisul update."}</span>
    ${carga.publicada || mesmaDaPub ? "" : `<button type="button" class="btn btn-primary btn-sm" id="posPublicar" data-dia="${carga.data_ref}" data-hora="${esc(api ? dataHoraBR(carga.created_at) : "")}">${icon("megaphone")}<span>Publish ${esc(fmtData(carga.data_ref))} to users</span></button>`}
  </div>`;
  return `<div class="pos-topo">
    <div class="pos-data">${icon("clock")}${carga
      ? `<span>Position as of ${dia} · ${esc(quando)}</span>`
      : `<span>${api ? "No Digisul update yet" : "No Position uploaded yet"}</span>`}<span class="muted">· all figures in 60 kg bags</span></div>
    ${ctx.ve ? `<div class="pos-acoes">
      ${ctx.soPlanilha || ctx.soDigisul ? "" : segmentos("posFonte", Object.entries(NOME_FONTE).map(([k, n]) => [k, k === ctx.oficial ? `${n} · official` : n]), ctx.fonte)}
      ${ctx.soPlanilha || !ctx.gerente ? "" : `<button class="btn" id="posSync" title="Fetch Digisul and recalculate now">${icon("refresh")}<span>Update now</span></button>`}
      ${ctx.soDigisul || !ctx.gerente ? "" : `<button class="btn" id="posFuturo" title="Paste the broker confirmation e-mail">${icon("plus")}<span>New futures trade</span></button>
      <button class="btn btn-primary" id="posUpload">${icon("upload")}<span>Upload Position</span></button>`}
    </div>` : ""}
  </div>
  ${faixaPub}
  ${ctx.historico && carga.data_ref !== ctx.datas[0] && !carga.publicada ? `<div class="pos-historico">${icon("clock")}<span>You are viewing the Position of <strong>${esc(fmtData(carga.data_ref))}</strong>, not the ${pub && !ctx.ve ? "published one" : "latest"} (${esc(fmtData(ctx.datas[0]))}).
    Clicking a number to see its contracts only works on the latest Position.</span>
    <button type="button" class="link" id="posDiaUltima">Back to the ${pub && !ctx.ve ? "published one" : "latest"}</button></div>` : ""}`;
}

function ligarTopo(alvo, ctx) {
  ligarSegmentos(alvo, "posFonte", (f) => { guardarFonteVista(f); ctx.recarregar(); });
  // dia da Position (a mais recente não fica guardada: amanhã a tela abre no dia novo)
  $("#posDia", alvo)?.addEventListener("change", (e) => { guardarDataVista(e.target.value === ctx.datas[0] ? null : e.target.value); ctx.recarregar(); });
  $("#posDiaUltima", alvo)?.addEventListener("click", () => { guardarDataVista(null); ctx.recarregar(); });
  // publicar o dia da tela: os usuários passam a ver essa Position, congelada como está agora
  $("#posPublicar", alvo)?.addEventListener("click", (ev) => {
    const { dia, hora } = ev.currentTarget.dataset;
    modal({
      titulo: `Publish the Position of ${fmtData(dia)}`,
      botao: "Publish to users",
      corpo: `<p>Everyone without admin access will see the <strong>Position of ${esc(fmtData(dia))}</strong> in Position Overview and Physical Position,
        frozen as it is now${hora ? ` (Digisul update of ${esc(hora)})` : ""}.</p>
        <p class="muted">Later Digisul updates and spreadsheet uploads are seen only by admins until you publish again. Users get a notification.</p>`,
      async onSubmit() {
        await ctx.api.publicarDiaPosition(dia);
        toast(`Position of ${fmtData(dia)} published to users.`);
        ctx.recarregar();
      },
    });
  });
  $("#posSync", alvo)?.addEventListener("click", async (ev) => {
    const b = ev.currentTarget;
    b.disabled = true;
    b.querySelector("span").textContent = "Updating…";
    try {
      const r = await ctx.api.sincronizarPosition();
      toast(`Position of ${fmtData(r.data_ref)} updated from Digisul.`);
      (r.avisos ?? []).forEach((a) => toast(a, "erro"));
      guardarFonteVista("api");
      ctx.recarregar();
    } catch (e) {
      toast(e.message, "erro");
      b.disabled = false;
      b.querySelector("span").textContent = "Update now";
    }
  });
  $("#posFuturo", alvo)?.addEventListener("click", () => novaOperacaoFuturos(ctx));
  $("#posUpload", alvo)?.addEventListener("click", () => modal({
    titulo: "Upload Position",
    botao: "Read and publish",
    corpo: `<p class="muted">Choose the daily <strong>Brascof Position Overview</strong> spreadsheet (.xlsm or .xlsx).
      It is read in your browser — macros are never run. Once a Position has been published, users keep seeing it until you publish the new day.</p>
      <p class="muted">Futures are not in Digisul: when only the futures changed, a file with just the <strong>OpenFutures</strong> sheet is enough.</p>
      <label class="campo"><span>Spreadsheet *</span><input type="file" name="arquivo" accept=".xlsm,.xlsx" required></label>`,
    async onSubmit(f) {
      const file = f.arquivo.files[0];
      if (!file) throw new Error("Please choose the spreadsheet.");
      const lida = await lerPlanilhaPosition(file);
      if (lida.futuros) {
        // só a aba OpenFutures: troca os futuros do modelo e recalcula pela API
        const modelo = await ctx.api.positionModelo();
        if (!modelo) throw new Error("Upload the full Position spreadsheet once before sending only the futures.");
        await ctx.api.salvarPositionModelo({ ...modelo, futuros: manterFuturosDoPortal(lida.futuros, modelo.futuros) }, file.name);
        toast(`Futures updated: ${fmtN(lida.futuros.length)} trades. Recalculating from Digisul…`);
        await ctx.api.sincronizarPosition().then(() => toast("Position updated from Digisul.")).catch((e) => toast(e.message, "erro"));
        ctx.recarregar();
        return;
      }
      // o que mudou contra a última planilha de um dia anterior
      lida.resumo.pegada = pegadaPosition(lida.detalhes);
      const [anterior, ultima] = await Promise.all([
        ctx.api.positionPegadaAnterior?.("planilha", lida.data_ref).catch(() => null),
        ctx.api.positionPegadaAnterior?.("planilha").catch(() => null),
      ]);
      lida.resumo.alteracoes = anterior ? alteracoesPosition(lida.resumo.pegada, anterior.pegada, anterior.data_ref) : null;
      lida.resumo.alteracoes_ultima = ultima ? alteracoesPosition(lida.resumo.pegada, ultima.pegada, ultima.created_at) : null;
      // composição do Overview: guarda junto a da versão anterior, para mostrar o que mudou em cada número
      if (lida.detalhes.termm_itens) {
        const guardada = await ctx.api.positionDetalhe(["termm_itens"], "planilha").then((d) => d.termm_itens).catch(() => null);
        lida.detalhes.termm_itens = encadearComposicao(lida.detalhes.termm_itens, guardada);
      }
      // contratos vencidos ou a vencer em 15 dias viram notificação para quem vê o Open Contracts
      await ctx.api.publicarPosition({ data_ref: lida.data_ref, resumo: lida.resumo, detalhes: lida.detalhes, nome_arquivo: file.name,
        alerta: [textoSaldoAcimaDoContrato(lida.detalhes, fmtN), textoFixacaoPerdida(lida.resumo.alteracoes, fmtN), textoSemContrapartida(lida.resumo.alteracoes, fmtN), textoForaDaMatriz(lida.resumo.fisica?.fora, fmtN), textoAlertaFixacao(lida.detalhes, fmtN)].filter(Boolean).join(" · ") || null });
      toast(`Position of ${fmtData(lida.data_ref)} published.`);
      lida.avisos.forEach((a) => toast(a, "erro"));
      // fórmulas e futuros desta planilha passam a valer para a atualização pelo Digisul
      if (lida.modelo) {
        try {
          // sem conseguir ler os que já estão guardados, não grava: perderia os lançados pela tela
          const [antigos, cambiosAntigos] = await Promise.all([ctx.api.positionFuturos?.(), ctx.api.positionCambios?.()])
            .catch((e) => { throw new Error(`${tr("Futures and FX were not replaced: could not read the ones already saved. Upload the spreadsheet again.")} (${e.message})`); });
          lida.modelo.futuros = manterFuturosDoPortal(lida.modelo.futuros, antigos);
          // sem a aba Currency Data na planilha, fica o câmbio que já estava guardado
          lida.modelo.cambios = lida.modelo.cambios ? manterDoPortal(lida.modelo.cambios, cambiosAntigos, mesmoCambio, ABA_CAMBIO) : cambiosAntigos;
          await ctx.api.salvarPositionModelo(lida.modelo, file.name);
          ctx.api.sincronizarPosition().catch(() => { /* o agendamento tenta de novo */ });
        } catch (e) { toast(e.message, "erro"); }
      }
      ctx.recarregar();
    },
  }));
}

// ---------------------------------------------------------------- Nova operação de futuros
// Cola o e-mail de confirmação da corretora (ex.: Marex); o portal preenche as colunas
// A–L da OpenFutures, a pessoa completa Notas, Book e Alloc, e a operação entra nos
// futuros que a atualização pelo Digisul usa. Fica marcada com "_portal" (a data em que
// entrou), para poder ser desfeita e para não sumir quando a planilha for enviada.
const MESES_EN = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const serialDeIso = (iso) => Math.round((Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 864e5);
const isoDeSerial = (n) => (typeof n === "number" ? new Date(Date.UTC(1899, 11, 30) + n * 864e5).toISOString().slice(0, 10) : null);
const numEmail = (s) => (s == null ? null : Number(String(s).replace(/,/g, "")));  // formato americano: 3,385.00

export function lerEmailFuturos(texto, futuros = []) {
  const t = String(texto ?? "").replace(/ /g, " ");
  // os valores vêm depois dos títulos da tabela (o último é "Expiry Date")
  const dados = t.split(/Expiry\s*Date/i).slice(1).join(" ") || t;
  const ref = /Reference\s*(?:Number|No\.?)\s*:?\s*([A-Z0-9]+-\d+)/i.exec(t)?.[1] ?? null;
  const lado = /(?:^|[\s|;])(Buy|Sell)(?![\w/])/i.exec(dados)?.[1] ?? null;
  const bolsa = /Robusta|London|\bLRC\b|\bRC\b/i.test(dados) ? "LONDRES" : /Coffee\s*['’"]?C\b|Arabica|\bKC\b/i.test(dados) ? "NY" : null;
  // mês de entrega: mês e ano sem dia na frente (a data de vencimento vem com o dia)
  const mes = /(?<!\d\s)\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(20\d\d)\b/i.exec(dados);
  const strike = /([\d.,]+)\s*(USc\s*\/\s*Lb|US\s*cents?|USD\s*\/\s*M?T|\$\s*\/\s*M?T|BRL)/i.exec(dados);
  const lotes = /([\d.,]+)\s*lots?\b/i.exec(dados);
  const agente = /Calculation\s*Agent\s*:?\s*([A-Za-z]+)/i.exec(t)?.[1] ?? null;
  const prefixo = ref?.split("-")[0];
  // corretora: a mesma das operações já lançadas com essa conta; senão "conta AGENTE"
  const corretora = (prefixo && futuros.find((f) => String(f["Trade No."] ?? "").startsWith(`${prefixo}-`))?.Corretora)
    || (prefixo && agente ? `${prefixo} ${agente.toUpperCase()}` : null);
  return {
    trade: ref,
    tipo: lado ? (/sell/i.test(lado) ? "Venda" : "Compra") : null,
    bolsa,
    mes: mes ? `${mes[2]}-${String(MESES_EN.indexOf(mes[1].slice(0, 3).toLowerCase()) + 1).padStart(2, "0")}` : null,
    valor: strike ? numEmail(strike[1]) : null,
    currency: strike ? (/BRL/i.test(strike[2]) ? "BRL" : "USD") : null,
    lotes: lotes ? numEmail(lotes[1]) : null,
    corretora,
  };
}

// Operações lançadas pelo portal que a planilha enviada ainda não tem continuam valendo
// (futuros: mesmo Trade No., tipo e lotes; câmbio: mesmo Trade No. e valor em R$ = já está na planilha)
const mesmoFuturo = (a, b) => String(a["Trade No."] ?? "") === String(b["Trade No."] ?? "") && norm(a.Tipo) === norm(b.Tipo) && Number(a.Lotes) === Number(b.Lotes);
const mesmoCambio = (a, b) => String(a["Trade No."] ?? "") === String(b["Trade No."] ?? "") && Math.abs(Number(a["Equivalent BRL"]) - Number(b["Equivalent BRL"])) < 0.01;
function manterDoPortal(novos, antigos, igual, aba) {
  const faltam = (antigos ?? []).filter((p) => p._portal && !novos.some((n) => igual(n, p)));
  if (faltam.length) {
    toast(`${faltam.length} ${tr("trade(s) entered in the portal are not in the sheet")} ${aba} ${tr("and were kept")}: ${faltam.map((f) => f["Trade No."]).join(", ")}. ${tr("Add them to the spreadsheet.")}`, "erro");
  }
  return [...novos, ...faltam];
}
const manterFuturosDoPortal = (novos, antigos) => manterDoPortal(novos, antigos, mesmoFuturo, "OpenFutures");

// E-mail de câmbio (NDF da Marex: "Party B Bought BRL … Sold USD … Exchange Rate … Cash Settled on PTAX").
// Vai na aba Currency Data, colunas A–L; o portal ainda não usa essa aba, então só monta a linha.
export const ehEmailCambio = (texto) => /Exchange\s*Rate/i.test(texto) && /Party\s*B\s*(Bought|Sold)/i.test(texto);
const dataEmail = (s) => {
  const m = /(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(20\d\d)/i.exec(s ?? "");
  return m ? `${m[3]}-${String(MESES_EN.indexOf(m[2].slice(0, 3).toLowerCase()) + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
};
export function lerEmailCambio(texto, futuros = []) {
  const t = String(texto ?? "").replace(/ /g, " ");
  const campo = (rot) => new RegExp(`${rot}\\s*:?\\s*([^\\n\\t]+)`, "i").exec(t)?.[1]?.trim() ?? null;
  const ref = /Reference\s*(?:Number|No\.?)\s*:?\s*([A-Z0-9]+-\d+)/i.exec(t)?.[1] ?? null;
  const comprou = /Party\s*B\s*Bought\s*:?\s*([A-Z]{3})\s*([\d.,]+)/i.exec(t);
  const vendeu = /Party\s*B\s*Sold\s*:?\s*([A-Z]{3})\s*([\d.,]+)/i.exec(t);
  // Equivalent BRL: + quando a Brascof (Party B) compra reais, − quando vende
  const brl = comprou?.[1].toUpperCase() === "BRL" ? numEmail(comprou[2]) : vendeu?.[1].toUpperCase() === "BRL" ? -numEmail(vendeu[2]) : null;
  const agente = /(?:Party\s*A|Calculation\s*Agent)\s*:?\s*([A-Za-z]+)/i.exec(t)?.[1] ?? null;
  const prefixo = ref?.split("-")[0];
  const banco = (prefixo && futuros.find((f) => String(f["Trade No."] ?? "").startsWith(`${prefixo}-`))?.Corretora)
    || (prefixo && agente ? `${prefixo} ${agente.toUpperCase()}` : null);
  return {
    trade: ref, taxa: numEmail(/Exchange\s*Rate\s*:?\s*([\d.,]+)/i.exec(t)?.[1]), brl,
    fixing: dataEmail(campo("Fixing\\s*Date")), venc: dataEmail(campo("Settlement\\s*Date")), banco,
    // Notes mais comum: vender dólar cobre pagamento de compras; comprar dólar, recebimento de vendas
    notas: brl == null ? null : brl > 0 ? "Purchases" : "Sales",
  };
}

async function novaOperacaoFuturos(ctx) {
  let futuros = [];
  let cambios = [];
  try {
    [futuros, cambios] = await Promise.all([ctx.api.positionFuturos?.(), ctx.api.positionCambios?.().catch(() => null)]);
    futuros ??= []; cambios ??= [];
  } catch { /* segue sem as listas de sugestão */ }
  const valores = (k, padrao) => [...new Set([...padrao, ...futuros.map((f) => f[k]).filter(Boolean).map(String)])];
  const opcoes = (lista, atual = "") => lista.map((v) => `<option value="${esc(v)}" ${v === atual ? "selected" : ""}>${esc(v)}</option>`).join("");
  const book = valores("Book", ["Hedge"]);
  const hoje = hojeIso();
  modal({
    titulo: "New futures or FX trade",
    botao: "Save and recalculate",
    largura: "modal-xl",
    corpo: `<p class="muted"><span>Paste the broker confirmation e-mail and click “Read e-mail”.</span>
        <span>Check the fields, fill in Notes, Book and Alloc, and save: the trade joins the futures used by the Digisul update.</span>
        <span>Also paste the row in the spreadsheet's OpenFutures (“Copy row”).</span></p>
      <label class="campo"><span>Confirmation e-mail</span><textarea name="email" rows="5" placeholder="Dear …  Reference Number: 0Z1135-03061 …  Sell  Swap EFRS  Coffee 'C'  Dec 2026  286.156 USc/Lb …  7 lots"></textarea></label>
      <div><button type="button" class="btn" id="futLer">${icon("check")}<span>Read e-mail</span></button> <span class="muted" id="futLido"></span></div>
      <div id="futCambio" hidden>
        <p class="muted pos-nota">${icon("info")} <span>FX trade (NDF): in the spreadsheet it goes in the Currency Data sheet, not in OpenFutures. The portal keeps it for the FX views to come; also paste the row in Currency Data.</span></p>
        <p class="muted pos-nota" id="cxRepetido" hidden></p>
        <div class="fut-grade">
          <label class="campo"><span>Date (A)</span><input type="date" name="cx_data" value="${hoje}"></label>
          <label class="campo"><span>Rate USD/BRL (B)</span><input type="number" name="cx_taxa" step="any"></label>
          <label class="campo"><span>Equivalent BRL (C)</span><input type="number" name="cx_brl" step="any"></label>
          <label class="campo"><span>Fixing Date (D)</span><input type="date" name="cx_fixing"></label>
          <label class="campo"><span>Book (E)</span><select name="cx_book">${opcoes(book, "Hedge")}</select></label>
          <label class="campo"><span>Maturity Date (F)</span><input type="date" name="cx_venc"></label>
          <label class="campo"><span>Premio (G)</span><input type="number" name="cx_premio" step="any" value="0"></label>
          <label class="campo"><span>Bank/Acc (H)</span><input type="text" name="cx_banco" list="futCorretoras"></label>
          <label class="campo"><span>Fix (I)</span><select name="cx_fix">${opcoes(["BRL", "USD"], "BRL")}</select></label>
          <label class="campo"><span>Notes (J)</span><select name="cx_notas">${opcoes(["Purchases", "Sales", "Cambio/Caixa"])}</select></label>
          <label class="campo"><span>Contract (K)</span><input type="text" name="cx_contrato" placeholder="BRC-0000/26"></label>
          <label class="campo"><span>Trade No. (L)</span><input type="text" name="cx_trade"></label>
        </div>
        <div class="fut-linha"><span class="muted">Row for the Currency Data sheet (A–L):</span> <code id="cxLinha" data-sem-traducao></code>
          <button type="button" class="btn" id="cxCopiar">${icon("file")}<span>Copy row</span></button></div>
      </div>
      <div id="futFuturos">
      <div class="fut-grade">
        <label class="campo"><span>Date (A) *</span><input type="date" name="data" value="${hoje}" required></label>
        <label class="campo"><span>Exchange (B) *</span><select name="bolsa" required><option value="">—</option>${opcoes(["NY", "LONDRES", "BMF"])}</select></label>
        <label class="campo"><span>Type (C) *</span><select name="tipo" required><option value="">—</option>${opcoes(["Compra", "Venda"])}</select></label>
        <label class="campo"><span>Month (D) *</span><input type="month" name="mes" required></label>
        <label class="campo"><span>Lots (E) *</span><input type="number" name="lotes" step="any" min="0" required></label>
        <label class="campo"><span>Price (F) *</span><input type="number" name="valor" step="any" required></label>
        <label class="campo"><span>Broker (G) *</span><input type="text" name="corretora" list="futCorretoras" required>
          <datalist id="futCorretoras">${opcoes(valores("Corretora", []))}</datalist></label>
        <label class="campo"><span>Notes (H) *</span><select name="notas" required><option value="">—</option>${opcoes(valores("Notas", ["EXP", "LOW GRADE", "CONILON"]))}</select></label>
        <label class="campo"><span>Book (I) *</span><select name="book" required>${opcoes(book, "Hedge")}</select></label>
        <label class="campo"><span>Currency (J) *</span><select name="currency" required>${opcoes(["USD", "BRL"], "USD")}</select></label>
        <label class="campo"><span>Alloc (K)</span><input type="text" name="alloc" placeholder="BRC-0000/26"></label>
        <label class="campo"><span>Trade No. (L) *</span><input type="text" name="trade" required></label>
      </div>
      <p class="muted pos-nota" id="futRepetido" hidden></p>
      <div class="fut-linha"><span class="muted">Row for the spreadsheet (A–L):</span> <code id="futLinha" data-sem-traducao></code>
        <button type="button" class="btn" id="futCopiar">${icon("file")}<span>Copy row</span></button></div>
      </div>
      <div id="futDoPortal"></div>
      <div id="futHistorico"></div>`,
    onOpen(f) {
      const campos = ["data", "bolsa", "tipo", "mes", "lotes", "valor", "corretora", "notas", "book", "currency", "alloc", "trade"];
      const linha = () => {
        const v = Object.fromEntries(campos.map((k) => [k, f[k].value.trim()]));
        const num = (x) => (x === "" ? "" : Number(x).toLocaleString("pt-BR", { maximumFractionDigits: 6 }));
        return [v.data ? `${v.data.slice(8, 10)}/${v.data.slice(5, 7)}/${v.data.slice(0, 4)}` : "", v.bolsa, v.tipo,
          v.mes ? `01/${v.mes.slice(5, 7)}/${v.mes.slice(0, 4)}` : "", num(v.lotes), num(v.valor), v.corretora, v.notas, v.book, v.currency, v.alloc, v.trade];
      };
      const atualizar = () => {
        $("#futLinha", f).textContent = linha().join(" | ");
        const tr_ = f.trade.value.trim();
        const iguais = tr_ ? futuros.filter((x) => String(x["Trade No."] ?? "") === tr_) : [];
        const aviso = $("#futRepetido", f);
        aviso.hidden = !iguais.length;
        aviso.textContent = iguais.length
          ? `${tr("Trade No. already in the futures")}: ${iguais.map((x) => `${x.Tipo} ${fmtLotes(x.Lotes)} ${tr("lots")} · ${x.Notas ?? "—"} · ${x.Alloc ?? "—"}`).join("; ")}. ${tr("The same reference can have more than one row (one per allocation).")}`
          : "";
      };
      campos.forEach((k) => f[k].addEventListener("input", atualizar));
      campos.forEach((k) => f[k].addEventListener("change", atualizar));
      // câmbio: só a linha da Currency Data (data dd/mm/aaaa, números no formato do Excel em português)
      const CX = ["cx_data", "cx_taxa", "cx_brl", "cx_fixing", "cx_book", "cx_venc", "cx_premio", "cx_banco", "cx_fix", "cx_notas", "cx_contrato", "cx_trade"];
      const linhaCambio = () => CX.map((k) => {
        const v = f[k].value.trim();
        if (!v) return "";
        if (f[k].type === "date") return `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}`;
        return f[k].type === "number" ? Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 6 }) : v;
      });
      const atualizarCambio = () => {
        $("#cxLinha", f).textContent = linhaCambio().join(" | ");
        const tr_ = f.cx_trade.value.trim();
        const iguais = tr_ ? cambios.filter((x) => String(x["Trade No."] ?? "") === tr_) : [];
        const aviso = $("#cxRepetido", f);
        aviso.hidden = !iguais.length;
        aviso.textContent = iguais.length ? `${tr("Trade No. already in Currency Data")}: ${iguais.map((x) => `R$ ${fmtN(x["Equivalent BRL"], 2)} · ${x.Notes ?? "—"} · ${x.Contract ?? "—"}`).join("; ")}.` : "";
      };
      CX.forEach((k) => { f[k].addEventListener("input", atualizarCambio); f[k].addEventListener("change", atualizarCambio); });
      $("#cxCopiar", f).addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(linhaCambio().join("\t")); toast(tr("Row copied: paste it in the spreadsheet's Currency Data.")); }
        catch { toast(tr("Could not copy — select the row and copy it by hand."), "erro"); }
      });
      const modoCambio = (sim) => {
        $("#futCambio", f).hidden = !sim;
        $("#futFuturos", f).hidden = sim;
        f.dataset.modo = sim ? "cambio" : "futuro";
        $('button[type="submit"]', f).textContent = tr(sim ? "Save FX trade" : "Save and recalculate");
      };
      $("#futLer", f).addEventListener("click", () => {
        if (ehEmailCambio(f.email.value)) {
          const c = lerEmailCambio(f.email.value, futuros);
          const mapa = { cx_trade: c.trade, cx_taxa: c.taxa, cx_brl: c.brl, cx_fixing: c.fixing, cx_venc: c.venc, cx_banco: c.banco, cx_notas: c.notas };
          const faltou = [];
          for (const [k, v] of Object.entries(mapa)) { if (v == null || v === "") faltou.push(k.slice(3)); else f[k].value = String(v); }
          modoCambio(true);
          $("#futLido", f).textContent = faltou.length ? `${tr("Not found in the e-mail")}: ${faltou.join(", ")}`
            : tr("FX e-mail read. Check Notes and fill in the Contract.");
          atualizarCambio();
          f.cx_contrato.focus();
          return;
        }
        modoCambio(false);
        const l = lerEmailFuturos(f.email.value, futuros);
        const mapa = { trade: l.trade, tipo: l.tipo, bolsa: l.bolsa, mes: l.mes, valor: l.valor, currency: l.currency, lotes: l.lotes, corretora: l.corretora };
        const faltou = [];
        for (const [k, v] of Object.entries(mapa)) { if (v == null || v === "") faltou.push(k); else f[k].value = String(v); }
        if (l.bolsa === "LONDRES" && !f.notas.value) f.notas.value = "CONILON";
        $("#futLido", f).textContent = faltou.length ? `${tr("Not found in the e-mail")}: ${faltou.join(", ")}` : tr("All e-mail fields read. Fill in Notes, Book and Alloc.");
        atualizar();
        (f.notas.value ? f.alloc : f.notas).focus();
      });
      $("#futCopiar", f).addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(linha().join("\t")); toast(tr("Row copied: paste it in the spreadsheet's OpenFutures.")); }
        catch { toast(tr("Could not copy — select the row and copy it by hand."), "erro"); }
      });
      atualizar();
      // botões logo abaixo do formulário; as listas vêm depois, com rolagem própria
      const listas = document.createElement("div");
      listas.className = "modal-b fut-listas";
      listas.append($("#futDoPortal", f), $("#futHistorico", f));
      $(".modal-f", f).classList.add("fut-acoes");
      $(".modal-f", f).after(listas);
      listarDoPortal($("#futDoPortal", f), futuros, cambios, ctx);
      listarHistorico($("#futHistorico", f), ctx);
    },
    async onSubmit(f) {
      if (f.dataset.modo === "cambio") {
        for (const k of ["cx_data", "cx_taxa", "cx_brl", "cx_fixing", "cx_venc", "cx_banco", "cx_trade"]) {
          if (!f[k].value.trim()) throw new Error(tr("Fill in date, rate, BRL amount, fixing, maturity, bank and Trade No."));
        }
        const txt = (k) => f[k].value.trim() || undefined;
        const cambio = {
          Date: serialDeIso(f.cx_data.value), "Rate USD/BRL": Number(f.cx_taxa.value), "Equivalent BRL": Number(f.cx_brl.value),
          "Fixing Date": serialDeIso(f.cx_fixing.value), Book: f.cx_book.value, "Maturity Date": serialDeIso(f.cx_venc.value),
          Premio: Number(f.cx_premio.value || 0), "Bank/Acc": txt("cx_banco"), Fix: f.cx_fix.value, Notes: f.cx_notas.value,
          Contract: txt("cx_contrato"), "Trade No.": txt("cx_trade"), _portal: new Date().toISOString(),
        };
        await gravarModelo(ctx, (m) => ({ ...m, cambios: [...(m.cambios ?? []), cambio] }));
        toast(`${tr("FX trade saved")}: ${cambio["Trade No."]}.`);
        return;
      }
      for (const k of ["data", "bolsa", "tipo", "mes", "lotes", "valor", "corretora", "notas", "book", "currency", "trade"]) {
        if (!f[k].value.trim()) throw new Error(tr("Fill in all the fields marked with *."));
      }
      const nova = {
        Data: serialDeIso(f.data.value), Bolsa: f.bolsa.value, Tipo: f.tipo.value, "Mes/Ano": serialDeIso(`${f.mes.value}-01`),
        Lotes: Number(f.lotes.value), Valor: Number(f.valor.value), Corretora: f.corretora.value.trim(), Notas: f.notas.value,
        Book: f.book.value, Currency: f.currency.value, "Trade No.": f.trade.value.trim(), _portal: new Date().toISOString(),
      };
      if (f.alloc.value.trim()) nova.Alloc = f.alloc.value.trim();
      await gravarModelo(ctx, (m) => ({ ...m, futuros: [...(m.futuros ?? []), nova] }));
      toast(`${tr("Futures trade saved")}: ${nova["Trade No."]}. ${tr("Recalculating from Digisul…")}`);
      await ctx.api.sincronizarPosition().then(() => toast(tr("Position updated from Digisul."))).catch((e) => toast(e.message, "erro"));
      guardarFonteVista("api");
      ctx.recarregar();
    },
  });
}

// troca futuros/câmbio do modelo (mantém as fórmulas e o nome da planilha de origem)
async function gravarModelo(ctx, mudar) {
  const [modelo, info] = await Promise.all([ctx.api.positionModelo(), ctx.api.positionModeloInfo?.().catch(() => null)]);
  if (!modelo) throw new Error(tr("Upload the full Position spreadsheet once before adding trades in the portal."));
  await ctx.api.salvarPositionModelo(mudar(modelo), info?.nome_arquivo ?? "Portal");
}

// operações lançadas pelo portal (futuros e câmbio), com a opção de desfazer
function listarDoPortal(alvo, futuros, cambios, ctx) {
  const maisNovo = (a, b) => String(b._portal).localeCompare(String(a._portal));
  const fut = futuros.filter((x) => x._portal).sort(maisNovo), cx = cambios.filter((x) => x._portal).sort(maisNovo);
  if (!fut.length && !cx.length) { alvo.innerHTML = ""; return; }
  const lancada = (x) => `<td>${esc(dataHoraBR(x._portal))}</td>`;
  const lixo = (tipo, i) => `<td><button type="button" class="btn-icon" data-desfazer="${tipo}:${i}" title="${esc(tr("Remove"))}" aria-label="${esc(tr("Remove"))}">${icon("trash")}</button></td>`;
  alvo.innerHTML = `${fut.length ? `<h3 class="pos-comp-h">Futures entered in the portal <span class="muted">· ${fut.length}</span></h3>
    <div class="tabela-wrap fut-rolagem"><table class="tabela tabela-num">
      <thead><tr><th>Entered</th><th>Trade No.</th><th>Date</th><th>Exchange</th><th>Type</th><th>Month</th><th class="num">Lots</th><th class="num">Price</th><th>Notes</th><th>Alloc</th><th></th></tr></thead>
      <tbody>${fut.map((x, i) => `<tr>${lancada(x)}<td>${esc(x["Trade No."])}</td><td>${esc(fmtData(isoDeSerial(x.Data)))}</td><td>${esc(x.Bolsa)}</td><td>${esc(x.Tipo)}</td>
        <td>${esc(fmtMes(isoDeSerial(x["Mes/Ano"])))}</td><td class="num">${fmtLotes(x.Lotes)}</td><td class="num">${fmtN(x.Valor, 3)}</td><td>${esc(x.Notas ?? "—")}</td><td>${esc(x.Alloc ?? "—")}</td>
        ${lixo("f", i)}</tr>`).join("")}</tbody>
    </table></div>` : ""}
    ${cx.length ? `<h3 class="pos-comp-h">FX entered in the portal <span class="muted">· ${cx.length}</span></h3>
    <div class="tabela-wrap fut-rolagem"><table class="tabela tabela-num">
      <thead><tr><th>Entered</th><th>Trade No.</th><th>Date</th><th class="num">Rate</th><th class="num">BRL</th><th>Fixing</th><th>Maturity</th><th>Notes</th><th>Contract</th><th></th></tr></thead>
      <tbody>${cx.map((x, i) => `<tr>${lancada(x)}<td>${esc(x["Trade No."] ?? "—")}</td><td>${esc(fmtData(isoDeSerial(x.Date)))}</td><td class="num">${fmtN(x["Rate USD/BRL"], 4)}</td>
        <td class="num">${fmtN(x["Equivalent BRL"], 2)}</td><td>${esc(fmtData(isoDeSerial(x["Fixing Date"])))}</td><td>${esc(fmtData(isoDeSerial(x["Maturity Date"])))}</td>
        <td>${esc(x.Notes ?? "—")}</td><td>${esc(x.Contract ?? "—")}</td>${lixo("c", i)}</tr>`).join("")}</tbody>
    </table></div>` : ""}`;
  $$("[data-desfazer]", alvo).forEach((b) => b.addEventListener("click", async () => {
    const [tipo, i] = b.dataset.desfazer.split(":");
    const x = (tipo === "f" ? fut : cx)[Number(i)];
    const rot = tipo === "f" ? `${x.Tipo} ${fmtLotes(x.Lotes)} ${tr("lots")}` : `R$ ${fmtN(x["Equivalent BRL"], 2)}`;
    if (!confirm(`${tr(tipo === "f" ? "Remove the futures trade" : "Remove the FX trade")} ${x["Trade No."] ?? ""} (${rot})?`)) return;
    b.disabled = true;
    try {
      const chave = tipo === "f" ? "futuros" : "cambios";
      await gravarModelo(ctx, (m) => ({ ...m, [chave]: (m[chave] ?? []).filter((y) => y._portal !== x._portal) }));
      if (tipo === "f") {
        toast(tr("Futures trade removed. Recalculating from Digisul…"));
        await ctx.api.sincronizarPosition().catch((e) => toast(e.message, "erro"));
      } else toast(tr("FX trade removed."));
      $$(".modal-bg").at(-1)?.querySelector("[data-close]")?.click();
      ctx.recarregar();
    } catch (e) { toast(e.message, "erro"); b.disabled = false; }
  }));
}

// histórico permanente das operações lançadas pela tela: entrou, foi para a planilha ou saiu
// (gravado por um gatilho no banco, schema.sql seção 20; não depende de quem salvou)
const ACAO_LANCAMENTO = { incluido: "Entered", na_planilha: "In the spreadsheet", removido: "Removed" };
async function listarHistorico(alvo, ctx) {
  let hist;
  try { hist = await ctx.api.positionLancamentos?.(); } catch (e) { alvo.innerHTML = `<p class="muted pos-nota">${esc(e.message)}</p>`; return; }
  if (hist == null) { alvo.innerHTML = `<p class="muted pos-nota">${icon("info")} <span>${esc(tr("Trade history is not set up yet: run section 20 of schema.sql in Supabase."))}</span></p>`; return; }
  if (!hist.length) {
    alvo.innerHTML = `<details class="fut-hist"><summary class="pos-comp-h">Trade history</summary>
      <p class="muted pos-nota">${icon("info")} <span>${esc(tr("No trades recorded yet. Every trade saved here from now on stays in this history, even after it goes into the spreadsheet or is removed."))}</span></p></details>`;
    return;
  }
  const resumo = (h) => {
    const d = h.dados ?? {};
    return h.tipo === "futuro"
      ? `${d.Tipo ?? ""} ${fmtLotes(d.Lotes)} ${tr("lots")} · ${fmtMes(isoDeSerial(d["Mes/Ano"]))} · ${fmtN(d.Valor, 3)}${d.Notas ? ` · ${d.Notas}` : ""}${d.Alloc ? ` · ${d.Alloc}` : ""}`
      : `R$ ${fmtN(d["Equivalent BRL"], 2)} · ${fmtN(d["Rate USD/BRL"], 4)}${d.Contract ? ` · ${d.Contract}` : ""}`;
  };
  // recolhido: abre no "+" quando precisar consultar
  alvo.innerHTML = `<details class="fut-hist"><summary class="pos-comp-h">Trade history <span class="muted">· ${hist.length === 100 ? tr("last 100") : hist.length}</span></summary>
    <div class="tabela-wrap fut-rolagem"><table class="tabela">
      <thead><tr><th>When</th><th>Action</th><th>Kind</th><th>Trade No.</th><th>Trade</th><th>By</th><th>Saved as</th></tr></thead>
      <tbody>${hist.map((h) => `<tr><td>${esc(dataHoraBR(h.created_at))}</td>
        <td><span class="pill${{ removido: " pill-critico", na_planilha: " pill-ok" }[h.acao] ?? ""}">${esc(tr(ACAO_LANCAMENTO[h.acao] ?? h.acao))}</span></td>
        <td>${esc(tr(h.tipo === "futuro" ? "Futures" : "FX"))}</td><td>${esc(h.trade_no ?? "—")}</td><td>${esc(resumo(h))}</td>
        <td>${esc(h.autor ?? "—")}</td><td>${esc(h.arquivo ?? "—")}</td></tr>`).join("")}</tbody>
    </table></div></details>`;
}

// ---------------------------------------------------------------- Overview
async function painelOverview(alvo, carga, ctx) {
  composicaoTermMCache = null; // a composição acompanha a carga e a fonte da tela
  const { termm, variacao, kpis } = carga.resumo;
  let grupo = "arabica";
  // quem publica vê também a outra fonte, para conferir planilha × API (menos onde a tela é só planilha)
  const confere = ctx.ve && !ctx.soPlanilha;
  const [historico, outra, modeloInfo] = await Promise.all([
    ctx.api.positionHistorico().catch(() => []),
    confere ? ctx.api.positionUltima(ctx.fonte === "api" ? "planilha" : "api").catch(() => null) : null,
    confere ? ctx.api.positionModeloInfo().catch(() => null) : null,
  ]);
  // planilha × API no dia da tela (a data do topo): a outra fonte entra com a versão do
  // mesmo dia; sem versão nesse dia, com a mais recente (e o quadro avisa as datas diferentes)
  const cmp = { pl: null, ap: null, outraDatas: [] };
  if (confere) {
    const nomeOutra = ctx.fonte === "api" ? "planilha" : "api";
    const [doDia, outraDatas] = await Promise.all([
      outra && outra.data_ref !== carga.data_ref ? ctx.api.positionVersaoDia?.(nomeOutra, carga.data_ref).catch(() => null) : outra,
      ctx.api.positionDatas?.(nomeOutra).catch(() => null),
    ]);
    const daOutra = doDia ?? outra;
    [cmp.pl, cmp.ap] = ctx.fonte === "api" ? [daOutra, carga] : [carga, daOutra];
    cmp.outraDatas = outraDatas ?? [];
    cmp.nomeOutra = nomeOutra;
  }

  const desenhar = async () => {
    limparGraficos();
    // meses sem nenhum número só ocupam espaço (a planilha mantém o calendário inteiro)
    const b = { ...termm[grupo], meses: termm[grupo].meses.filter((m) => COLS_TERMM.some((k) => m[k])) };
    const varG = variacao?.[grupo];
    const anterior = varG?.itens.find((i) => /^previous/i.test(i.rotulo));
    const movimentos = varG?.itens.filter((i) => !/^previous/i.test(i.rotulo) && (i.diff || i.outright)) ?? [];
    // posição atual (TermM) menos a esperada pela Variation: ajustes físicos do dia
    const difDiff = varG ? arred(kpis[grupo].diff - varG.total.diff) : 0;
    const difOut = varG ? arred(kpis[grupo].outright - varG.total.outright) : 0;
    const hist = historico.filter((h) => h.kpis?.[grupo]);

    alvo.innerHTML = `
    <div class="pos-kpis">${Object.keys(NOME_GRUPO).map((k) => {
      const v = variacao?.[k], prev = v?.itens.find((i) => /^previous/i.test(i.rotulo));
      const delta = prev ? kpis[k].outright - prev.outright : null;
      return `<button type="button" class="pos-kpi ${k === grupo ? "on" : ""}" data-grupo="${k}" aria-pressed="${k === grupo}">
        <span class="pos-kpi-t">${NOME_GRUPO[k]} · net outright</span>
        <span class="pos-kpi-v">${fmtSinal(kpis[k].outright)}</span>
        <span class="pos-kpi-s">Net diff position <span>${fmtSinal(kpis[k].diff)}</span></span>
        ${delta != null ? `<span class="pos-kpi-d">${delta === 0 ? "No change vs previous" : `<b>${delta > 0 ? "▲" : "▼"} ${fmtSinal(delta)}</b> vs previous`}</span>` : ""}
      </button>`;
    }).join("")}</div>

    <section class="pos-card">
      <div class="pos-card-h pos-card-h-linha"><div><h2>Net position by term month · ${NOME_GRUPO[grupo]}</h2>
        <p class="muted">⊞ opens the fixed and PTBF breakdown of purchases and sales.</p></div>
        <button type="button" class="btn" id="termmTudo">${abertosTermM.size ? "Hide breakdown" : "Show breakdown"}</button></div>
      ${b.meses.length ? "" : `<p class="muted pos-nota">The spreadsheet has no term-month breakdown for ${NOME_GRUPO[grupo]} — only the total below. The month-by-month view is in Physical Position.</p>`}
      <div class="tabela-wrap pos-tabela"><table class="tabela tabela-num pos-termm">
        <thead>${cabecalhoTermM()}</thead>
        <tbody>${b.meses.map((m) => linhaTermM(fmtMes(m.mes), m)).join("")}</tbody>
        <tfoot>${linhaTermM("Total", b.total, true)}</tfoot>
      </table></div>
    </section>


    <div class="pos-duas">
      <section class="pos-card">
        <div class="pos-card-h"><h2>Change vs previous position · ${NOME_GRUPO[grupo]}</h2></div>
        ${varG ? `<table class="tabela tabela-num">
          <thead><tr><th></th><th>Net diff position</th><th>Net outright</th></tr></thead>
          <tbody>
            ${anterior ? `<tr><td>Previous</td>${celNum(anterior.diff)}${celNum(anterior.outright)}</tr>` : ""}
            ${movimentos.length ? movimentos.map((i) => `<tr><td>${esc(i.rotulo)}</td>${celNum(i.diff)}${celNum(i.outright)}</tr>`).join("")
              : `<tr><td colspan="3" class="muted">No new trades or fixations in this position.</td></tr>`}
          </tbody>
          <tfoot>
            <tr><td>Expected (previous + changes)</td>${celNum(varG.total.diff)}${celNum(varG.total.outright)}</tr>
            <tr><td>Current position</td>${celNum(kpis[grupo].diff, { forte: true })}${celNum(kpis[grupo].outright, { forte: true })}</tr>
            ${difDiff || difOut ? `<tr><td>Difference</td>${celNum(difDiff)}${celNum(difOut)}</tr>` : ""}
          </tfoot>
        </table>
        ${difDiff || difOut ? `<p class="muted pos-nota">A difference usually comes from physical adjustments — e.g. a contract of 3,667 bags that shipped 3,600.</p>` : ""}`
        : `<p class="muted">The Variation sheet has no block for this group.</p>`}
      </section>
      <section class="pos-card">
        <div class="pos-card-h"><h2>Net outright over time · ${NOME_GRUPO[grupo]}</h2></div>
        ${hist.length >= 2 ? `<div class="pos-grafico pos-grafico-sm"><canvas id="gHist" role="img" aria-label="Net outright over time"></canvas></div>`
          : `<p class="muted">The history builds up with each daily upload — this chart appears from the second Position onwards.</p>`}
      </section>
    </div>
    ${ctx.ve ? cardAlteracoes(carga.resumo, FILTRO_GRUPO_ALT[grupo], { arabica: "Arábica", robusta: "Robusta", exportable: "Exportável", lowgrade: "Low Grade" }[grupo] ?? NOME_GRUPO[grupo]) : ""}
    ${confere ? cardComparacao(grupo, cmp, modeloInfo, ctx) : ""}`;

    $$("[data-grupo]", alvo).forEach((el) => el.addEventListener("click", () => { grupo = el.dataset.grupo; desenhar(); }));
    $("#posOficial", alvo)?.addEventListener("click", () => trocarFonteOficial(ctx));
    ligarAlteracoes(alvo, desenhar);
    ligarMinimizar(alvo, desenhar);
    // detalhamento das compras e vendas: abre/fecha por grupo ou tudo de uma vez
    $$("[data-abrir]", alvo).forEach((el) => el.addEventListener("click", () => {
      const g = el.dataset.abrir;
      if (abertosTermM.has(g)) abertosTermM.delete(g); else abertosTermM.add(g);
      guardarAbertosTermM(); desenhar();
    }));
    // clicar num número abre os contratos, lotes e futuros que o formam e o que mudou
    $$(".pos-termm td.pos-cel", alvo).forEach((td) => td.addEventListener("click", () => {
      const { col, mes } = td.dataset;
      const linha = mes === "T" ? b.total : b.meses.find((m) => m.mes === mes);
      abrirComposicaoTermM(ctx, grupo, col, mes, linha?.[col] ?? null);
    }));
    $("#termmTudo", alvo).addEventListener("click", () => {
      if (abertosTermM.size) abertosTermM.clear(); else GRUPOS_TERMM.forEach((g) => abertosTermM.add(g.k));
      guardarAbertosTermM(); desenhar();
    });
    if (hist.length >= 2) {
      await semQuebrar(graficoLinha, $("#gHist", alvo), { rotulos: hist.map((h) => fmtData(h.data_ref)), dados: hist.map((h) => h.kpis[grupo].outright), rotulo: "Net outright" });
    }
  };
  await desenhar();
}

// O que mudou desde a última versão de um dia anterior (resumo.alteracoes), filtrado
// pelo grupo da tela: { especie: "A"|"C" } ou { grupo: "EXP"|"LOW GRADE" }.
const ROT_TIPO_ALT = { c: "Purchase", v: "Export sale", i: "Domestic sale", e: "Inventory" };
const CHAVE_ALT = "bi-alteracoes-aberto";
let alteracoesAbertas = (() => { try { return localStorage.getItem(CHAVE_ALT) === "1"; } catch { return false; } })();

// Blocos de conferência (alertas, posição física por mês, o que mudou): só admin e quem publica
// a Position os vê, em português, e cada um pode ser minimizado (fica guardado no navegador).
const ROT_TIPO_PT = { c: "Compra", v: "Venda exportação", i: "Venda interna", e: "Estoque" };
const MOTIVO_PT = {
  "New purchase": "Compra nova", "New sale": "Venda nova", "Delivered / closed": "Entregue / encerrado", "Delivery": "Entrega",
  "Shipped / closed": "Embarcado / encerrado", "Shipment": "Embarque", "Increase": "Aumento",
  "New lot": "Lote novo", "Lot out": "Lote saiu", "Lot reduced": "Lote reduzido", "Lot increased": "Lote aumentado",
  "Fixation": "Fixação", "More to fix": "Mais a fixar",
};
const CHAVE_MIN = "bi-pos-minimizados";
const minimizados = new Set((() => { try { return JSON.parse(localStorage.getItem(CHAVE_MIN) ?? "[]"); } catch { return []; } })());
function botaoMinimizar(id) {
  const min = minimizados.has(id);
  return `<button type="button" class="btn" data-minimizar="${id}" aria-expanded="${!min}" style="height:30px;padding:0 10px;font-size:12.5px"
    data-sem-traducao>${min ? "▸ Mostrar" : "▾ Minimizar"}</button>`;
}
function ligarMinimizar(alvo, redesenhar) {
  $$("[data-minimizar]", alvo).forEach((b) => b.addEventListener("click", () => {
    const id = b.dataset.minimizar;
    if (minimizados.has(id)) minimizados.delete(id); else minimizados.add(id);
    try { localStorage.setItem(CHAVE_MIN, JSON.stringify([...minimizados])); } catch { /* sem armazenamento */ }
    redesenhar();
  }));
}
// alertas de conferência num bloco só; minimizado vira uma linha com a contagem
function blocoAlertas(id, alertas) {
  const lista = alertas.filter(Boolean);
  if (!lista.length) return "";
  const min = minimizados.has(id);
  return `<div class="pos-adm" data-sem-traducao style="margin:4px 0 10px">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:${min ? 0 : 6}px">
      <span class="muted">${icon("alert")} Alertas de conferência${min ? ` · ${lista.length} ${lista.length === 1 ? "alerta minimizado" : "alertas minimizados"}` : ""}</span>
      ${botaoMinimizar(id)}</div>
    ${min ? "" : lista.join("")}</div>`;
}

// modo: "dia" = contra a última versão de um dia anterior; "ultima" = contra a atualização anterior
let modoAlteracoes = "dia";

function cardAlteracoes(resumo, filtro, rotulo) {
  const porModo = { dia: resumo?.alteracoes, ultima: resumo?.alteracoes_ultima };
  const modo = porModo[modoAlteracoes] ? modoAlteracoes : porModo.dia ? "dia" : "ultima";
  const alt = porModo[modo];
  const min = minimizados.has("alt");
  if (!alt) {
    return `<section class="pos-card pos-adm" data-sem-traducao><div class="pos-card-h"><h2>O que mudou desde a posição anterior</h2>
      <p class="muted">A comparação aparece a partir da próxima posição (cada versão guarda uma foto dos contratos).</p></div></section>`;
  }
  const titulo = modo === "dia" ? `O que mudou desde ${fmtData(alt.desde)}` : `O que mudou desde a última atualização (${dataHoraBR(alt.desde)})`;
  const alternar = porModo.dia && porModo.ultima && !min
    ? segmentos("segModoAlt", [["dia", "Desde o dia anterior"], ["ultima", "Desde a última atualização"]], modo) : "";
  const passa = (x) => (filtro.especie ? x.especie === filtro.especie : x.grupo === filtro.grupo);
  const itens = alt.itens.filter(passa);
  const movs = itens.filter((x) => !x.fixacao), fixs = itens.filter((x) => x.fixacao);
  const contratos = movs.filter((x) => x.tipo !== "e").sort((a, b) => Math.abs(b.efeito) - Math.abs(a.efeito));
  const lotes = movs.filter((x) => x.tipo === "e");
  const soma = (l) => l.reduce((s, x) => s + x.efeito, 0);
  const total = soma(movs);
  const porTipo = ["c", "v", "i", "e"].map((t) => [t, movs.filter((x) => x.tipo === t)]).filter(([, l]) => l.length);
  // fixação perdida: sacas a fixar que subiram sem contrato novo (divisão no Digisul que não levou a fixação)
  const perdas = (alt.fixacao_perdida ?? []).filter(passa);
  // estoque e compras sem contrapartida: lote que sumiu sem venda baixar, compra que baixou sem lote
  const semG = semContrapartida(alt).filter(passa);
  const cabecalho = `<div class="pos-card-h pos-card-h-linha"><div><h2>${esc(titulo)} · ${esc(rotulo)}</h2>
      ${min ? `<p class="muted">Minimizado · efeito físico <strong>${fmtSinal(Math.round(total))}</strong> sacas${perdas.length || semG.length ? ` · <strong>${perdas.length + semG.length} ${perdas.length + semG.length === 1 ? "alerta" : "alertas"}</strong>` : ""}</p>`
        : `<p class="muted">${modo === "dia" ? "Contratos e lotes que mudaram em relação à última posição do dia anterior, e o efeito na posição física (sacas)."
        : "Contratos e lotes que mudaram em relação à atualização anterior, e o efeito na posição física (sacas)."}</p>`}</div>
      <div class="pos-acoes">${alternar}${min ? "" : `<button type="button" class="btn" id="altAbrir">${alteracoesAbertas ? "Esconder detalhes" : "Ver detalhes"}</button>`}${botaoMinimizar("alt")}</div></div>`;
  if (min) return `<section class="pos-card pos-adm" data-sem-traducao>${cabecalho}</section>`;
  // estoque resumido por qualidade: lotes que entraram, saíram e mudaram
  const porPadrao = new Map();
  for (const x of lotes) {
    const p = porPadrao.get(x.padrao ?? "—") ?? porPadrao.set(x.padrao ?? "—", { entrou: [], saiu: [], mudou: [] }).get(x.padrao ?? "—");
    (x.motivo === "New lot" ? p.entrou : x.motivo === "Lot out" ? p.saiu : p.mudou).push(x);
  }
  const listaLotes = (l) => l.map((x) => `${x.chave} (${fmtN(x.efeito)})`).join(", ");
  const celLotes = (l) => (l.length ? `<td class="num" title="${esc(listaLotes(l))}">${fmtN(soma(l))} <span class="muted">· ${l.length}</span></td>` : `<td class="num"><span class="zero">–</span></td>`);
  const chavesPerdidas = new Set(perdas.flatMap((p) => p.contratos.map((c) => c.chave)));
  const tagPerdida = (k) => (chavesPerdidas.has(k) ? ` <span class="tag tag-critico">Fixação perdida</span>` : "");
  const alertaPerdida = perdas.length ? `<div class="pos-alerta" role="alert" style="margin:4px 0 10px">${icon("alert")}
      <div><strong>Fixação perdida · ${fmtN(Math.round(perdas.reduce((s, p) => s + p.perdida, 0)))} sacas</strong> — as sacas a fixar subiram sem uma operação nova.
        Normalmente é um contrato dividido no Digisul que não levou a fixação. Confira antes de confiar no outright.
        ${perdas.map((p) => `<div style="margin-top:6px"><strong>${esc(p.familia)}</strong> · ${ROT_TIPO_PT[p.tipo]} · ${esc(p.parceiro ?? "—")} · ${esc(p.padrao ?? "—")}
          — a fixar era <strong>${fmtN(p.antes)}</strong>, agora <strong>${fmtN(p.agora)}</strong>${p.sacas_agora > p.sacas_antes ? ` (sacas do contrato ${fmtN(p.sacas_antes)} → ${fmtN(p.sacas_agora)})` : ""}
          ${p.contratos.length ? `<span style="opacity:.85">(${p.contratos.map((c) => `${esc(c.chave)}: ${fmtN(c.antes ?? 0)} → ${fmtN(c.agora ?? 0)}`).join(" · ")})</span>` : ""}</div>`).join("")}
      </div></div>` : "";
  const NOME_SEC = Object.fromEntries(SECOES_ALT);
  const notaPt = (s) => String(s ?? "").replace(/^to deliver /, "a entregar ").replace(/, lots in /, ", lotes que entraram ");
  const alertaSem = semG.length ? `<div class="pos-alerta pos-sem" role="alert" style="margin:4px 0 10px">${icon("alert")}
      <div>${semG.map((g) => {
        const fora = g.sem_contrapartida > 0;
        const conta = `lotes que saíram <strong>${fmtN(Math.round(g.lotes_saiu))}</strong> + compras encerradas sem lote <strong>${fmtN(Math.round(g.compras_sem_lote))}</strong>,
          contra vendas embarcadas <strong>${fmtN(Math.round(g.vendas))}</strong> + lotes novos / ligas <strong>${fmtN(Math.round(g.lotes_novos))}</strong>`;
        return `<div style="margin-bottom:6px"><strong>${fora ? "Café saiu sem destino" : "Embarcado sem origem"} · ${fmtN(Math.round(Math.abs(g.sem_contrapartida)))} sacas</strong>
          <span class="muted">(${esc(NOME_SEC[g.grupo] ?? "Outras")})</span> — ${fora
            ? "café saiu do estoque ou das compras e nenhuma venda baixou para casar"
            : "vendas baixaram (ou apareceram lotes) e nenhum lote ou compra saiu para casar"}: ${conta}.
          ${fora ? "Confira no Digisul para onde foi: embarque não lançado na venda, transferência, liga ou compra encerrada sem a entrada do lote." : "Confira no Digisul qual lote ou compra abasteceu."}
          ${g.itens.length ? `<div class="tabela-wrap" style="margin-top:6px"><table class="tabela tabela-num">
            <thead><tr><th>Tipo</th><th>Lote / contrato</th><th>${fora ? "Compra / fornecedor" : "Contraparte"}</th><th>Qualidade</th><th>Mudança</th><th class="num">Sacas</th></tr></thead>
            <tbody>${g.itens.map((x) => `<tr><td>${ROT_TIPO_PT[x.tipo]}</td><td>${esc(x.chave)}</td><td>${esc(x.parceiro ?? "—")}</td><td>${esc(x.padrao ?? "—")}</td>
              <td class="muted">${esc(notaPt(x.nota))}</td>${celNum(x.sacas, { forte: true })}</tr>`).join("")}</tbody>
          </table></div>${Math.abs(g.itens.reduce((s, x) => s + x.sacas, 0) - Math.abs(g.sem_contrapartida)) >= 1
            ? `<p class="muted" style="margin:4px 0 0">Itens sem um par do mesmo tamanho; as ${fmtN(Math.round(Math.abs(g.sem_contrapartida)))} sacas estão entre eles.</p>` : ""}` : ""}</div>`;
      }).join("")}
      </div></div>` : "";
  return `<section class="pos-card pos-adm" data-sem-traducao>
    ${cabecalho}
    <div class="pos-alt-resumo">
      <span class="pos-alt-total">Efeito físico <strong>${fmtSinal(Math.round(total))}</strong> sacas</span>
      ${porTipo.map(([t, l]) => `<span>${ROT_TIPO_PT[t]}: <strong>${fmtSinal(Math.round(soma(l)))}</strong> <span class="muted">(${l.length})</span></span>`).join("")}
      ${fixs.length ? `<span>Fixações: <strong>${fmtN(fixs.reduce((s, x) => s + (x.antes - x.agora), 0))}</strong> sacas <span class="muted">(${fixs.length})</span></span>` : ""}
      ${!movs.length && !fixs.length ? `<span class="muted">Sem mudanças.</span>` : ""}
    </div>
    ${alertaPerdida}
    ${alertaSem}
    ${resumoAlteracoes(itens)}
    ${alteracoesAbertas && contratos.length ? `<div class="tabela-wrap pos-tabela"><table class="tabela tabela-num">
      <thead><tr><th>Tipo</th><th>Contrato</th><th>Contraparte</th><th>Qualidade</th><th class="num">Antes</th><th class="num">Agora</th><th class="num">Efeito físico</th><th>O que aconteceu</th></tr></thead>
      <tbody>${contratos.map((x) => `<tr><td>${ROT_TIPO_PT[x.tipo]}</td><td>${esc(x.chave)}</td><td>${esc(x.parceiro ?? "—")}</td><td>${esc(x.padrao ?? "—")}</td>
        ${celNum(x.antes)}${celNum(x.agora)}${celNum(x.efeito, { forte: true })}<td>${esc(MOTIVO_PT[x.motivo] ?? x.motivo)}${tagPerdida(x.chave)}</td></tr>`).join("")}</tbody>
    </table></div>` : ""}
    ${alteracoesAbertas && porPadrao.size ? `<div class="tabela-wrap pos-tabela"><table class="tabela tabela-num">
      <thead><tr><th>Estoque por qualidade</th><th class="num">Lotes que entraram</th><th class="num">Lotes que saíram</th><th class="num">Lotes alterados</th><th class="num">Líquido</th></tr></thead>
      <tbody>${[...porPadrao].sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true })).map(([p, g]) => `<tr><td>${esc(p)}</td>
        ${celLotes(g.entrou)}${celLotes(g.saiu)}${celLotes(g.mudou)}${celNum(soma([...g.entrou, ...g.saiu, ...g.mudou]), { forte: true })}</tr>`).join("")}</tbody>
    </table></div><p class="muted pos-nota">Passe o mouse sobre um número para ver os lotes. Mudanças de lote costumam ser rebeneficiamento, ligas, entregas e embarques.</p>` : ""}
    ${alteracoesAbertas && fixs.length ? `<div class="tabela-wrap pos-tabela"><table class="tabela tabela-num">
      <thead><tr><th>Fixação</th><th>Contrato</th><th>Contraparte</th><th>Qualidade</th><th class="num">A fixar antes</th><th class="num">A fixar agora</th><th class="num">Fixado</th></tr></thead>
      <tbody>${fixs.map((x) => `<tr><td>${ROT_TIPO_PT[x.tipo]}</td><td>${esc(x.chave)}${tagPerdida(x.chave)}</td><td>${esc(x.parceiro ?? "—")}</td><td>${esc(x.padrao ?? "—")}</td>
        ${celNum(x.antes)}${celNum(x.agora)}${celNum(x.antes - x.agora, { forte: true })}</tr>`).join("")}</tbody>
    </table></div>` : ""}
  </section>`;
}
// Resumo escrito, por grupo (Exportável / Low Grade / Conilon): contrato novo, entrega
// (casada com os lotes que ela gerou no estoque), embarque, movimentação de lotes e fixações.
const SECOES_ALT = [["EXP", "Exportável"], ["LOW GRADE", "Low Grade"], ["CONILON", "Conilon"], [null, "Outras qualidades"]];
const PALAVRAS_FORA = /^(LTDA|S\.?A\.?|ME|EIRELI|EPP|DE|DA|DO|DAS|DOS|E|EM)$/i;
// nome curto do parceiro: o que vem antes do " - " ou as três primeiras palavras
function nomeCurto(s) {
  if (!s) return "—";
  const base = String(s).includes(" - ") ? String(s).split(" - ")[0] : String(s).split(/\s+/).filter((w) => !PALAVRAS_FORA.test(w)).slice(0, 3).join(" ");
  return base.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}

function resumoAlteracoes(itens) {
  if (!itens.length) return "";
  const soma = (l) => l.reduce((s, x) => s + x.efeito, 0);
  const lotesTxt = (l, max = 6) => l.slice(0, max).map((x) => x.chave).join(", ") + (l.length > max ? ` +${l.length - max}` : "");
  const quem = (x, comSacas) => `<b>${esc(x.chave)}</b> <span class="muted" title="${esc(x.parceiro ?? "")}">(${esc(nomeCurto(x.parceiro))}, ${esc(x.padrao ?? "—")}${comSacas ? `, ${fmtN(comSacas)} sc` : ""})</span>`;
  const ef = (v) => `<strong class="pos-alt-ef">${fmtSinal(Math.round(v))}</strong>`;
  const secoes = [];
  for (const [grupo, nome] of SECOES_ALT) {
    const doGrupo = itens.filter((x) => (x.grupo ?? null) === grupo);
    if (!doGrupo.length) continue;
    const movs = doGrupo.filter((x) => !x.fixacao), fixs = doGrupo.filter((x) => x.fixacao);
    const lotes = movs.filter((x) => x.tipo === "e");
    const usados = new Set();
    const linhas = [];
    for (const x of movs.filter((m) => m.tipo !== "e").sort((a, b) => Math.abs(b.efeito) - Math.abs(a.efeito))) {
      const q = Math.abs(x.agora - x.antes);
      if (x.tipo === "c" && (x.motivo === "Delivery" || x.motivo === "Delivered / closed")) {
        // lotes novos com o contrato desta compra = o café que entrou no estoque com a entrega
        const daEntrega = lotes.filter((l) => l.parceiro === x.chave && l.efeito > 0);
        daEntrega.forEach((l) => usados.add(l));
        const est = soma(daEntrega);
        linhas.push([`${quem(x)} — <span>entrega de ${fmtN(q)} sc</span>${daEntrega.length ? `, <span>${daEntrega.length} lotes novos no estoque</span>` : ""}`,
          daEntrega.length ? `<span class="muted">Compras ${fmtN(x.efeito)} · Estoque ${fmtSinal(Math.round(est))}</span> ${ef(x.efeito + est)}` : `<span class="muted">Compras</span> ${ef(x.efeito)}`]);
        continue;
      }
      const txt = {
        "c|New purchase": "contrato de compra novo", "c|Increase": "aumento",
        "v|New sale": "venda exportação nova", "v|Shipment": "embarque", "v|Shipped / closed": "embarque", "v|Increase": "aumento",
        "i|New sale": "venda interna nova", "i|Delivery": "entrega", "i|Delivered / closed": "entrega", "i|Increase": "aumento",
      }[`${x.tipo}|${x.motivo}`] ?? (MOTIVO_PT[x.motivo] ?? x.motivo).toLowerCase();
      const novo = x.motivo.startsWith("New");
      const conta = { c: "Compras", v: "Vendas exp.", i: "Vendas int." }[x.tipo];
      linhas.push([`${quem(x, novo ? x.agora : null)} — <span>${txt}${novo ? "" : ` de ${fmtN(q)} sc`}</span>`, `<span class="muted">${conta}</span> ${ef(x.efeito)}`]);
    }
    // lotes que sobraram: rebeneficiamentos, ligas, saídas para embarque
    const resto = lotes.filter((l) => !usados.has(l));
    if (resto.length) {
      const entrou = resto.filter((l) => l.efeito > 0), saiu = resto.filter((l) => l.efeito < 0);
      const padroes = [...new Set(resto.map((l) => l.padrao).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
      linhas.push([`<b>Movimentação de lotes</b> <span class="muted">(${esc(padroes.join(", "))})</span> — ${saiu.length ? `<span title="${esc(saiu.map((l) => `${l.chave} (${fmtN(l.efeito)})`).join(", "))}">${saiu.length} lotes saíram ou diminuíram</span> <span class="muted">(${esc(lotesTxt(saiu))})</span>` : ""}${saiu.length && entrou.length ? "; " : ""}${entrou.length ? `<span title="${esc(entrou.map((l) => `${l.chave} (+${fmtN(l.efeito)})`).join(", "))}">${entrou.length} lotes entraram ou aumentaram</span> <span class="muted">(${esc(lotesTxt(entrou))})</span>` : ""}`,
        `<span class="muted">Estoque</span> ${ef(soma(resto))}`]);
    }
    for (const x of fixs) {
      const fixado = x.antes - x.agora;
      const out = (x.tipo === "c" ? 1 : -1) * fixado;
      linhas.push([`${quem(x)} — <span>${fixado > 0 ? `fixou ${fmtN(fixado)} sc` : `${fmtN(-fixado)} sc a mais para fixar`}</span>`, `<span class="muted">Outright</span> ${ef(out)}`]);
    }
    secoes.push(`<div class="pos-alt-secao"><h3>${nome}: ${ef(soma(movs))} <span class="muted">sacas</span></h3>
      <table class="tabela"><thead><tr><th>Movimento</th><th class="num">Efeito</th></tr></thead>
      <tbody>${linhas.map(([m, e]) => `<tr><td>${m}</td><td class="num nowrap">${e}</td></tr>`).join("")}</tbody></table></div>`);
  }
  return `<div class="pos-alt-texto">${secoes.join("")}</div>`;
}

function ligarAlteracoes(alvo, redesenhar) {
  ligarSegmentos(alvo, "segModoAlt", (k) => { modoAlteracoes = k; redesenhar(); });
  $("#altAbrir", alvo)?.addEventListener("click", () => {
    alteracoesAbertas = !alteracoesAbertas;
    try { localStorage.setItem(CHAVE_ALT, alteracoesAbertas ? "1" : "0"); } catch { /* sem armazenamento */ }
    redesenhar();
  });
}
const FILTRO_GRUPO_ALT = { arabica: { especie: "A" }, robusta: { especie: "C" }, exportable: { grupo: "EXP" }, lowgrade: { grupo: "LOW GRADE" } };

// Planilha × API lado a lado (fase em paralelo, antes de desligar o upload diário)
const LINHAS_COMPARACAO = [["purchases", "Purchases"], ["inventory", "Inventory"], ["exp_sales", "Exp sales"], ["int_sales", "Int sales"],
  ["futures", "Futures"], ["net_diff", "Net diff position"], ["net_outright", "Net outright"]];

// cmp: { pl: planilha, ap: API (do dia da tela quando a outra fonte tem esse dia), outraDatas, nomeOutra }
function cardComparacao(grupo, cmp, info, ctx) {
  const { pl, ap } = cmp;
  const total = (c, k) => c?.resumo?.termm?.[grupo]?.total?.[k] ?? null;
  const outraFonte = ctx.oficial === "api" ? "planilha" : "api";
  const datasDiferentes = pl && ap && pl.data_ref !== ap.data_ref;
  // dia mais recente que as duas fontes têm: é o que dá para comparar escolhendo no topo
  const comum = (ctx.datas ?? []).find((d) => cmp.outraDatas.includes(d));
  return `<section class="pos-card">
    <div class="pos-card-h"><h2>Spreadsheet × Digisul API · ${NOME_GRUPO[grupo]}</h2>
      <p class="muted">Compares both sources on the date chosen at the top (the API keeps its last update of each day).</p></div>
    ${datasDiferentes ? `<p class="pos-nota pos-cmp-aviso">${icon("alert")} <span>Different dates: spreadsheet of <strong>${esc(fmtData(pl.data_ref))}</strong>, API of <strong>${esc(fmtData(ap.data_ref))}</strong> —
      the difference includes everything that changed in Digisul in between.
      ${comum ? `Pick <strong>${esc(fmtData(comum))}</strong> at the top to compare the same day.` : `${esc(NOME_FONTE[cmp.nomeOutra])} has no version for ${esc(fmtData(ctx.fonte === "api" ? ap.data_ref : pl.data_ref))}.`}</span></p>` : ""}
    ${pl && ap ? `<div class="tabela-wrap"><table class="tabela tabela-num">
      <thead><tr><th></th><th>Spreadsheet <span class="muted">${esc(fmtData(pl.data_ref))} · uploaded ${esc(dataHoraBR(pl.created_at))}</span></th>
        <th>Digisul API <span class="muted">${esc(fmtData(ap.data_ref))} · updated ${esc(dataHoraBR(ap.created_at))}</span></th><th>Difference</th></tr></thead>
      <tbody>${LINHAS_COMPARACAO.map(([k, rot]) => {
        const a = total(pl, k), b = total(ap, k);
        return `<tr><td>${rot}</td>${celNum(a)}${celNum(b)}${celNum(a != null && b != null ? arred(b - a) : null)}</tr>`;
      }).join("")}</tbody>
    </table></div>`
      : `<p class="muted">${ap ? "No spreadsheet uploaded yet." : "No Digisul update yet — click “Update now”."}</p>`}
    <p class="muted pos-nota">${info
      ? `Formulas and futures (${fmtN(info.futuros)} trades) from ${esc(info.nome_arquivo ?? "—")}, uploaded ${esc(tempoRelativo(info.atualizado_em))}${info.enviado_por ? ` by ${esc(info.enviado_por)}` : ""}.`
      : "The spreadsheet formulas and futures have not been saved yet — upload the full spreadsheet once."}</p>
    <p class="muted pos-nota">Official source: <strong>${NOME_FONTE[ctx.oficial]}</strong> · Dashboard Sales and Physical Position always use the Digisul API.</p>
    ${ctx.admin ? `<div><button type="button" class="btn" id="posOficial">${icon("check")}<span>Make ${NOME_FONTE[outraFonte]} the official source</span></button></div>` : ""}
  </section>`;
}

function trocarFonteOficial(ctx) {
  const nova = ctx.oficial === "api" ? "planilha" : "api";
  modal({
    titulo: "Official Position source",
    botao: `Use ${NOME_FONTE[nova]}`,
    corpo: `<p>Everyone will see the Position from <strong>${NOME_FONTE[nova]}</strong> (Dashboard Sales and Physical Position stay on the Digisul API)${nova === "api"
      ? ", updated every 2 hours on business days. Keep uploading the spreadsheet (or just the OpenFutures sheet) when futures change."
      : ". The views will only change when the spreadsheet is uploaded."}</p>`,
    async onSubmit() {
      await ctx.api.definirFontePosition(nova);
      guardarFonteVista(nova);
      toast(`Official source: ${NOME_FONTE[nova]}.`);
      ctx.recarregar();
    },
  });
}

// Colunas da TermM. Compras e vendas abrem o detalhamento (as colunas vermelhas da
// planilha: fixado e PTBF); fechadas mostram só o total. Estado lembrado no navegador.
const GRUPOS_TERMM = [
  { k: "purchases", rot: "Purchases", det: [["purchases_fixed", "Fixed"], ["purchases_ptbf", "PTBF"]] },
  { k: "sales", rot: "Sales", det: [["exp_sales", "Exp sales"], ["exp_fixed", "Fixed"], ["exp_ptbf", "PTBF"],
    ["int_sales", "Int sales"], ["int_fixed", "Fixed"], ["int_ptbf", "PTBF"]] },
];
const CHAVE_TERMM = "bi-termm-abertos";
const abertosTermM = new Set((() => { try { return JSON.parse(localStorage.getItem(CHAVE_TERMM)) ?? []; } catch { return []; } })());
const guardarAbertosTermM = () => { try { localStorage.setItem(CHAVE_TERMM, JSON.stringify([...abertosTermM])); } catch { /* sem armazenamento */ } };
// colunas na ordem da planilha: [chave, rótulo, é detalhe?]
function colunasTermM() {
  const g = (k) => GRUPOS_TERMM.find((x) => x.k === k);
  const grupo = (k) => [[k, "Total", false], ...(abertosTermM.has(k) ? g(k).det.map(([c, r]) => [c, r, true]) : [])];
  return [["cash", "Cash", false], ...grupo("purchases"), ["inventory", "Inventory", false], ...grupo("sales"),
    ["futures", "Total", false], ["futures_ptbf", "PTBF", false], ["switch_exp", "Switch exp.", false]];
}

function cabecalhoTermM() {
  const botao = (k) => {
    const aberto = abertosTermM.has(k), x = GRUPOS_TERMM.find((g) => g.k === k);
    return `<th colspan="${aberto ? x.det.length + 1 : 1}" class="pbi-grupo"><button type="button" data-abrir="${k}" aria-expanded="${aberto}"
      title="${aberto ? "Collapse" : "Expand"}">${aberto ? "⊟" : "⊞"}</button> ${x.rot}</th>`;
  };
  const sub = colunasTermM().filter(([k]) => k !== "cash" && k !== "inventory" && k !== "switch_exp")
    .map(([, rot, det]) => `<th class="${det ? "det" : ""}">${rot}</th>`).join("");
  return `<tr><th rowspan="2">Term month</th><th rowspan="2">Cash</th>${botao("purchases")}<th rowspan="2">Inventory</th>${botao("sales")}
      <th colspan="2">Futures</th><th rowspan="2">Switch exp.</th><th rowspan="2">Net diff position</th><th rowspan="2">Net outright</th></tr>
    <tr>${sub}</tr>`;
}

// cada número abre o que o compõe (data-col = coluna da TermM, data-mes = mês ou "T" no total)
function linhaTermM(rotulo, m, total = false) {
  const tag = total ? "th" : "td";
  const mes = total ? "T" : m.mes;
  const cel = (k, forte) => celNum(m[k], { forte }).replace("<td ", `<td data-col="${k}" data-mes="${mes}" `).replace('class="num', 'class="num pos-cel');
  return `<tr class="${total ? "total" : ""}"><${tag} scope="row">${esc(rotulo)}</${tag}>${colunasTermM()
    .map(([k]) => cel(k, total)).join("")}${cel("net_diff", true)}${cel("net_outright", true)}</tr>`;
}

// ---------------------------------------------------------------- composição de um número do Overview
const ROT_COL_TERMM = {
  cash: "Cash", purchases: "Purchases", purchases_fixed: "Purchases · Fixed", purchases_ptbf: "Purchases · PTBF", inventory: "Inventory",
  sales: "Sales", exp_sales: "Exp sales", exp_fixed: "Exp sales · Fixed", exp_ptbf: "Exp sales · PTBF", int_sales: "Int sales",
  int_fixed: "Int sales · Fixed", int_ptbf: "Int sales · PTBF", futures: "Futures", futures_ptbf: "Futures · PTBF",
  switch_exp: "Switch exp.", net_diff: "Net diff position", net_outright: "Net outright",
};
const TIPOS_TERMM = [["c", "Purchases", "Contract", "Supplier"], ["v", "Export sales", "Contract", "Importer"], ["i", "Domestic sales", "Contract", "Client"],
  ["e", "Inventory", "Lot", "Warehouse"], ["f", "Futures", "Trade", "Details"]];
let composicaoTermMCache = null;

// clique num número quando a tela não tem os contratos dele
function avisoSemContratos(ctx) {
  toast(tr(!ctx.semCopiaPub ? "The contracts behind each number are only kept for the latest Position."
    : ctx.ve ? "The contracts of this published Position were not saved. Publish the day again to see them."
    : "The contracts behind each number are not available for this published Position yet."), "erro");
}

async function abrirComposicaoTermM(ctx, grupo, col, mes, valor) {
  if (ctx.historico) { avisoSemContratos(ctx); return; }
  try {
    composicaoTermMCache ??= ctx.api.positionDetalhe(["termm_itens"]).then((d) => d.termm_itens ?? null);
    const ti = await composicaoTermMCache;
    // gravada encadeada ({ atual, anterior }) ou só a composição (atualização sem a versão anterior)
    const atual = ti?.atual ?? (ti?.arabica || ti?.robusta ? ti : null);
    if (!atual?.[grupo]) throw new Error("Upload the Position again (or update from Digisul) to see what makes up each number.");
    const j = COLS_TERMM.indexOf(col);
    // linhas da célula numa versão: Map "tipo|chave" → { tipo, chave, parceiro, v }, e em que meses a chave aparece na coluna
    const daVersao = (versao) => {
      const b = versao?.[grupo];
      if (!b) return null;
      // mês que não existe nesta versão: célula vazia (-2 não casa com nenhum item)
      const mi = mes === "T" ? -1 : b.meses.includes(mes) ? b.meses.indexOf(mes) : -2;
      const celula = new Map(), outros = new Map();
      for (const [c, m, id, v] of b.itens) {
        if (c !== j) continue;
        const [tipo, chave, parceiro] = b.ids[id];
        const k = `${tipo}|${chave}`;
        if (m === mi) {
          const l = celula.get(k) ?? celula.set(k, { tipo, chave, parceiro, v: 0 }).get(k);
          l.v += v;
        } else if (m >= 0) (outros.get(k) ?? outros.set(k, new Set()).get(k)).add(b.meses[m]);
      }
      return { celula, outros };
    };
    const agora = daVersao(atual), antes = daVersao(ti?.anterior);
    const linhas = [...agora.celula.values()].filter((l) => Math.abs(l.v) >= 0.005);
    const totalLinhas = linhas.reduce((s, l) => s + l.v, 0);

    // o que mudou desde a versão anterior
    let mudancas = null;
    if (antes) {
      mudancas = [];
      for (const k of new Set([...agora.celula.keys(), ...antes.celula.keys()])) {
        const a = agora.celula.get(k), b = antes.celula.get(k), x = a ?? b;
        const va = a?.v ?? 0, vb = b?.v ?? 0;
        if (Math.abs(va - vb) < 0.5) continue;
        const mesesTxt = (s) => [...(s ?? [])].sort().map((m) => fmtMes(m)).join(", ");
        const motivo = !b ? (antes.outros.has(k) ? `Moved from ${mesesTxt(antes.outros.get(k))}` : "New")
          : !a ? (agora.outros.has(k) ? `Moved to ${mesesTxt(agora.outros.get(k))}` : "Removed")
          : Math.abs(va) > Math.abs(vb) ? "Increased" : "Reduced";
        mudancas.push({ ...x, antes: vb, agora: va, delta: va - vb, motivo });
      }
      // contrato desmembrado: BRC-0003/26 sai e entram BRC-0003/26A, BRC-0003/26B…
      for (const x of mudancas.filter((y) => y.motivo === "Removed")) {
        const filhos = mudancas.filter((y) => y.motivo === "New" && y.tipo === x.tipo && String(y.chave ?? "").startsWith(String(x.chave)) && y.chave !== x.chave);
        if (!filhos.length) continue;
        x.motivo = `Split into ${filhos.map((y) => y.chave).join(", ")}`;
        filhos.forEach((y) => { y.motivo = `Split from ${x.chave}`; });
      }
      mudancas.sort((p, q) => Math.abs(q.delta) - Math.abs(p.delta));
    }
    const rotMes = mes === "T" ? "Total" : fmtMes(mes);
    const tipoDe = (t) => TIPOS_TERMM.find(([k]) => k === t);
    const secoes = TIPOS_TERMM.map(([t, rot, rc, rp]) => ({ t, rot, rc, rp, l: linhas.filter((x) => x.tipo === t).sort((p, q) => Math.abs(q.v) - Math.abs(p.v)) }))
      .filter((s) => s.l.length);
    const soma = (l, k = "v") => l.reduce((s, x) => s + x[k], 0);

    modal({
      titulo: `${NOME_GRUPO[grupo]} · ${ROT_COL_TERMM[col]} · ${rotMes}`,
      largura: "modal-xl",
      corpo: `<p><span>Value</span>: <strong class="pos-alt-ef">${fmtN(valor ?? 0)}</strong> <span>bags</span></p>
        <div class="pos-alt-resumo">${secoes.map((s) => `<span>${esc(tr(s.rot))}: <strong class="pos-alt-ef">${fmtN(Math.round(soma(s.l)))}</strong> <span class="muted">(${s.l.length})</span></span>`).join("")}</div>
        ${valor != null && Math.abs(totalLinhas - valor) > 1
          ? `<p class="muted pos-nota">${icon("info")} Sum of the lines: ${fmtN(Math.round(totalLinhas))} bags — the rest comes from fixed values typed in the spreadsheet.</p>` : ""}
        ${mudancas === null
          ? `<p class="muted pos-nota">${icon("info")} The comparison with the previous update appears from the next update onwards.</p>`
          : `<h3 class="pos-comp-h">What changed since the last update <span class="muted">· ${esc(ti.anterior_em ? dataHoraBR(ti.anterior_em) : "previous version")}</span></h3>
            ${mudancas.length ? `<div class="pos-alt-resumo"><span>Change in this number: <strong class="pos-alt-ef">${fmtSinal(Math.round(soma(mudancas, "delta")))}</strong> bags</span>
              ${["New", "Removed", "Moved", "Split", "Increased", "Reduced"].map((m) => { const l = mudancas.filter((x) => x.motivo.startsWith(m)); return l.length ? `<span>${tr(m)}: <strong>${l.length}</strong></span>` : ""; }).join("")}</div>
              <div class="tabela-wrap"><table class="tabela tabela-num">
                <thead><tr><th>Type</th><th>Contract / lot</th><th>Counterparty</th><th class="num">Before</th><th class="num">Now</th><th class="num">Change</th><th>What happened</th></tr></thead>
                <tbody>${mudancas.map((x) => `<tr><td>${esc(tr(tipoDe(x.tipo)?.[1] ?? x.tipo))}</td><td>${esc(x.chave ?? "—")}</td>
                  <td title="${esc(x.parceiro ?? "")}">${esc(x.tipo === "f" ? (x.parceiro ?? "—") : nomeCurto(x.parceiro))}</td>
                  ${celNum(x.antes)}${celNum(x.agora)}${celNum(x.delta, { forte: true })}<td>${esc(x.motivo)}</td></tr>`).join("")}</tbody>
              </table></div>`
              : `<p class="muted">No changes in this number since the last update.</p>`}`}
        ${secoes.map((s) => `<h3 class="pos-comp-h">${esc(tr(s.rot))} <span class="muted">· ${s.l.length} · ${fmtN(Math.round(soma(s.l)))} bags</span></h3>
          <div class="tabela-wrap"><table class="tabela tabela-num">
            <thead><tr><th>${s.rc}</th><th>${s.rp}</th><th class="num">Bags</th></tr></thead>
            <tbody>${s.l.map((l) => `<tr><td>${esc(l.chave ?? "—")}</td><td>${esc(l.parceiro ?? "—")}</td>${celNum(l.v)}</tr>`).join("")}</tbody>
          </table></div>`).join("") || `<p class="muted">No contracts, lots or futures in this number.</p>`}`,
    });
    const m = $$(".modal").at(-1);
    if (m) { m.classList.add("pos"); marcarNegativos(m); }
  } catch (e) {
    composicaoTermMCache = null;
    toast(e.message, "erro");
  }
}

// ---------------------------------------------------------------- Physical
// Matriz "posição líquida acumulada por padrão" no layout do Power BI: grupos de
// qualidade recolhíveis (FC, GC, Grinders, LG), totais por grupo e a segmentação
// dos componentes (vendas internas, vendas de exportação, estoque, compras).
const COMPS_FISICA = [["domestic_sales", "Domestic sales"], ["exp_sales", "Export sales"], ["inventory", "Inventory"], ["purchases", "Purchases"]];
const SINAL_COMP = { inventory: "+", purchases: "+", exp_sales: "–", domestic_sales: "–" };
const NOME_COMP = { inventory: "Inventory", purchases: "Purchases", exp_sales: "Export Sales", domestic_sales: "Domestic Sales" };
const MESES_LONGOS = Array.from({ length: 12 }, (_, i) => new Date(2000, i, 1).toLocaleString(LOCALE, { month: "long" }).toUpperCase());
const mesLongo = (iso) => `${MESES_LONGOS[Number(iso.slice(5, 7)) - 1]}-${iso.slice(2, 4)}`;
// número como no Power BI: negativo entre parênteses, zero vazio
const numPbi = (v) => (Math.abs(v) < 0.5 ? "" : fmtN(v));

// grupos a partir do cabeçalho da planilha: qualidades seguidas do nome do grupo (… BC3, FC, BC4 …)
function gruposDaPlanilha(colunas, temQualidade) {
  const grupos = [];
  let atual = [];
  for (const c of colunas) {
    if (norm(c) === "TOTAL") break;
    if (temQualidade(c)) atual.push(c);
    else { grupos.push({ nome: c, qualidades: atual }); atual = []; }
  }
  if (atual.length) grupos.push({ nome: "Other", qualidades: atual });
  return grupos;
}

// Números da matriz de uma espécie com os filtros da tela (componentes, período, grupos);
// usado pela tela e pela imagem (que leva as duas espécies). null = sem dados por padrão.
function dadosMatriz(f, estado, especie = estado.especie) {
  const conilon = especie === "conilon";
  // Arábica: componentes da planilha (ou a matriz pronta, em dados antigos); Conilon: calculado das abas base
  const comp = conilon ? f.conilon : f.componentes;
  const q = conilon ? null : f.qualidades;
  if (!comp && !q) return null;
  // componentes ligados (nenhum = todos, como no Power BI)
  const ligados = estado.comps.size ? COMPS_FISICA.map(([k]) => k).filter((k) => estado.comps.has(k)) : COMPS_FISICA.map(([k]) => k);
  const meses = comp ? comp.meses : q.com.map((l) => l.mes);
  // acumulado mês a mês de cada qualidade
  const acumulado = {};
  if (comp) {
    for (const [nome, v] of Object.entries(comp.q)) {
      let s = 0;
      acumulado[nome] = meses.map((_, i) => (s += ligados.reduce((t, k) => t + (v[k][i] ?? 0), 0)));
    }
  } else {
    // dados antigos: só a matriz pronta da planilha (todos os componentes)
    q.colunas.forEach((c, j) => { acumulado[c] = q.com.map((l) => l.v[j]); });
  }
  // colunas: as da planilha (Arábica) ou os padrões do Conilon num grupo só
  const colunas = q?.colunas ?? [...Object.keys(acumulado).sort((a, b) => a.localeCompare(b, "en", { numeric: true })), "CONILON", "TOTAL"];
  const temQualidade = (c) => c in acumulado && (!comp || c in comp.q);
  const grupos = gruposDaPlanilha(colunas, temQualidade)
    .map((g) => ({ ...g, qualidades: g.qualidades.filter((c) => acumulado[c].some((v) => Math.abs(v) >= 0.5)) }))
    .filter((g) => g.qualidades.length);
  const totGrupo = (g, i) => g.qualidades.reduce((s, c) => s + acumulado[c][i], 0);
  // período escolhido (os meses anteriores continuam no acumulado); padrão: do mês da posição até o fim
  const ym = meses.map((m) => m.slice(0, 7));
  let de = estado.de && ym.includes(estado.de) ? estado.de : ym.find((m) => m >= estado.mesRef) ?? ym[0];
  let ate = estado.ate && ym.includes(estado.ate) ? estado.ate : ym.at(-1);
  if (de > ate) [de, ate] = [ate, de];
  return { conilon, comp, q, ligados, meses, acumulado, grupos, totGrupo, ym, de, ate };
}
// "Inventory + Purchases – Export Sales – Domestic Sales", conforme os componentes ligados
const formulaComps = (ligados) => Object.keys(NOME_COMP).filter((k) => ligados.includes(k))
  .map((k, i) => `${i === 0 && SINAL_COMP[k] === "+" ? "" : ` ${SINAL_COMP[k]} `}${tr(NOME_COMP[k])}`).join("").trim();

// ── Long/short por peneira ────────────────────────────────────────────────────────────────
// Cada contrato/lote da matriz por padrão (fisica_itens) é dividido pelas peneiras do Digisul:
// compra "17/18-22.00%,13/16-58.00%,CATADO-20.00%" → 22% no 17/18, 58% no 13/16, 20% no catado;
// lote "14/16(100.00%)" → tudo no 14/16; venda "17/18" → tudo no 17/18. Os percentuais valem sobre
// o saldo em aberto (o que já foi entregue virou lote, com as peneiras dele). O total bate com a
// matriz por padrão. Para mudar uma peneira de grupo, é só mexer nas listas abaixo.
const GRUPOS_PENEIRA = [
  ["LTGB", "Graúdo (17/18 e 16 UP)", ["17/18", "15/18", "16/18", "16 UP", "17", "18", "19", "17 UP", "18 UP", "19 UP"]],
  ["MTGB", "Médio (13 a 16)", ["13/16", "13/14", "13/15", "13/18", "14/16", "15/16", "15 UP", "14 UP", "13", "14", "15", "16",
    "13 AC", "13 ABAIXO", "12 UP", "12"]],
  // moka é grupo próprio (não é low grade): tudo que foi comprado como moka (MOKA 10, MOKA 9/11, 15/16 MOKA…)
  ["MOKA", "Moka (todas as mokas)", ["*MOKA*"]],
  ["LOW GRADE", "Low grade (consumo, grinders, resíduos)", ["CONSUMO*", "GRINDERS*", "*DEF*", "FUNDO", "RESIDUO", "VENTO", "ESCOLHA", "PEDRA", "CATADO"]],
];
// a moka vem antes dos outros grupos: "15/16 MOKA" é moka, não médio
const ORDEM_REGRAS_PENEIRA = ["MOKA", "LTGB", "MTGB", "LOW GRADE"];
// decididas aqui, fora da medida DAX original: confirmar
const PENEIRA_A_CONFIRMAR = new Set(["12 UP", "12", "CATADO", "*DEF*"]);
const SEM_CLASSE = "UNCLASSIFIED";
const normPeneira = (s) => String(s ?? "").toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
const casaRegra = (nome, regra) => (regra.startsWith("*") && regra.endsWith("*") ? nome.includes(regra.slice(1, -1))
  : regra.endsWith("*") ? nome.startsWith(regra.slice(0, -1)) : nome === regra);
function regraDaPeneira(nome) {
  for (const g of ORDEM_REGRAS_PENEIRA) {
    const regras = GRUPOS_PENEIRA.find(([k]) => k === g)?.[2] ?? [];
    const r = regras.find((x) => casaRegra(nome, x));
    if (r) return [g, r];
  }
  return [SEM_CLASSE, null];
}
// "17/18-22.00%,13/16-58.00%" · "14/16(100.00%)" · "17/18" → [{ nome, pct }] somando 1
function partesPeneira(s) {
  if (!s || !String(s).trim()) return [{ nome: "NO SCREEN", pct: 1, bruto: null }];
  const partes = String(s).split(",").map((p) => {
    const m = p.match(/([\d.]+)\s*%/);
    return { nome: normPeneira(p.replace(/\(?\s*-?\s*[\d.]+\s*%\s*\)?\s*$/, "").replace(/-\s*$/, "")), pct: m ? Number(m[1]) / 100 : null };
  }).filter((p) => p.nome);
  if (!partes.length) return [{ nome: "NO SCREEN", pct: 1, bruto: s }];
  const soma = partes.reduce((t, p) => t + (p.pct ?? 0), 0);
  // sem percentual (uma peneira só) ou percentuais que não fecham 100%: divide na proporção
  const fecha = Math.abs(soma - 1) < 0.005;
  return partes.map((p) => ({ nome: p.nome, pct: soma > 0 ? (p.pct ?? 0) / soma : 1 / partes.length, bruto: s, ajustado: !fecha && partes.length > 1 }));
}
// mesmo formato de dadosMatriz, com as peneiras como colunas e LTGB/MTGB/Low Grade como grupos
// classificação de cada padrão como na matriz por padrão (FC, GC, GRINDERS, LG…), pela ordem das colunas da planilha
function classeDoPadrao(f, especie) {
  const conilon = especie === "conilon";
  const comp = conilon ? f.conilon : f.componentes;
  const mapa = new Map();
  const colunas = conilon ? null : f.qualidades?.colunas;
  if (colunas && comp?.q) {
    for (const g of gruposDaPlanilha(colunas, (c) => c in comp.q)) for (const q of g.qualidades) mapa.set(q, g.nome);
  }
  return mapa;
}
function dadosPeneira(fi, peneiras, estado, classes = new Map()) {
  const dados = fi?.[estado.especie === "conilon" ? "conilon" : "arabica"];
  if (!dados?.meses) return null;
  const ligados = estado.comps.size ? COMPS_FISICA.map(([k]) => k).filter((k) => estado.comps.has(k)) : COMPS_FISICA.map(([k]) => k);
  const comps = new Set(ligados.map((k) => COMPONENTES_FIS.indexOf(k)));
  const meses = dados.meses;
  const fluxo = {}, grupoDe = {}, regraDe = {}, porCol = {}, ajustados = new Map();
  // filtro de classificação (FC, GC, GRINDERS, LG): as que existem na espécie, na ordem da matriz por padrão
  const classeDe = (p) => classes.get(p) ?? "Other";
  const presentes = new Set(dados.itens.map((x) => classeDe(x[0])));
  const classesLista = [...new Set([...classes.values(), "Other"])].filter((c) => presentes.has(c));
  const classe = classesLista.length > 1 && classesLista.includes(estado.classePen) ? estado.classePen : "";
  // filtro de padrão (BC): os padrões da classificação escolhida; um que não existe aqui vale como "todos"
  const padroes = [...new Set(dados.itens.filter((x) => !classe || classeDe(x[0]) === classe).map((x) => x[0]))]
    .sort((a, b) => String(a).localeCompare(String(b), "en", { numeric: true }));
  const padrao = padroes.includes(estado.padraoPen) ? estado.padraoPen : "";
  for (const x of dados.itens) {
    if (!comps.has(x[1])) continue;
    if (classe && classeDe(x[0]) !== classe) continue;
    if (padrao && x[0] !== padrao) continue;
    const bruto = peneiras[x[3]]?.get(x[4]) ?? null;
    for (const p of partesPeneira(bruto)) {
      const col = p.nome;
      if (!(col in fluxo)) { fluxo[col] = meses.map(() => 0); [grupoDe[col], regraDe[col]] = col === "NO SCREEN" ? [SEM_CLASSE, null] : regraDaPeneira(col); porCol[col] = []; }
      const v = x[6] * p.pct;
      fluxo[col][x[2]] += v;
      porCol[col].push({ c: x[1], i: x[2], tipo: x[3], chave: x[4], parceiro: x[5], padrao: x[0], pct: p.pct, bruto, v });
      if (p.ajustado) ajustados.set(x[4], bruto);
    }
  }
  const acumulado = {};
  for (const [col, v] of Object.entries(fluxo)) { let s = 0; acumulado[col] = v.map((y) => (s += y)); }
  const ordem = (a, b) => a.localeCompare(b, "en", { numeric: true });
  const todasPeneiras = [...GRUPOS_PENEIRA.map(([g]) => g), SEM_CLASSE].map((g) => ({
    nome: g, qualidades: Object.keys(acumulado).filter((c) => grupoDe[c] === g && acumulado[c].some((v) => Math.abs(v) >= 0.5)).sort(ordem),
  })).filter((g) => g.qualidades.length);
  // filtro de peneiras (várias): nenhuma marcada = todas, como o segmentador do Power BI;
  // marcadas que não existem com os outros filtros são ignoradas (e, se nenhuma sobrar, vale todas)
  const existentes = new Set(todasPeneiras.flatMap((g) => g.qualidades));
  const peneirasSel = new Set([...(estado.peneirasSel ?? [])].filter((c) => existentes.has(c)));
  const grupos = peneirasSel.size
    ? todasPeneiras.map((g) => ({ ...g, qualidades: g.qualidades.filter((c) => peneirasSel.has(c)) })).filter((g) => g.qualidades.length)
    : todasPeneiras;
  const totGrupo = (g, i) => g.qualidades.reduce((s, c) => s + acumulado[c][i], 0);
  const ym = meses.map((m) => m.slice(0, 7));
  let de = estado.de && ym.includes(estado.de) ? estado.de : ym.find((m) => m >= estado.mesRef) ?? ym[0];
  let ate = estado.ate && ym.includes(estado.ate) ? estado.ate : ym.at(-1);
  if (de > ate) [de, ate] = [ate, de];
  return { conilon: estado.especie === "conilon", comp: true, ligados, meses, acumulado, grupos, totGrupo, ym, de, ate, porCol, grupoDe, regraDe, ajustados, padroes, padrao, classes: classesLista.length > 1 ? classesLista : [], classe, todasPeneiras, peneirasSel };
}
// legenda: que peneiras entraram em cada grupo (e as regras), para conferir e mudar rápido
function legendaPeneiras(d) {
  if (!d) return "";
  const ult = d.meses.length - 1;
  const presentes = (g) => Object.keys(d.acumulado).filter((c) => d.grupoDe[c] === g)
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .map((c) => `<span class="tag" title="Regra: ${esc(d.regraDe[c] ?? "nenhuma")} · acumulado no último mês: ${fmtN(Math.round(d.acumulado[c][ult]))} sacas">${esc(c)}${PENEIRA_A_CONFIRMAR.has(d.regraDe[c]) ? " *" : ""}</span>`).join(" ");
  const regras = (l) => l.map((r) => `${esc(r.replace(/^\*(.+)\*$/, "contém $1").replace(/^(.+)\*$/, "$1…"))}${PENEIRA_A_CONFIRMAR.has(r) ? " *" : ""}`).join(", ");
  const sem = Object.keys(d.acumulado).filter((c) => d.grupoDe[c] === SEM_CLASSE);
  return `<section class="pos-card pos-adm" data-sem-traducao>
    <div class="pos-card-h"><h2>Como as peneiras foram agrupadas</h2>
      <p class="muted">Cada contrato e lote é dividido pelos percentuais de peneira do Digisul (ex.: compra 17/18 22% · 13/16 58% · catado 20%), sobre o saldo em aberto. As vendas têm uma peneira só e entram inteiras.</p></div>
    <div class="tabela-wrap"><table class="tabela">
      <thead><tr><th>Grupo</th><th>Peneiras nesta posição</th><th>Regra (o que entra no grupo)</th></tr></thead>
      <tbody>${GRUPOS_PENEIRA.map(([g, rot, l]) => `<tr><td><strong>${esc(g)}</strong><br><span class="muted">${esc(rot)}</span></td><td>${presentes(g) || `<span class="muted">—</span>`}</td><td class="muted">${regras(l)}</td></tr>`).join("")}
        ${sem.length ? `<tr><td><strong>Sem classificação</strong></td><td>${presentes(SEM_CLASSE)}</td><td class="muted">Peneira que não está em nenhuma regra: diga em qual grupo entra.</td></tr>` : ""}</tbody>
    </table></div>
    <p class="muted pos-nota">* Decidido no portal, fora da medida DAX original: confirmar. Passe o mouse numa peneira para ver a regra e o saldo.
      ${d.ajustados.size ? `${fmtN(d.ajustados.size)} ${d.ajustados.size === 1 ? "contrato tem" : "contratos têm"} percentuais que não somam 100% no Digisul; a divisão foi feita na proporção (${esc([...d.ajustados.keys()].slice(0, 5).join(", "))}${d.ajustados.size > 5 ? "…" : ""}).` : ""}</p>
  </section>`;
}
// contratos e lotes de uma célula da matriz por peneira, com a parte de cada um
function abrirComposicaoPeneira(d, { rotulo, qualidades, i, mes, valor }, clientes = new Map()) {
  const linhas = qualidades.flatMap((col) => (d.porCol[col] ?? []).filter((e) => e.i <= i).map((e) => ({ ...e, col })));
  const secoes = [0, 1, 2, 3].map((c) => {
    const por = new Map();
    for (const e of linhas.filter((y) => y.c === c)) {
      const k = `${e.chave}|${e.col}`;
      const l = por.get(k) ?? por.set(k, { ...e, meses: new Set(), v: 0 }).get(k);
      l.meses.add(e.i); l.v += e.v;
    }
    const todas = [...por.values()].filter((l) => Math.abs(l.v) >= 0.005);
    const ls = todas.filter((l) => Math.abs(l.v) >= 0.5).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
    // sobras de menos de meia saca numa linha só, para a soma continuar batendo com a célula
    const miudos = todas.filter((l) => Math.abs(l.v) < 0.5), vMiudos = miudos.reduce((t, l) => t + l.v, 0);
    if (miudos.length && Math.abs(vMiudos) >= 0.005) ls.push({ ...miudos[0], chave: `${miudos.length} × < ½`, parceiro: "Leftovers under half a bag", padrao: "", bruto: null, pct: NaN, col: "", sobra: true, meses: new Set(miudos.flatMap((l) => [...l.meses])), v: vMiudos });
    return { c, ls, total: ls.reduce((s, l) => s + l.v, 0) };
  }).filter((s) => s.ls.length);
  const variasCols = qualidades.length > 1;
  modal({
    titulo: `${rotulo} · ${mesLongo(mes)}`,
    largura: "modal-xl",
    corpo: `<div><p><span>Accumulated position up to</span> <b>${esc(mesLongo(mes))}</b>: <strong class="pos-alt-ef">${esc(valor)}</strong> <span>bags</span></p>
      <div class="pos-alt-resumo">${secoes.map((s) => `<span>${esc(tr(ROT_COMP_FIS[s.c]))}: <strong class="pos-alt-ef">${fmtN(Math.round(s.total))}</strong></span>`).join("")}${secoes.length > 1 ? `<span class="muted">Click + to open each section.</span>` : ""}</div>
      ${barraSoMes(`Show only ${mesLongo(mes)}`, "Highlighted rows fall in this month; faded rows are from earlier months and count in the accumulated position.")}
      ${secoes.map((s) => `<details class="fut-hist"${secoes.length === 1 ? " open" : ""}${s.ls.some((l) => l.meses.has(i)) ? "" : " data-sem-mes"}><summary class="pos-comp-h">${tr(ROT_COMP_FIS[s.c])} <span class="muted">· ${s.ls.length} · ${fmtN(Math.round(s.total))} bags · this month: ${s.ls.filter((l) => l.meses.has(i)).length} · ${fmtN(Math.round(somaDoMes(s.ls, i)))} bags</span></summary>
        <div class="tabela-wrap"><table class="tabela tabela-num">
          <thead><tr><th>${ROT_ID_FIS[s.ls[0].tipo][0]}</th><th>${ROT_ID_FIS[s.ls[0].tipo][1]}</th>${s.ls[0].tipo === "v" ? "<th>End client</th>" : ""}<th>Quality</th>${variasCols ? "<th>Screen</th>" : ""}<th>Screens in Digisul</th><th class="num">Share</th>${s.c ? "<th>Month</th>" : ""}<th class="num">Bags</th></tr></thead>
          <tbody>${s.ls.map((l) => `<tr${attrLinhaMes(l, i)}><td>${esc(l.chave ?? "—")}</td><td style="white-space:normal;min-width:150px;max-width:260px">${esc(l.parceiro ?? "—")}</td>${l.tipo === "v" ? `<td style="white-space:normal;max-width:160px">${esc(clientes.get(l.chave) ?? "—")}</td>` : ""}<td>${esc(l.padrao || "—")}</td>${variasCols ? `<td>${esc(l.col || "—")}</td>` : ""}
            <td class="pos-peneira" style="min-width:170px">${esc(fmtPeneira(l.bruto))}</td><td class="num">${Number.isFinite(l.pct) ? `${Math.round(l.pct * 1000) / 10}%` : "—"}</td>
            ${s.c ? `<td>${esc([...l.meses].sort((a, b) => a - b).map((m) => mesLongo(d.meses[m])).join(", "))}</td>` : ""}${l.sobra ? `<td class="num">${(Math.round(l.v * 10) / 10).toLocaleString(LOCALE)}</td>` : celNum(l.v, { forte: true })}</tr>`).join("")}</tbody>
        </table></div></details>`).join("") || `<p class="muted">No contracts or lots in this cell.</p>`}</div>`,
  });
  const m = $$(".modal").at(-1);
  if (m) { m.classList.add("pos"); marcarNegativos(m); ligarSoMes(m); }
}
// Detalhamento: o que é do mês clicado fica destacado e o que vem de meses anteriores fica
// esmaecido; a caixa "só deste mês" esconde o resto. Não muda o número da célula (o acumulado).
const attrLinhaMes = (l, i) => (l.meses?.has(i) ? ` style="background:rgba(31,111,74,.09)"` : ` data-anterior style="opacity:.5"`);
const somaDoMes = (ls, i) => ls.filter((l) => l.meses?.has(i)).reduce((s, l) => s + l.v, 0);
const barraSoMes = (rotulo, nota) => `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:6px 0 2px">
  <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-weight:500"><input type="checkbox" data-so-mes> ${esc(rotulo)}</label>
  <span class="muted" style="font-size:12.5px">${esc(nota)}</span></div>`;
function ligarSoMes(m) {
  const cx = m.querySelector("[data-so-mes]");
  cx?.addEventListener("change", () => {
    m.querySelectorAll("tr[data-anterior]").forEach((tr) => { tr.style.display = cx.checked ? "none" : ""; });
    m.querySelectorAll("details[data-sem-mes]").forEach((d) => { d.style.display = cx.checked ? "none" : ""; });
  });
}

// filtro de várias peneiras (caixas de marcar por grupo); fica aberto enquanto se marca
function filtroPeneiras(d, aberto) {
  const sel = d.peneirasSel ?? new Set();
  const resumo = !sel.size ? "All" : sel.size <= 2 ? [...sel].join(", ") : `${sel.size} selected`;
  const marca = sel.size ? ` style="border-color:#c99a06;background:rgba(201,154,6,.1)"` : "";
  const caixa = "display:flex;align-items:center;gap:6px;padding:3px 4px;cursor:pointer;font-weight:400;color:var(--texto);white-space:nowrap";
  return `<details class="pbi-multi" data-pen-multi style="position:relative"${aberto ? " open" : ""}>
    <summary class="pos-mes" style="list-style:none;cursor:pointer"><span>Screens</span>
      <span${marca} data-pen-resumo style="display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 10px;border:1px solid var(--borda);border-radius:8px;background:var(--sup);color:var(--texto);font-size:14px;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(resumo)} <span aria-hidden="true" style="font-size:10px;color:var(--texto-2)">▼</span></span></summary>
    <div style="position:absolute;z-index:30;top:40px;left:0;min-width:260px;max-height:420px;overflow:auto;background:var(--sup);border:1px solid var(--borda);border-radius:10px;box-shadow:var(--sombra-2);padding:8px 10px">
      <div style="display:flex;gap:6px;justify-content:space-between;align-items:center;margin-bottom:6px">
        <span class="muted" style="font-size:12px">None checked = all</span>
        <button type="button" class="btn btn-ghost" data-pen-limpar style="height:28px;padding:0 10px;font-size:12.5px"${sel.size ? "" : " disabled"}>Clear</button></div>
      ${d.todasPeneiras.map((g) => {
        const n = g.qualidades.filter((c) => sel.has(c)).length;
        return `<div style="border-top:1px solid var(--borda);padding-top:4px;margin-top:4px">
          <label style="${caixa};font-weight:600"><input type="checkbox" data-pen-grupo="${esc(g.nome)}"${n === g.qualidades.length ? " checked" : ""}${n && n < g.qualidades.length ? " data-meio" : ""}> ${esc(g.nome)}</label>
          <div style="padding-left:18px">${g.qualidades.map((c) => `<label style="${caixa}"><input type="checkbox" data-pen="${esc(c)}"${sel.has(c) ? " checked" : ""}> ${esc(c)}</label>`).join("")}</div></div>`;
      }).join("")}
    </div></details>`;
}

function matrizPorPadrao(f, estado, pen = null) {
  const conilon = estado.especie === "conilon";
  const temConilon = !!f.conilon;
  const porPeneira = estado.vista === "peneira";
  const segEspecie = `<div class="pbi-seg pbi-especie" role="group" aria-label="Species">${[["arabica", "ARÁBICA"], ["conilon", "CONILON"]].map(([k, rot]) =>
    `<button type="button" data-especie="${k}" class="${estado.especie === k ? "on" : ""}" aria-pressed="${estado.especie === k}" ${k === "conilon" && !temConilon ? "disabled" : ""}>${esc(rot)}</button>`).join("")}</div>`;
  // aba Por padrão (BC) | Por peneira (só para quem pode ver a por peneira)
  const segVista = estado.podePeneira ? `<div class="pbi-seg" role="group" aria-label="View">${[["padrao", "BY GRADE (BC)"], ["peneira", "BY SCREEN"]].map(([k, rot]) =>
    `<button type="button" data-vista="${k}" class="${(estado.vista ?? "padrao") === k ? "on" : ""}" aria-pressed="${(estado.vista ?? "padrao") === k}">${rot}</button>`).join("")}</div>` : "";
  if (porPeneira && !pen?.d) {
    return `<section class="pos-card pbi-fisica"><div class="pbi-topo">${segVista}${segEspecie}</div>
      <p class="muted pos-nota">${icon("info")} ${pen?.erro ? esc(pen.erro) : "Loading the screens of contracts and lots…"}</p></section>`;
  }
  const d = porPeneira ? pen.d : dadosMatriz(f, estado);
  if (!d) {
    return `<section class="pos-card pbi-fisica"><div class="pbi-topo">${segVista}${segEspecie}</div>
      <p class="muted pos-nota">${icon("info")} ${porPeneira ? "No data by screen in this Position." : conilon ? "Upload the Position again to see Conilon by standard." : "No data by standard in this Position."}</p></section>`;
  }
  const { comp, ligados, meses, acumulado, grupos, totGrupo, ym, de, ate } = d;
  const opcoesMes = (sel) => ym.map((m) => `<option value="${m}" ${m === sel ? "selected" : ""}>${esc(mesLongo(`${m}-01`))}</option>`).join("");
  const classe = (v) => (Math.abs(v) < 0.5 ? "nil" : v > 0 ? "long" : "short");
  const formula = formulaComps(ligados);

  return `<section class="pos-card pbi-fisica">
    <div class="pbi-topo">
      <div class="pbi-titulo"><strong>${porPeneira ? "ACCUMULATED NET POSITION BY SCREEN – 60 KG BAGS" : esc(tr("ACCUMULATED NET POSITION BY STANDARD – 60 KG BAGS"))}</strong> <span>${esc(formula)}</span>${porPeneira && (d.padrao || d.classe) ? ` <span class="tag" data-sem-traducao style="background:rgba(201,154,6,.15)">only ${esc(d.padrao || d.classe)}</span>` : ""}${porPeneira && d.peneirasSel?.size ? ` <span class="tag" data-sem-traducao style="background:rgba(201,154,6,.15)" title="${esc([...d.peneirasSel].join(", "))}">${d.peneirasSel.size <= 3 ? `screens: ${esc([...d.peneirasSel].join(" + "))}` : `${d.peneirasSel.size} screens`}</span>` : ""}${estado.sim?.size ? ` <span class="tag tag-critico" data-sem-traducao>SIMULAÇÃO</span>` : ""}</div>
      <div class="pbi-seg" role="group" aria-label="Components">${COMPS_FISICA.map(([k, rot]) =>
        `<button type="button" data-comp="${k}" class="${estado.comps.has(k) ? "on" : ""}" aria-pressed="${estado.comps.has(k)}" ${comp ? "" : "disabled"}>${esc(tr(rot).toUpperCase())}</button>`).join("")}</div>
      <div class="pbi-legenda"><span><i class="long"></i>LONG</span><span><i class="short"></i>SHORT</span><span><i class="nil"></i>NIL</span></div>
    </div>
    <div class="pbi-topo pbi-topo-2">
      ${segVista}${segEspecie}
      ${porPeneira && d.classes?.length ? `<label class="pos-mes"><span>Classification</span><select id="pbiClassePen" aria-label="Filter by classification"${d.classe ? ` style="border-color:#c99a06;background:rgba(201,154,6,.1)"` : ""}>
        <option value="">All</option>${d.classes.map((c) => `<option value="${esc(c)}"${c === d.classe ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></label>` : ""}
      ${porPeneira ? `<label class="pos-mes"><span>Grade</span><select id="pbiPadraoPen" aria-label="Filter by grade (BC)"${d.padrao ? ` style="border-color:#c99a06;background:rgba(201,154,6,.1)"` : ""}>
        <option value="">All</option>${(d.padroes ?? []).map((p) => `<option value="${esc(p)}"${p === d.padrao ? " selected" : ""}>${esc(p)}</option>`).join("")}</select></label>
      ${filtroPeneiras(d, estado.penAberto)}` : ""}
      <label class="pos-mes"><span>From</span><select id="pbiDe" aria-label="From month">${opcoesMes(de)}</select></label>
      <label class="pos-mes"><span>To</span><select id="pbiAte" aria-label="To month">${opcoesMes(ate)}</select></label>
      <span class="pbi-maismenos">
        <button type="button" class="btn btn-ghost" data-meses="-1" ${de === ate ? "disabled" : ""}>− 1 month</button>
        <button type="button" class="btn btn-ghost" data-meses="1" ${ate === ym.at(-1) ? "disabled" : ""}>+ 1 month</button>
      </span>
      ${estado.podeSimular ? `<span data-sem-traducao style="margin-left:auto;display:inline-flex;gap:6px;align-items:center">
        ${estado.simSalvas?.length ? `<select data-sim-escolher aria-label="Simulação salva" title="Ligar uma simulação salva ou voltar à posição original" style="height:34px;width:auto;max-width:280px">
          <option value="">Posição original</option>
          ${estado.sim?.size && !estado.simSalva ? `<option value="nao-salva" selected>Simulação não salva (${estado.sim.size})</option>` : ""}
          ${estado.simSalvas.map((s) => `<option value="${s.id}"${estado.sim?.size && estado.simSalva?.id === s.id ? " selected" : ""}>${esc(s.nome)}</option>`).join("")}
        </select>` : ""}
        <button type="button" class="btn${estado.sim?.size ? " btn-primary" : ""}" data-sim-abrir style="height:34px;padding:0 12px"
        title="Ver como fica a posição sem alguns contratos (washout, cancelamento)">${icon("search")}<span>${estado.sim?.size ? `Simulação (${estado.sim.size})` : "Simular"}</span></button></span>` : ""}
      ${porPeneira ? "" : `<button type="button" class="btn" id="pbiImagem" style="height:34px;padding:0 12px;${estado.podeSimular ? "" : "margin-left:auto"}"
        title="Download Arabica (top) and Conilon (bottom) as one image, with the filters on screen">${icon("image")}<span>Save image</span></button>`}
    </div>
    ${comp ? "" : `<p class="muted pos-nota">${icon("info")} Upload the Position again to choose the components — this data was saved before they were read separately.</p>`}
    ${conilon && !porPeneira ? `<p class="muted pos-nota">${icon("info")} Conilon is calculated by the portal from the base sheets (the spreadsheet only builds this matrix for Arabica): purchase breakage goes to BC16, inventory in 60 kg bags, sales by EOM Ship.</p>` : ""}
    <div class="tabela-wrap pbi-wrap"><table class="pbi-matriz">
      <thead>
        <tr><th class="pbi-canto">${esc(conilon ? "CONILON" : tr("ARÁBICA"))}</th>${grupos.map((g) => {
          const fechado = estado.recolhidos.has(g.nome);
          return `<th class="pbi-grupo" colspan="${fechado ? 1 : g.qualidades.length + 1}"><button type="button" data-grupo="${esc(g.nome)}" aria-expanded="${!fechado}" title="${fechado ? "Expand" : "Collapse"}">${fechado ? "⊞" : "⊟"}</button> ${esc(g.nome)}</th>`;
        }).join("")}<th class="pbi-total" rowspan="2">Total</th></tr>
        <tr><th class="pbi-canto">${esc(tr("MONTH"))}</th>${grupos.map((g) => (estado.recolhidos.has(g.nome) ? `<th class="pbi-tot">Total</th>`
          : `${g.qualidades.map((c) => `<th>${esc(c)}</th>`).join("")}<th class="pbi-tot">Total</th>`)).join("")}</tr>
      </thead>
      <tbody>${meses.map((m, i) => {
        if (ym[i] < de || ym[i] > ate) return "";
        let geral = 0;
        const cels = grupos.map((g) => {
          const t = totGrupo(g, i);
          geral += t;
          const qs = estado.recolhidos.has(g.nome) ? "" : g.qualidades.map((c) => { const v = acumulado[c][i]; return `<td class="pbi-cel ${v < -0.5 ? "neg" : ""}" data-g="${esc(c)}" data-qs="${esc(c)}" data-i="${i}" title="${esc(tr("Click to see the contracts and lots"))}">${numPbi(v)}</td>`; }).join("");
          return `${qs}<td class="pbi-tot pbi-cel ${classe(t)}" data-g="${esc(g.nome)}" data-qs="${esc(g.qualidades.join(","))}" data-i="${i}">${numPbi(t)}</td>`;
        }).join("");
        return `<tr><th scope="row">${esc(mesLongo(m))}</th>${cels}<td class="pbi-total pbi-cel ${classe(geral)}" data-g="Total" data-qs="${esc(grupos.flatMap((g) => g.qualidades).join(","))}" data-i="${i}">${numPbi(geral)}</td></tr>`;
      }).join("")}</tbody>
    </table></div>
  </section>`;
}

// Composição de uma célula da matriz por padrão (acumulado até o mês da célula):
// lotes do estoque, compras e vendas, conforme os componentes ligados na tela.
const COMPONENTES_FIS = ["inventory", "purchases", "exp_sales", "domestic_sales"]; // ordem de position-calc
const ROT_COMP_FIS = ["Inventory", "Purchases", "Export Sales", "Domestic Sales"];
const ROT_ID_FIS = { e: ["Lot", "Warehouse"], c: ["Contract", "Supplier"], v: ["Contract", "Importer"], i: ["Contract", "Client"] };
let composicaoCache = null;
// peneira de cada lote (Inventory "Peneiras") e contrato (Purchases/ExpSales/IntSales "Peneira"),
// por tipo do item da composição: { e: Map(lote → peneiras), c|v|i: Map(contrato → peneira) }
let peneirasCache = null;
// cliente final de cada venda de exportação (aba Vendas: Alertas / Referência, mesma regra do Power BI)
let clientesCache = null;
const carregarClientes = (ctx) => (clientesCache ??= ctx.api.positionDetalhe(["vendas"])
  .then((d) => new Map((d.vendas ?? []).map((r) => [r.contrato, clientePadronizado(r)]).filter(([, c]) => c && c !== SEM_CLIENTE)))
  .catch(() => new Map()));
// fixação de cada contrato em aberto, por "tipo|contrato" (mesma chave da simulação):
// status, opção (fixador), lotes a fixar, diff, mês de bolsa e preço fixado; data de fixação
// só existe na aba de certificados (vendas exportação certificadas)
let fixacaoCache = null;
const carregarFixacao = (ctx) => (fixacaoCache ??= ctx.api.positionDetalhe(["expsales", "intsales", "purchases", "comercial", "cert_vendas", "vendas_internas"])
  .then((d) => {
    const n = (x) => (x === null || x === undefined || x === "" ? null : Number(x));
    const comercial = new Map((d.comercial ?? []).map((r) => [r.contrato, r]));
    // o saldo das vendas internas não traz o diferencial: vem do cadastro (aba Vendas internas)
    const difInterna = new Map((d.vendas_internas ?? []).map((r) => [r.contrato, r.diferencial]));
    const cert = new Map((d.cert_vendas ?? []).map((r) => [r.contrato, r]));
    const mapa = new Map();
    const por = (tipo, linhas, preco) => {
      for (const r of linhas ?? []) {
        if (!r?.contrato) continue;
        mapa.set(`${tipo}|${r.contrato}`, {
          status: r.status_fix ?? null, opcao: r.fixador ?? cert.get(r.contrato)?.opcao_fix ?? null,
          lotesAFixar: n(r.lotes_a_fixar), lotes: n(r.lotes), dif: n(r.diferencial ?? (tipo === "i" ? difInterna.get(r.contrato) : null)), mesBolsa: r.fixar_mes ?? r.mes_bolsa ?? null,
          bolsa: r.bolsa ?? null, preco: preco(r), dataFix: tipo === "v" ? cert.get(r.contrato)?.data_fix ?? null : null,
          // referência do cliente (PH…/PO…) das vendas de exportação
          ref: tipo === "v" ? comercial.get(r.contrato)?.referencia || cert.get(r.contrato)?.referencia || null : null,
          // alerta do Digisul (cliente final, nº do contrato dele, SH…) das vendas de exportação
          alerta: tipo === "v" ? comercial.get(r.contrato)?.alertas || cert.get(r.contrato)?.alertas || null : null,
        });
      }
    };
    por("v", d.expsales, (r) => n(comercial.get(r.contrato)?.vlr_fixado ?? cert.get(r.contrato)?.vlr_fixado));
    por("i", d.intsales, (r) => n(r.preco));
    por("c", d.purchases, (r) => n(r.preco));
    return mapa;
  }).catch(() => new Map()));
// "Totalmente Fixado" → Fixado · "Pendente de Fixacao" → A fixar · parcial
function rotFixacao(fx) {
  const s = String(fx?.status ?? "").toLowerCase();
  if (!s) return "—";
  if (s.includes("total")) return "Fixado";
  if (s.includes("parc")) return "Parcial";
  if (s.includes("pend")) return "A fixar";
  return fx.status;
}
// preço fixado só vale quando há algo fixado (o Digisul usa 0 ou 0,01 enquanto está a fixar)
const precoFixado = (fx) => (fx && rotFixacao(fx) !== "A fixar" && Number(fx.preco) >= 1 ? fx.preco : null);
const fmtDec = (v, casas = 2) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString(LOCALE, { minimumFractionDigits: casas, maximumFractionDigits: casas }));
const fmtDiff = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString(LOCALE, { maximumFractionDigits: 2 }));
const ABA_PENEIRA = { e: ["inventory", "lote", "peneiras"], c: ["purchases", "contrato", "peneira"], v: ["expsales", "contrato", "peneira"], i: ["intsales", "contrato", "peneira"] };
// peneiras de lotes e contratos: pela função que só devolve a peneira (vale para quem vê só a Physical);
// sem ela (versão antiga da API), lê os cadastros, o que só funciona com acesso aos contratos
const lerPeneiras = (ctx) => (ctx.api.positionPeneiras
  ? ctx.api.positionPeneiras().then((o) => Object.fromEntries(Object.keys(ABA_PENEIRA).map((k) => [k, new Map(Object.entries(o?.[k] ?? {}))])))
  : ctx.api.positionDetalhe(Object.values(ABA_PENEIRA).map(([t]) => t)).then((d) => Object.fromEntries(
    Object.entries(ABA_PENEIRA).map(([tipo, [t, k, campo]]) => [tipo, new Map((d[t] ?? []).filter((r) => r[campo]).map((r) => [r[k], r[campo]]))]))));
// "13/16(70.00%),17/18(15.00%)" → "13/16 (70%), 17/18 (15%)"
const fmtPeneira = (s) => (s ? String(s).replace(/\.00%/g, "%").replace(/\s*\(/g, " (").replace(/,\s*/g, ", ") : "—");

// ── Simulação: retirar contratos (washout / cancelamento) ─────────────────────────────────
// Só para quem vê (ctx.ve) e só na memória desta tela: a posição publicada não muda e os outros
// usuários não veem. Cada contrato retirado sai de todos os meses e padrões em que aparece em
// fisica_itens (mesma base da matriz). Lotes do estoque não entram: só compras e vendas.
const ROT_TIPO_SIM = { c: "Compra", v: "Venda exportação", i: "Venda interna" };
const chaveSim = (x) => `${x[3]}|${x[4]}`;
function contratosSimulaveis(fi) {
  const mapa = new Map();
  for (const [esp, rotEsp] of [["arabica", "Arábica"], ["conilon", "Conilon"]]) {
    const dados = fi?.[esp];
    for (const x of dados?.itens ?? []) {
      if (!ROT_TIPO_SIM[x[3]]) continue;
      const k = chaveSim(x);
      const c = mapa.get(k) ?? mapa.set(k, { k, tipo: x[3], chave: x[4], parceiro: x[5], esp: new Set(), padroes: new Set(), meses: new Set(), v: 0 }).get(k);
      c.esp.add(rotEsp); c.padroes.add(x[0]); c.meses.add(dados.meses[x[2]]); c.v += x[6];
    }
  }
  return [...mapa.values()].filter((c) => Math.abs(c.v) >= 0.005);
}
// fisica_itens sem os contratos retirados (para a vista por peneira e o drill-down)
function fiSimulado(fi, sim) {
  if (!sim?.size || !fi) return fi;
  const tira = (d) => d && { ...d, itens: d.itens.filter((x) => !sim.has(chaveSim(x))) };
  return { ...fi, arabica: tira(fi.arabica), conilon: tira(fi.conilon) };
}
// cópia da física com os fluxos da matriz por padrão já sem os contratos retirados
function fisicaSimulada(f, fi, sim) {
  if (!sim?.size || !fi) return f;
  const clonar = (comp) => comp && { ...comp, q: Object.fromEntries(Object.entries(comp.q).map(([k, v]) =>
    [k, Object.fromEntries(Object.entries(v).map(([c, arr]) => [c, Array.isArray(arr) ? [...arr] : arr]))])) };
  const out = { ...f, componentes: clonar(f.componentes), conilon: clonar(f.conilon) };
  for (const [esp, comp] of [["arabica", out.componentes], ["conilon", out.conilon]]) {
    if (!comp) continue;
    for (const x of fi[esp]?.itens ?? []) {
      if (!sim.has(chaveSim(x))) continue;
      const arr = comp.q[x[0]]?.[COMPONENTES_FIS[x[1]]];
      if (arr && x[2] < arr.length) arr[x[2]] = (arr[x[2]] ?? 0) - x[6];
    }
  }
  return out;
}
// efeito no total de cada espécie (todos os componentes, último mês) = − soma do que saiu
function efeitoSimulacao(fi, sim) {
  const ef = { arabica: 0, conilon: 0 };
  for (const esp of Object.keys(ef)) for (const x of fi?.[esp]?.itens ?? []) if (sim.has(chaveSim(x))) ef[esp] -= x[6];
  return ef;
}
const periodoSim = (c) => {
  const ms = [...c.meses].sort();
  return !ms.length ? "—" : ms.length === 1 || ms[0] === ms.at(-1) ? mesLongo(ms[0]) : `${mesLongo(ms[0])} a ${mesLongo(ms.at(-1))}`;
};
const fmtEfeito = (v) => `${v > 0.5 ? "+" : ""}${fmtN(Math.round(v))}`;
// retrato de um contrato para guardar na simulação salva (como estava ao salvar)
const retratoSim = (c) => ({ k: c.k, tipo: c.tipo, chave: c.chave, parceiro: c.parceiro ?? null, padroes: [...c.padroes], sacas: Math.round(Math.abs(c.v)), v: Math.round(c.v) });
// uma simulação salva aplicada à posição de hoje: os contratos que ainda estão em aberto entram;
// os que saíram (entregues, washout, cancelados no Digisul) ficam de fora, só para mostrar
function separarSalva(salva, fi) {
  const abertos = new Set(contratosSimulaveis(fi).map((c) => c.k));
  const contratos = salva?.contratos ?? [];
  return { sel: new Set(contratos.map((c) => c.k).filter((k) => abertos.has(k))), ausentes: contratos.filter((c) => !abertos.has(c.k)) };
}
const MSG_AUSENTE = "Não está mais em aberto na posição (entregue, washout ou cancelado no Digisul): fica fora da simulação.";
function tabelaAusentes(ausentes) {
  if (!ausentes?.length) return "";
  return `<details class="fut-hist" style="opacity:.6"><summary class="pos-comp-h">Fora da simulação · ${fmtN(ausentes.length)} ${ausentes.length === 1 ? "contrato não está" : "contratos não estão"} mais em aberto</summary>
    <p class="muted" style="margin:4px 0">${MSG_AUSENTE}</p>
    <div class="tabela-wrap"><table class="tabela tabela-num">
      <thead><tr><th>Tipo</th><th>Contrato</th><th>Contraparte</th><th>Padrão</th><th class="num">Sacas ao salvar</th><th>Situação</th></tr></thead>
      <tbody>${ausentes.map((c) => `<tr><td>${ROT_TIPO_SIM[c.tipo] ?? c.tipo}</td><td style="text-decoration:line-through">${esc(c.chave)}</td><td style="white-space:normal">${esc(c.parceiro ?? "—")}</td>
        <td>${esc((c.padroes ?? []).join(", "))}</td>${celNum(c.sacas)}<td><span class="tag">Já não está em aberto</span></td></tr>`).join("")}</tbody>
    </table></div></details>`;
}
// janela da simulação: escolher contratos, salvar com nome, carregar uma salva, nova, apagar
// imagem (PNG) dos contratos marcados na simulação: nome, data da posição, lista e efeito no total
// a imagem sai em inglês (vai para fora); a janela continua em português
const EN_FIX = { "Fixado": "Fixed", "Parcial": "Partial", "A fixar": "To fix", "Preço fixo": "Fixed price" };
const EN_OPCAO = { "exportador": "Exporter", "importador": "Importer", "vendedor": "Seller", "comprador": "Buyer" };
const EN_TIPO = { c: ["Total purchases", "contract", "contracts"], v: ["Total export sales", "contract", "contracts"], i: ["Total domestic sales", "contract", "contracts"] };
async function salvarImagemSimulacao(botao, { nome, contratos, ausentes = [], clientes, carga, fixacao = new Map() }) {
  botao.disabled = true;
  const caixa = document.createElement("div");
  try {
    const capturar = await carregarHtml2canvas();
    const periodoEn = (c) => periodoSim(c).replace(" a ", " to ");
    const opcaoEn = (s) => (s ? EN_OPCAO[String(s).trim().toLowerCase()] ?? s : "—");
    const cor = { texto: "#1b2e22", texto2: "#5a7a69", borda: "#dde8e2", brand: "#2d4a3e", short: "#c62828", long: "#1e8a4c" };
    const th = (txt, num) => `<th style="background:${cor.brand};color:#fff;font-weight:700;text-align:${num ? "right" : "left"};padding:7px 10px;white-space:nowrap">${txt}</th>`;
    const td = (txt, extra = "") => `<td style="padding:6px 10px;border-top:1px solid ${cor.borda};${extra}">${txt}</td>`;
    const num = (v, forte) => td(numPbi(v), `text-align:right;white-space:nowrap;${v < -0.5 ? `color:${cor.short};` : ""}${forte ? "font-weight:700;" : ""}`);
    const fixTd = (fx) => {
      const rot0 = rotFixacao(fx), rot = rot0 === "—" && fx && !(Number(fx.lotesAFixar) > 0) ? "Preço fixo" : rot0;
      const [c, fundo] = COR_FIX[rot] ?? (rot === "Preço fixo" ? COR_FIX["Fixado"] : [cor.texto2, "transparent"]);
      const dif = Number(fx?.dif);
      return `${td(`<span style="display:inline-block;padding:1px 8px;border-radius:10px;font-weight:600;color:${c};background:${fundo}">${esc(EN_FIX[rot] ?? rot)}</span>`, "white-space:nowrap")}
        ${td(fx?.dataFix ? esc(fmtData(fx.dataFix)) : "—", "white-space:nowrap")}${td(fmtDec(fx?.lotesAFixar), "text-align:right")}
        ${td(fmtDec(precoFixado(fx)), "text-align:right")}${td(fmtDiff(fx?.dif), `text-align:right;${dif < 0 ? `color:${cor.short};` : ""}`)}
        ${td(fx?.mesBolsa ? esc(`${fx.bolsa ? `${fx.bolsa} ` : ""}${mesLongo(fx.mesBolsa)}`) : "—", "white-space:nowrap")}${td(esc(opcaoEn(fx?.opcao)))}`;
    };
    const ordemTipo = Object.keys(ROT_TIPO_SIM);
    const ls = [...contratos].sort((a, b) => ordemTipo.indexOf(a.tipo) - ordemTipo.indexOf(b.tipo) || String(a.chave).localeCompare(String(b.chave), "en", { numeric: true }));
    // efeito por espécie (no total e em cada quadro)
    const espEn = { "Arábica": "Arabica", "Conilon": "Conilon" };
    const efeitoTxt = (l) => {
      const ef = { "Arábica": 0, "Conilon": 0 };
      for (const c of l) ef[[...c.esp][0]] -= c.v;
      return Object.entries(ef).filter(([, v]) => Math.abs(v) >= 0.5).map(([e, v]) => `${espEn[e]} <b style="color:${v < 0 ? cor.short : cor.long}">${fmtEfeito(v)}</b> bags`).join(" · ") || "0 bags";
    };
    const efTxt = efeitoTxt(ls);
    const linha = (c) => `<tr>${td(esc(c.chave), "font-weight:600;white-space:nowrap")}${td(esc(fixacao.get(c.k)?.ref ?? "—"), "white-space:nowrap")}${td(esc(c.parceiro ?? "—"))}${td(esc(c.tipo === "v" ? clientes.get(c.chave) ?? "—" : "—"))}
      ${td(esc([...c.padroes].join(", ")))}${td(esc(periodoEn(c)), "white-space:nowrap")}${num(Math.abs(c.v))}${num(-c.v, true)}${fixTd(fixacao.get(c.k))}${td(esc(fixacao.get(c.k)?.alerta ?? "—"), "min-width:180px;max-width:320px")}</tr>`;
    const totaisDe = (l) => ordemTipo.map((t) => [t, l.filter((c) => c.tipo === t)]).filter(([, x]) => x.length).map(([t, x]) => {
      const s = x.reduce((a, c) => a + c.v, 0);
      return `<tr style="background:#f6f9f7"><td colspan="2" style="padding:6px 10px;border-top:1px solid ${cor.borda};white-space:nowrap"><b>${EN_TIPO[t][0]}</b> · ${fmtN(x.length)} ${x.length === 1 ? EN_TIPO[t][1] : EN_TIPO[t][2]}</td><td colspan="4" style="border-top:1px solid ${cor.borda}"></td>${num(Math.abs(s), true)}${num(-s, true)}<td colspan="${CAB_FIXACAO.length + 1}" style="border-top:1px solid ${cor.borda}"></td></tr>`;
    }).join("");
    // dois quadros: os fixados e os a fixar (os parciais ainda têm lotes a fixar: vão no segundo)
    // sem situação no Digisul = preço fixo (tem preço e nenhum lote a fixar): vai com os fixados
    const ehAFixar = (c) => { const fx = fixacao.get(c.k), rot = rotFixacao(fx); return rot === "A fixar" || rot === "Parcial" || Number(fx?.lotesAFixar) > 0; };
    const fixados = ls.filter((c) => !ehAFixar(c));
    const aFixar = ls.filter(ehAFixar);
    const temParcial = aFixar.some((c) => rotFixacao(fixacao.get(c.k)) === "Parcial");
    const cabTabela = `<thead><tr>${th("Contract")}${th("Client contract")}${th("Counterparty")}${th("Final client")}${th("Grade")}${th("Period")}${th("Bags", true)}${th("Effect if removed", true)}
      ${th("Fixation")}${th("Date fix")}${th("Lots to fix", true)}${th("Price fixed", true)}${th("Diff", true)}${th("Futures month")}${th("Fixation option")}${th("Alert")}</tr></thead>`;
    const quadro = (titulo, [c, fundo], l) => `
      <div style="background:#fff;border:1px solid ${cor.borda};border-radius:10px;overflow:hidden;margin-top:14px">
        <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;padding:9px 12px;background:${fundo};border-bottom:1px solid ${cor.borda}">
          <span style="font-size:15px;font-weight:700;color:${c}">${titulo}</span>
          <span style="color:${cor.texto2}">${fmtN(l.length)} ${l.length === 1 ? "contract" : "contracts"} · ${fmtN(Math.round(l.reduce((a, x) => a + Math.abs(x.v), 0)))} bags · effect: ${efeitoTxt(l)}</span>
        </div>
        ${l.length ? `<table style="border-collapse:collapse;width:100%;font-size:13px;font-variant-numeric:tabular-nums">${cabTabela}
          <tbody>${l.map(linha).join("")}${totaisDe(l)}</tbody></table>`
          : `<div style="padding:10px 12px;color:${cor.texto2}">None.</div>`}
      </div>`;
    const fora = ausentes.length ? `<div style="margin-top:12px;font-size:12px;color:${cor.texto2}"><b>Not in the simulation</b> (no longer open: shipped, washed out or cancelled): ${esc(ausentes.map((c) => c.chave).join(", "))}</div>` : "";
    caixa.setAttribute("data-sem-traducao", "");
    caixa.style.cssText = `position:fixed;left:-10000px;top:0;width:max-content;min-width:1100px;max-width:1900px;padding:24px;background:#f0f4f2;color:${cor.texto};font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:13px;line-height:1.4`;
    caixa.innerHTML = `
      <div style="display:flex;align-items:center;gap:14px">
        <img src="assets/logo_brascof.png" alt="" style="height:40px">
        <div style="flex:1">
          <div style="font-size:19px;font-weight:700;color:${cor.brand}">Simulation${nome ? `: ${esc(nome)}` : ""}</div>
          <div style="font-size:12px;color:${cor.texto2}">Contracts removed from the physical position · Position as of ${esc(fmtData(carga?.data_ref))}${carga?.created_at ? ` (${esc(dataHoraBR(carga.created_at))})` : ""} · 60 kg bags · not the published position</div>
        </div>
      </div>
      <div style="margin-top:12px;font-size:14px"><b>${fmtN(ls.length)} ${ls.length === 1 ? "contract selected" : "contracts selected"}</b> · effect on total: ${efTxt}</div>
      ${quadro("Fixed", COR_FIX["Fixado"], fixados)}
      ${quadro(temParcial ? "To fix <span style=\"font-weight:500;font-size:13px\">(incl. partially fixed)</span>" : "To fix", COR_FIX["A fixar"], aFixar)}${fora}`;
    document.body.appendChild(caixa);
    await Promise.all([...caixa.querySelectorAll("img")].map((i) => (i.complete ? null : new Promise((ok) => { i.onload = i.onerror = ok; }))));
    await document.fonts?.ready;
    const canvas = await capturar(caixa, { scale: 2, backgroundColor: "#f0f4f2", logging: false, useCORS: true });
    const a = document.createElement("a");
    a.download = `Simulation ${(nome || "unsaved").replace(/[\\/:*?"<>|]+/g, "-")} ${carga?.data_ref ?? ""}`.trim() + ".png";
    a.href = canvas.toDataURL("image/png");
    a.click();
  } catch (e) {
    toast(e.message, "erro");
  } finally {
    caixa.remove();
    botao.disabled = false;
  }
}
const COR_FIX = { "Fixado": ["#18794e", "#e7f6ee"], "Parcial": ["#2a78d6", "#e8f1fc"], "A fixar": ["#a35a00", "#fff4e0"] };
const CAB_FIXACAO = [["Fixação"], ["Data fix"], ["Lotes a fixar", true], ["Preço fixado", true], ["Diff", true], ["Mês bolsa"], ["Opção de fixação"]];
// células de fixação na janela da simulação (mesmas colunas da imagem)
function celulasFixacao(fx) {
  const rot = rotFixacao(fx), [cor, fundo] = COR_FIX[rot] ?? [];
  const dif = Number(fx?.dif);
  return `<td>${cor ? `<span class="tag" style="color:${cor};background:${fundo};font-weight:600">${esc(rot)}</span>` : esc(rot)}</td>
    <td style="white-space:nowrap">${fx?.dataFix ? esc(fmtData(fx.dataFix)) : "—"}</td>
    <td class="num">${fmtDec(fx?.lotesAFixar)}</td><td class="num">${fmtDec(precoFixado(fx))}</td>
    <td class="num"${dif < 0 ? ` style="color:var(--critico)"` : ""}>${fmtDiff(fx?.dif)}</td>
    <td style="white-space:nowrap">${fx?.mesBolsa ? esc(`${fx.bolsa ? `${fx.bolsa} ` : ""}${mesLongo(fx.mesBolsa)}`) : "—"}</td><td>${esc(fx?.opcao ?? "—")}</td>`;
}
function abrirSimulacao({ fi, sim, clientes, especie, salvas: salvasIni, atual, salvar, apagar, aplicar, carga = null, fixacao = new Map() }) {
  let salvas = [...salvasIni];
  const ordemTipo = Object.keys(ROT_TIPO_SIM);
  const todos = contratosSimulaveis(fi).sort((a, b) => ordemTipo.indexOf(a.tipo) - ordemTipo.indexOf(b.tipo) || String(a.chave).localeCompare(String(b.chave), "en", { numeric: true }));
  const porK = new Map(todos.map((c) => [c.k, c]));
  const espAtual = especie === "conilon" ? "Conilon" : "Arábica";
  const linha = (c) => {
    const cli = c.tipo === "v" ? clientes.get(c.chave) ?? "" : "";
    const fx = fixacao.get(c.k);
    const busca = [c.chave, fx?.ref ?? "", c.parceiro, cli, ...c.padroes, rotFixacao(fx), fx?.opcao ?? ""].join(" ").toLowerCase();
    return `<tr data-busca="${esc(busca)}" data-tipo="${c.tipo}" data-esp="${esc([...c.esp].join(","))}" data-v="${c.v}" data-fix="${esc(rotFixacao(fx))}">
      <td><input type="checkbox" name="sim" value="${esc(c.k)}" aria-label="Retirar ${esc(c.chave)}"${sim.has(c.k) ? " checked" : ""}></td>
      <td>${ROT_TIPO_SIM[c.tipo]}</td><td>${esc(c.chave)}</td><td style="white-space:nowrap">${esc(fx?.ref ?? "—")}</td><td style="white-space:normal;min-width:140px">${esc(c.parceiro ?? "—")}</td>
      <td style="white-space:normal">${esc(cli || "—")}</td><td>${esc([...c.padroes].join(", "))}</td>
      <td>${esc(periodoSim(c))}</td>${celNum(Math.abs(c.v))}${celNum(-c.v, { forte: true })}${celulasFixacao(fx)}</tr>`;
  };
  const opcoes = (id) => `<option value="">— Nova simulação —</option>${salvas.map((s) => `<option value="${s.id}"${s.id === id ? " selected" : ""}>${esc(s.nome)} (${fmtN(s.contratos?.length ?? 0)})</option>`).join("")}`;
  let carregada = atual ?? null; // simulação salva carregada na janela
  modal({
    titulo: "Simular: retirar contratos da posição",
    largura: "modal-xl",
    botao: "Simular",
    corpo: `<div data-sem-traducao>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;padding:8px 10px;border:1px solid var(--borda, #dde8e2);border-radius:8px">
        <label style="display:inline-flex;align-items:center;gap:6px"><b>Simulação</b>
          <select data-sim-salva aria-label="Simulação salva" style="height:34px;width:auto;max-width:260px">${opcoes(carregada?.id)}</select></label>
        <button type="button" class="btn btn-ghost" data-sim-nova>Nova simulação</button>
        <button type="button" class="btn btn-ghost" data-sim-apagar${carregada ? "" : " disabled"}>Apagar</button>
        <span style="flex:1"></span>
        <input type="text" data-sim-nome aria-label="Nome da simulação" placeholder="Nome para salvar" value="${esc(carregada?.nome ?? "")}" style="flex:1 1 160px;min-width:140px;width:auto;height:34px">
        <button type="button" class="btn" data-sim-salvar>Salvar</button>
      </div>
      <div data-sim-ausentes></div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0">
        <input type="search" data-sim-busca placeholder="Contrato, referência (PH…), contraparte, cliente final ou padrão" style="flex:1 1 260px;min-width:200px;width:auto;height:34px">
        <select data-sim-tipo aria-label="Tipo" style="height:34px;width:auto"><option value="">Todos os tipos</option>${Object.entries(ROT_TIPO_SIM).map(([k, r]) => `<option value="${k}">${r}</option>`).join("")}</select>
        <select data-sim-fix aria-label="Fixação" style="height:34px;width:auto"><option value="">Fixação: todas</option>${["Fixado", "Parcial", "A fixar"].map((r) => `<option>${r}</option>`).join("")}</select>
        <select data-sim-esp aria-label="Espécie" style="height:34px;width:auto"><option value="">Arábica e Conilon</option>${["Arábica", "Conilon"].map((e) => `<option${e === espAtual ? " selected" : ""}>${e}</option>`).join("")}</select>
        <label style="display:inline-flex;align-items:center;gap:6px"><input type="checkbox" data-sim-so-marcados> Só os marcados</label>
        <button type="button" class="btn btn-ghost" data-sim-limpar>Desmarcar todos</button>
        <button type="button" class="btn" data-sim-imagem title="Baixar uma imagem (PNG) com os contratos marcados e o efeito no total">${icon("image")}<span>Salvar imagem</span></button>
      </div>
      <details style="margin:0 0 8px"><summary class="muted" style="cursor:pointer">Colar uma lista de contratos</summary>
        <div style="display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap;margin-top:6px">
          <textarea data-sim-colar rows="3" placeholder="Cole aqui números de contrato (de uma planilha, e-mail ou da lista de contratos retirados)" style="flex:1 1 400px;min-width:240px"></textarea>
          <button type="button" class="btn" data-sim-marcar-colados>Marcar</button>
        </div>
        <p class="muted" data-sim-colar-res style="margin:4px 0 0"></p>
      </details>
      <p data-sim-contador style="margin:0 0 8px"></p>
      <div class="tabela-wrap" style="max-height:48vh;overflow:auto"><table class="tabela tabela-num">
        <thead style="position:sticky;top:0;z-index:1;background:var(--card, #fff)"><tr><th></th><th>Tipo</th><th>Contrato</th><th>Referência</th><th>Contraparte</th><th>Cliente final</th><th>Padrão</th><th>Período</th><th class="num">Sacas</th><th class="num">Efeito ao retirar</th>${CAB_FIXACAO.map(([r, num]) => `<th${num ? ` class="num"` : ""}>${r}</th>`).join("")}</tr></thead>
        <tbody>${todos.map(linha).join("")}</tbody>
      </table></div>
      <p class="muted" data-sim-vazio style="display:none">Nenhum contrato com esse filtro.</p>
    </div>`,
    onOpen(form) {
      const busca = $("[data-sim-busca]", form), tipo = $("[data-sim-tipo]", form), esp = $("[data-sim-esp]", form), so = $("[data-sim-so-marcados]", form);
      const fixSel = $("[data-sim-fix]", form);
      const selSalva = $("[data-sim-salva]", form), nome = $("[data-sim-nome]", form), btApagar = $("[data-sim-apagar]", form);
      const linhas = $$("tbody tr", form);
      const caixa = (tr) => $("input", tr);
      const marcados = () => new Set(linhas.filter((tr) => caixa(tr).checked).map((tr) => caixa(tr).value));
      const contar = () => {
        const marc = linhas.filter((tr) => caixa(tr).checked);
        const ef = { "Arábica": 0, "Conilon": 0 };
        for (const tr of marc) ef[tr.dataset.esp.split(",")[0]] -= Number(tr.dataset.v);
        $("[data-sim-contador]", form).innerHTML = marc.length
          ? `<b>${fmtN(marc.length)} ${marc.length === 1 ? "contrato marcado" : "contratos marcados"}</b> · efeito no total: ${Object.entries(ef).filter(([, v]) => Math.abs(v) >= 0.5).map(([e, v]) => `${e} <b>${fmtEfeito(v)}</b> sacas`).join(" · ") || "0 sacas"}`
          : `<span class="muted">Nenhum contrato marcado${sim.size ? " — clicar em Simular assim volta à posição original" : ""}.</span>`;
      };
      const filtrar = () => {
        const q = busca.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        let vis = 0;
        for (const tr of linhas) {
          const ok = q.every((p) => tr.dataset.busca.includes(p)) && (!tipo.value || tr.dataset.tipo === tipo.value)
            && (!esp.value || tr.dataset.esp.split(",").includes(esp.value)) && (!so.checked || caixa(tr).checked)
            && (!fixSel.value || tr.dataset.fix === fixSel.value);
          tr.style.display = ok ? "" : "none";
          if (ok) vis++;
        }
        $("[data-sim-vazio]", form).style.display = vis ? "none" : "";
      };
      const marcar = (sel) => { linhas.forEach((tr) => { caixa(tr).checked = sel.has(caixa(tr).value); }); contar(); filtrar(); };
      const mostrarAusentes = (aus) => { $("[data-sim-ausentes]", form).innerHTML = tabelaAusentes(aus); };
      const carregar = (s) => {
        carregada = s ?? null;
        selSalva.innerHTML = opcoes(carregada?.id);
        nome.value = carregada?.nome ?? "";
        btApagar.disabled = !carregada;
        const { sel, ausentes } = separarSalva(carregada, fi);
        mostrarAusentes(ausentes);
        // uma salva mostra só os dela marcados; "nova" começa vazia
        so.checked = !!carregada && sel.size > 0;
        marcar(sel);
      };
      mostrarAusentes(carregada ? separarSalva(carregada, fi).ausentes : []);
      selSalva.addEventListener("change", () => carregar(salvas.find((s) => String(s.id) === selSalva.value)));
      $("[data-sim-nova]", form).addEventListener("click", () => carregar(null));
      btApagar.addEventListener("click", async () => {
        if (!carregada || !confirm(`Apagar a simulação "${carregada.nome}"? Não dá para desfazer.`)) return;
        try { await apagar(carregada); salvas = salvas.filter((x) => x.id !== carregada.id); carregar(null); toast("Simulação apagada."); } catch (e) { toast(e.message, "erro"); }
      });
      $("[data-sim-salvar]", form).addEventListener("click", async (ev) => {
        const n = nome.value.trim();
        if (!n) { nome.focus(); toast("Dê um nome para a simulação.", "erro"); return; }
        const sel = marcados();
        if (!sel.size) { toast("Marque pelo menos um contrato para salvar.", "erro"); return; }
        // mesmo nome de outra salva: atualiza aquela (depois de confirmar)
        const mesmoNome = salvas.find((s) => s.nome.trim().toLowerCase() === n.toLowerCase());
        let id = carregada && carregada.nome.trim().toLowerCase() === n.toLowerCase() ? carregada.id : null;
        if (!id && mesmoNome) {
          if (!confirm(`Já existe a simulação "${mesmoNome.nome}". Substituir pelos contratos marcados agora?`)) return;
          id = mesmoNome.id;
        }
        // guarda os marcados e mantém os que já tinham saído da posição (aparecem esmaecidos)
        const ausentes = id ? separarSalva(salvas.find((s) => s.id === id), fi).ausentes : [];
        const contratos = [...[...sel].map((k) => retratoSim(porK.get(k))), ...ausentes];
        const bt = ev.currentTarget;
        bt.disabled = true;
        try {
          const s = await salvar({ id, nome: n, contratos });
          salvas = [...salvas.filter((x) => x.id !== s.id), s].sort((a, b) => a.nome.localeCompare(b.nome));
          carregada = s;
          selSalva.innerHTML = opcoes(s.id);
          btApagar.disabled = false;
          toast(`Simulação "${s.nome}" salva com ${fmtN(sel.size)} ${sel.size === 1 ? "contrato" : "contratos"}.`);
        } catch (e) { toast(e.message, "erro"); } finally { bt.disabled = false; }
      });
      $("[data-sim-imagem]", form).addEventListener("click", (ev) => {
        const sel = marcados();
        if (!sel.size) { toast("Marque pelo menos um contrato para salvar a imagem.", "erro"); return; }
        const n = nome.value.trim() || carregada?.nome || "";
        const ausentes = carregada ? separarSalva(carregada, fi).ausentes : [];
        salvarImagemSimulacao(ev.currentTarget, { nome: n, contratos: [...sel].map((k) => porK.get(k)).filter(Boolean), ausentes, clientes, carga, fixacao });
      });
      // colar números de contrato: marca os que estão em aberto
      $("[data-sim-marcar-colados]", form).addEventListener("click", () => {
        const texto = $("[data-sim-colar]", form).value.toUpperCase();
        const fichas = new Set(texto.split(/[\s,;|]+/).map((t) => t.trim()).filter(Boolean));
        let n = 0;
        for (const tr of linhas) {
          const c = porK.get(caixa(tr).value);
          if (c && fichas.has(String(c.chave).toUpperCase()) && !caixa(tr).checked) { caixa(tr).checked = true; n++; }
        }
        $("[data-sim-colar-res]", form).textContent = n ? `${fmtN(n)} ${n === 1 ? "contrato marcado" : "contratos marcados"}.` : "Nenhum contrato em aberto encontrado nesse texto.";
        contar(); filtrar();
      });
      busca.addEventListener("input", filtrar);
      [busca, nome].forEach((el) => el.addEventListener("keydown", (e) => { if (e.key === "Enter") e.preventDefault(); }));
      [tipo, esp, so, fixSel].forEach((el) => el.addEventListener("change", filtrar));
      form.addEventListener("change", (e) => { if (e.target.name === "sim") contar(); });
      $("[data-sim-limpar]", form).addEventListener("click", () => marcar(new Set()));
      filtrar(); contar();
    },
    onSubmit(form) {
      const sel = new Set($$('input[name="sim"]:checked', form).map((i) => i.value));
      aplicar(sel, sel.size ? carregada : null);
    },
  });
  $$(".modal").at(-1)?.classList.add("pos");
}
// faixa em cima da matriz enquanto a simulação está ligada
function faixaSimulacao(fi, sim, clientes, salva) {
  if (!sim?.size || !fi) return "";
  const lista = contratosSimulaveis(fi).filter((c) => sim.has(c.k));
  const ef = efeitoSimulacao(fi, sim);
  const { sel, ausentes } = salva ? separarSalva(salva, fi) : { sel: null, ausentes: [] };
  const alterada = !!sel && (sel.size !== sim.size || [...sim].some((k) => !sel.has(k)));
  return `<section class="pos-card pos-adm" data-sem-traducao style="border-left:4px solid #c99a06;background:rgba(201,154,6,.08)">
    <div class="pos-card-h pos-card-h-linha"><div><h2>${icon("alert")} ${salva ? `Simulação: ${esc(salva.nome)}` : "Simulação não salva"} · ${fmtN(lista.length)} ${lista.length === 1 ? "contrato retirado" : "contratos retirados"}
        ${alterada ? `<span class="tag" style="margin-left:6px">alterada, não salva</span>` : ""}</h2>
      <p class="muted">A matriz abaixo mostra a posição <b>sem</b> esses contratos. É só na sua tela: a posição publicada não muda e os outros usuários não veem.</p>
      <p style="margin:4px 0 0">Efeito no total: Arábica <b>${fmtEfeito(ef.arabica)}</b> sacas · Conilon <b>${fmtEfeito(ef.conilon)}</b> sacas</p></div>
      <div class="pos-acoes"><button type="button" class="btn" data-sim-editar>${salva ? "Editar / salvar" : "Editar / salvar com nome"}</button><button type="button" class="btn btn-primary" data-sim-desfazer>Desfazer (posição original)</button></div></div>
    <details class="fut-hist"><summary class="pos-comp-h">Contratos retirados <span class="muted">· ${fmtN(lista.length)}</span></summary>
      <div class="tabela-wrap"><table class="tabela tabela-num">
        <thead><tr><th>Tipo</th><th>Contrato</th><th>Contraparte</th><th>Cliente final</th><th>Padrão</th><th>Período</th><th class="num">Sacas</th><th class="num">Efeito</th></tr></thead>
        <tbody>${lista.map((c) => `<tr><td>${ROT_TIPO_SIM[c.tipo]}</td><td>${esc(c.chave)}</td><td style="white-space:normal">${esc(c.parceiro ?? "—")}</td>
          <td style="white-space:normal">${esc((c.tipo === "v" && clientes?.get(c.chave)) || "—")}</td><td>${esc([...c.padroes].join(", "))}</td><td>${esc(periodoSim(c))}</td>
          ${celNum(Math.abs(c.v))}${celNum(-c.v, { forte: true })}</tr>`).join("")}</tbody>
      </table></div></details>
    ${tabelaAusentes(ausentes)}
  </section>`;
}

async function abrirComposicao(ctx, estado, { rotulo, qualidades, i, mes, valor }) {
  if (!ctx?.api?.positionDetalhe) return;
  if (ctx.historico) { avisoSemContratos(ctx); return; }
  try {
    composicaoCache ??= ctx.api.positionDetalhe(["fisica_itens"]).then((d) => d.fisica_itens ?? null);
    peneirasCache ??= lerPeneiras(ctx).catch(() => ({}));
    const [fi, peneiras, clientes] = await Promise.all([composicaoCache, peneirasCache, carregarClientes(ctx)]);
    const peneiraDe = (l) => peneiras[l.tipo]?.get(l.chave) ?? null;
    const dados = fi?.[estado.especie === "conilon" ? "conilon" : "arabica"];
    if (!dados) throw new Error("Upload the Position again (or update from Digisul) to see what makes up each number.");
    const ligados = estado.comps.size ? COMPS_FISICA.map(([k]) => k).filter((k) => estado.comps.has(k)) : COMPS_FISICA.map(([k]) => k);
    const comps = new Set(ligados.map((k) => COMPONENTES_FIS.indexOf(k)));
    const qs = new Set(qualidades);
    // com a simulação ligada, os contratos retirados não entram (a célula também está sem eles)
    const itens = dados.itens.filter((x) => qs.has(x[0]) && x[2] <= i && comps.has(x[1]) && !estado.sim?.has(chaveSim(x)));
    // por componente; dentro dele, uma linha por contrato/lote (soma dos meses)
    const secoes = [0, 1, 2, 3].filter((c) => comps.has(c)).map((c) => {
      const porChave = new Map();
      for (const x of itens.filter((y) => y[1] === c)) {
        const k = `${x[4]}|${x[0]}`;
        const l = porChave.get(k) ?? porChave.set(k, { tipo: x[3], chave: x[4], parceiro: x[5], padrao: x[0], meses: new Set(), v: 0 }).get(k);
        l.meses.add(x[2]); l.v += x[6];
      }
      const todas = [...porChave.values()].filter((l) => Math.abs(l.v) > 1e-6);
      const linhas = todas.filter((l) => Math.abs(l.v) >= 0.5).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
      // resíduos de menos de meia saca ficam numa linha só, para a soma bater com a célula
      const miudos = todas.filter((l) => Math.abs(l.v) < 0.5);
      const vMiudos = miudos.reduce((s, l) => s + l.v, 0);
      if (miudos.length && Math.abs(vMiudos) >= 0.005) {
        linhas.push({ tipo: miudos[0].tipo, chave: `${miudos.length} × < ½`, parceiro: tr("Remainders under half a bag"), padrao: "", meses: new Set(miudos.flatMap((l) => [...l.meses])), v: vMiudos });
      }
      return { c, linhas, total: todas.reduce((s, l) => s + l.v, 0) };
    }).filter((s) => s.linhas.length);
    const total = secoes.reduce((s, x) => s + x.total, 0);
    const variasQ = qs.size > 1;
    const mesesTxt = (l) => [...l.meses].sort((a, b) => a - b).map((m) => mesLongo(dados.meses[m])).join(", ");
    modal({
      titulo: `${rotulo} · ${mesLongo(mes)}`,
      largura: "modal-xl",
      corpo: `${estado.sim?.size ? `<p class="pos-nota pos-cmp-aviso" data-sem-traducao>${icon("alert")} <span>Simulação ligada: os ${fmtN(estado.sim.size)} contratos retirados não aparecem aqui.</span></p>` : ""}
        <p><span>Accumulated position up to</span> <b>${esc(mesLongo(mes))}</b>: <strong class="pos-alt-ef">${esc(valor)}</strong> <span>bags</span></p>
        <div class="pos-alt-resumo">${secoes.map((s) => `<span>${esc(tr(ROT_COMP_FIS[s.c]))}: <strong class="pos-alt-ef">${fmtN(Math.round(s.total))}</strong></span>`).join("")}${secoes.length > 1 ? `<span class="muted">Click + to open each section.</span>` : ""}</div>
        ${barraSoMes(`Show only ${mesLongo(mes)}`, "Highlighted rows fall in this month; faded rows are from earlier months and count in the accumulated position.")}
        ${valor && Math.abs(Math.abs(total) - (Number(String(valor).replace(/[^\d]/g, "")) || 0)) > 1
          ? `<p class="muted pos-nota">${icon("info")} Sum of the lines: ${fmtN(Math.round(total))} bags.</p>` : ""}
        ${secoes.map((s) => {
          const [rotChave, rotParc] = ROT_ID_FIS[s.linhas[0].tipo];
          const comPeneira = s.linhas.some((l) => peneiraDe(l));
          return `<details class="fut-hist"${secoes.length === 1 ? " open" : ""}${s.linhas.some((l) => l.meses.has(i)) ? "" : " data-sem-mes"}><summary class="pos-comp-h">${tr(ROT_COMP_FIS[s.c])} <span class="muted">· ${s.linhas.length} · ${fmtN(Math.round(s.total))} bags · this month: ${s.linhas.filter((l) => l.meses.has(i)).length} · ${fmtN(Math.round(somaDoMes(s.linhas, i)))} bags</span></summary>
          <div class="tabela-wrap"><table class="tabela tabela-num">
            <thead><tr><th>${rotChave}</th><th>${rotParc}</th>${s.linhas[0].tipo === "v" ? "<th>End client</th>" : ""}${variasQ ? "<th>Quality</th>" : ""}${comPeneira ? "<th>Sieve</th>" : ""}${s.c ? "<th>Month</th>" : ""}<th class="num">Bags</th></tr></thead>
            <tbody>${s.linhas.map((l) => `<tr${attrLinhaMes(l, i)}><td>${esc(l.chave ?? "—")}</td><td>${esc(l.parceiro ?? "—")}</td>${l.tipo === "v" ? `<td>${esc(clientes.get(l.chave) ?? "—")}</td>` : ""}${variasQ ? `<td>${esc(l.padrao)}</td>` : ""}${comPeneira ? `<td class="pos-peneira">${esc(fmtPeneira(peneiraDe(l)))}</td>` : ""}${s.c ? `<td>${esc(mesesTxt(l))}</td>` : ""}${celNum(l.v)}</tr>`).join("")}</tbody>
          </table></div></details>`;
        }).join("") || `<p class="muted">No contracts or lots in this cell.</p>`}`,
    });
    // os negativos do modal também ficam em vermelho
    const m = $$(".modal").at(-1);
    if (m) { m.classList.add("pos"); marcarNegativos(m); ligarSoMes(m); }
  } catch (e) {
    composicaoCache = null; peneirasCache = null;
    toast(e.message, "erro");
  }
}

// Contratos abertos que ficam fora do long/short (resumo.fisica.fora, de foraDaMatriz):
// sem data, data fora do período da matriz ou sem padrão. Sempre visível, com a lista aberta.
const MOTIVO_FORA = {
  sem_data: (x) => `sem ${x.tipo === "c" ? "data de vencimento (Vencimento)" : x.tipo === "v" ? "data de embarque (Embarque)" : "data de entrega (Prev. Embarque)"}`,
  antes: () => "data antes do primeiro mês da matriz",
  depois: () => "data depois do último mês da matriz",
  sem_padrao: () => "sem padrão (Padrão)",
  padrao_fora: (x) => `o padrão ${x.padrao} não tem coluna na matriz de Arábica${x.tipo === "c" ? " (só a parte exportável se perde; a quebra vai para o Low Grades Code)" : ""}`,
  parte_exp: (x) => `padrão low grade ${x.padrao} com quebra abaixo de 100%: a parte exportável não tem coluna (só a quebra conta)`,
};
// Contratos em aberto com entregue + a entregar acima das sacas contratadas (ex.: aumento lançado
// no Digisul depois de entregar tudo). Aparece no topo da Physical e da Open Contracts (só admin e quem publica).
function alertaSaldoAcima(lista) {
  if (!lista?.length) return "";
  const total = lista.reduce((s, x) => s + x.excesso, 0);
  return `<div class="pos-alerta" role="alert" style="margin:0 0 8px">${icon("alert")}
    <div><strong>Saldo acima do contrato · ${fmtN(lista.length)} ${lista.length === 1 ? "contrato" : "contratos"} · ${fmtN(Math.round(total))} sacas</strong> —
      entregue + a entregar passa das sacas contratadas. Confira no Digisul se um aumento ou uma entrega foi lançado por engano: o saldo conta na posição física.
      <div class="tabela-wrap" style="margin-top:6px"><table class="tabela tabela-num">
        <thead><tr><th>Tipo</th><th>Contrato</th><th>Contraparte</th><th>Qualidade</th>
          <th class="num">Contratado</th><th class="num">Entregue</th><th class="num">A entregar</th><th class="num">Acima do contrato</th><th></th></tr></thead>
        <tbody>${lista.map((x) => `<tr><td>${ROT_TIPO_PT[x.tipo]}</td><td>${esc(x.contrato)}</td><td>${esc(x.parceiro ?? "—")}</td><td>${esc(x.padrao ?? "—")}</td>
          ${celNum(x.sacas)}${celNum(x.entregue)}${celNum(x.a_entregar)}${celNum(x.excesso, { forte: true })}
          <td>${x.tudo_entregue ? `<span class="tag tag-critico">Tudo entregue, sobrou saldo</span>` : `<span class="tag">Saldo acima do contrato</span>`}</td></tr>`).join("")}</tbody>
      </table></div>
    </div></div>`;
}

// só os da espécie na tela (Arábica ou Conilon); os da outra viram uma linha de aviso
function alertaForaMatriz(todos, especie) {
  const esp = especie === "conilon" ? "C" : "A";
  const fora = (todos ?? []).filter((x) => x.especie === esp), outros = (todos ?? []).filter((x) => x.especie !== esp);
  const nomeOutra = esp === "C" ? "Arábica" : "Conilon";
  const avisoOutra = outros.length ? `${fmtN(outros.length)} ${outros.length === 1 ? "contrato" : "contratos"} (${fmtN(Math.round(outros.reduce((s, x) => s + x.sacas, 0)))} sacas) fora do long/short de ${nomeOutra} — troque para ${nomeOutra} para ${outros.length === 1 ? "vê-lo" : "vê-los"}.` : "";
  if (!fora.length) return avisoOutra ? `<p class="pos-nota pos-cmp-aviso" style="margin:0 0 8px">${icon("alert")} <span>${avisoOutra}</span></p>` : "";
  const total = fora.reduce((s, x) => s + x.sacas, 0);
  const sinal = (x) => (x.tipo === "c" ? x.sacas : -x.sacas);
  return `<div class="pos-alerta pos-fora" role="alert" style="margin:0 0 8px">${icon("alert")}
    <div><strong>${fora.length} ${fora.length === 1 ? "contrato aberto" : "contratos abertos"} de ${esp === "C" ? "Conilon" : "Arábica"} ${fora.length === 1 ? "está" : "estão"} fora do long/short · ${fmtN(Math.round(total))} sacas</strong> —
      a matriz coloca cada contrato na coluna do seu padrão e no mês da sua data, então essas sacas não contam em lugar nenhum. Corrija o campo no Digisul e elas entram na próxima atualização.
      <details class="pos-fora-lista"${fora.length <= 8 ? " open" : ""}><summary>${fora.length <= 8 ? "Contratos" : `Ver os ${fora.length} contratos`}</summary>
      <div class="tabela-wrap"><table class="tabela tabela-num">
        <thead><tr><th>Tipo</th><th>Contrato</th><th>Contraparte</th><th>Qualidade</th><th class="num">Sacas</th><th class="num">Efeito se contasse</th><th>Problema</th></tr></thead>
        <tbody>${fora.map((x) => `<tr><td>${ROT_TIPO_PT[x.tipo]}</td><td>${esc(x.contrato)}</td><td>${esc(x.parceiro ?? "—")}</td>
          <td>${esc(x.padrao ?? "—")}</td>${celNum(x.sacas)}${celNum(sinal(x), { forte: true })}
          <td>${esc(MOTIVO_FORA[x.motivo]?.(x) ?? x.motivo)}${x.data && x.motivo !== "sem_data" ? ` (${esc(fmtData(x.data))})` : ""}</td></tr>`).join("")}</tbody>
      </table></div></details>
      ${avisoOutra ? `<p class="muted" style="margin-top:6px">${avisoOutra}</p>` : ""}
    </div></div>`;
}

async function painelFisica(alvo, carga, ctx) {
  composicaoCache = null; peneirasCache = null; clientesCache = null;
  const f = carga.resumo.fisica;
  const grupos = ["exportable", "lowgrade"].filter((k) => f[k]);
  let grupo = grupos[0];
  // segmentação começa com os quatro componentes ligados; período do mês da posição até o fim
  const estado = {
    comps: new Set(COMPS_FISICA.map(([k]) => k)), recolhidos: new Set(), especie: "arabica",
    mesRef: String(carga.data_ref ?? "").slice(0, 7), de: null, ate: null,
    // aba Por peneira: só admin e quem publica, e só na posição mais recente (a que guarda os contratos)
    vista: "padrao", podePeneira: !ctx.historico, padraoPen: "", classePen: "", peneirasSel: new Set(), penAberto: false,
    // simulação de retirar contratos: só o admin (só na memória desta tela)
    podeSimular: !!ctx.admin && !ctx.historico, sim: new Set(),
    // simulações salvas (banco, só admin) e a que está ligada (null = não salva)
    simSalvas: [], simSalva: null,
  };
  let penBase = null, penErro = null, pen = null, simFi = null, simClientes = null;
  // contratos de cada número + clientes finais (uma vez por tela)
  const prepararSim = async () => {
    composicaoCache ??= ctx.api.positionDetalhe(["fisica_itens"]).then((d) => d.fisica_itens ?? null);
    const [fi, clientes] = await Promise.all([composicaoCache, carregarClientes(ctx)]);
    if (!fi) throw new Error("Atualize a Position pelo Digisul para simular: os contratos de cada número só ficam guardados na posição mais recente.");
    simFi = fi; simClientes = clientes;
  };
  const ligarSim = (sel, salva) => { estado.sim = sel; estado.simSalva = sel.size ? salva ?? null : null; desenhar(); };
  const abrirSim = async (ev) => {
    const btn = ev?.currentTarget;
    if (btn) btn.disabled = true;
    try {
      await prepararSim();
      abrirSimulacao({
        fi: simFi, sim: estado.sim, clientes: simClientes, especie: estado.especie, salvas: estado.simSalvas, atual: estado.simSalva, carga,
        fixacao: await carregarFixacao(ctx),
        salvar: async (dados) => {
          const s = await ctx.api.salvarPositionSimulacao(dados);
          estado.simSalvas = [...estado.simSalvas.filter((x) => x.id !== s.id), s].sort((a, b) => a.nome.localeCompare(b.nome));
          if (estado.simSalva?.id === s.id) estado.simSalva = s;
          desenhar();
          return s;
        },
        apagar: async (s) => {
          await ctx.api.apagarPositionSimulacao(s.id);
          estado.simSalvas = estado.simSalvas.filter((x) => x.id !== s.id);
          if (estado.simSalva?.id === s.id) estado.simSalva = null;
          desenhar();
        },
        aplicar: ligarSim,
      });
    } catch (e) { composicaoCache = null; toast(e.message, "erro"); } finally { if (btn?.isConnected) btn.disabled = false; }
  };
  // seletor da barra: liga uma salva (com os contratos que ainda estão em aberto) ou volta à original
  const escolherSim = async (valor) => {
    if (!valor) { ligarSim(new Set(), null); return; }
    if (valor === "nao-salva") return;
    const s = estado.simSalvas.find((x) => String(x.id) === valor);
    if (!s) return;
    try {
      await prepararSim();
      const { sel, ausentes } = separarSalva(s, simFi);
      if (!sel.size) { toast(`Nenhum contrato de "${s.nome}" está mais em aberto na posição.`, "erro"); desenhar(); return; }
      ligarSim(sel, s);
      if (ausentes.length) toast(`${fmtN(ausentes.length)} ${ausentes.length === 1 ? "contrato não está" : "contratos não estão"} mais em aberto e ${ausentes.length === 1 ? "ficou" : "ficaram"} fora da simulação.`);
    } catch (e) { composicaoCache = null; toast(e.message, "erro"); desenhar(); }
  };
  if (estado.podeSimular && ctx.api.positionSimulacoes) {
    ctx.api.positionSimulacoes().then((l) => { estado.simSalvas = l ?? []; if (l?.length && alvo.isConnected) desenhar(); }).catch(() => {});
  }
  const carregarPeneiras = async () => {
    try {
      composicaoCache ??= ctx.api.positionDetalhe(["fisica_itens"]).then((d) => d.fisica_itens ?? null);
      peneirasCache ??= lerPeneiras(ctx);
      const [fi, peneiras] = await Promise.all([composicaoCache, peneirasCache]);
      if (!fi) throw new Error("Screens are only available for the latest Position updated from Digisul.");
      penBase = { fi, peneiras };
    } catch (e) { composicaoCache = null; peneirasCache = null; penErro = e.message; }
    desenhar();
  };
  const mesesMatriz = () => (pen?.d ? pen.d.meses : estado.especie === "conilon" ? f.conilon?.meses : f.componentes?.meses ?? f.qualidades?.com.map((l) => l.mes)) ?? [];
  // contratos com saldo acima do contratado (só a posição mais recente guarda os contratos)
  // alertas, posição por mês e o que mudou: só admin e quem publica a Position (ctx.ve); os demais veem só a matriz
  const saldoAcima = ctx.historico || !ctx.ve ? [] : await ctx.api.positionDetalhe(["purchases", "intsales"]).then(saldoAcimaDoContrato).catch(() => []);
  const NOME_GRUPO_PT = { exportable: "Exportável", lowgrade: "Low Grade" };
  let fTela = f; // a física na tela (com a simulação, sem os contratos retirados)

  const desenhar = () => {
    const b = f[grupo];
    const minMes = minimizados.has("fisicaMes");
    const simAtiva = estado.sim.size > 0 && !!simFi;
    fTela = simAtiva ? fisicaSimulada(f, simFi, estado.sim) : f;
    pen = estado.vista === "peneira" ? { d: penBase ? dadosPeneira(simAtiva ? fiSimulado(penBase.fi, estado.sim) : penBase.fi, penBase.peneiras, estado, classeDoPadrao(f, estado.especie)) : null, erro: penErro } : null;
    alvo.innerHTML = `
    ${ctx.ve ? blocoAlertas("alertasFisica", [alertaSaldoAcima(saldoAcima), alertaForaMatriz(f.fora, estado.especie)]) : ""}
    ${simAtiva ? faixaSimulacao(simFi, estado.sim, simClientes, estado.simSalva) : ""}
    ${matrizPorPadrao(fTela, estado, pen)}
    ${pen?.d && ctx.ve ? legendaPeneiras(pen.d) : ""}
    ${ctx.ve ? `<section class="pos-card pos-adm" data-sem-traducao>
      <div class="pos-card-h pos-card-h-linha"><div><h2>Posição física por mês · ${NOME_GRUPO_PT[grupo]}</h2>
        <p class="muted">${minMes ? "Minimizado." : "Estoque, compras e vendas (exportação + mercado interno) de cada mês, e a posição física líquida acumulada."}</p></div>
        <div class="pos-acoes">${minMes ? "" : segmentos("segGrupo", grupos.map((k) => [k, NOME_GRUPO_PT[k]]), grupo)}${botaoMinimizar("fisicaMes")}</div></div>
      ${minMes ? "" : `<div class="tabela-wrap pos-tabela"><table class="tabela tabela-num">
        <thead><tr><th>Mês</th><th>Estoque</th><th>Compras</th><th>Vendas exp.</th><th>Vendas internas</th><th>Líquido (acumulado)</th></tr></thead>
        <tbody>${b.meses.map((m) => `<tr><td>${fmtMes(m.mes)}</td>${celNum(m.inventory)}${celNum(m.purchases)}${celNum(m.exp_sales)}${celNum(m.domestic_sales)}${celNum(m.net, { forte: true })}</tr>`).join("")}</tbody>
        ${b.total ? `<tfoot><tr class="total"><th scope="row">Total</th>${celNum(b.total.inventory, { forte: true })}${celNum(b.total.purchases, { forte: true })}${celNum(b.total.exp_sales, { forte: true })}${celNum(b.total.domestic_sales, { forte: true })}${celNum(b.total.net, { forte: true })}</tr></tfoot>` : ""}
      </table></div>`}
    </section>
    ${cardAlteracoes(carga.resumo, { especie: estado.especie === "conilon" ? "C" : "A" }, estado.especie === "conilon" ? "Conilon" : "Arábica")}` : ""}`;

    ligarMinimizar(alvo, desenhar);

    ligarAlteracoes(alvo, desenhar);
    ligarSegmentos(alvo, "segGrupo", (k) => { grupo = k; desenhar(); });
    $$("[data-comp]", alvo).forEach((b2) => b2.addEventListener("click", () => {
      const k = b2.dataset.comp;
      if (estado.comps.has(k)) estado.comps.delete(k); else estado.comps.add(k);
      desenhar();
    }));
    $$("[data-grupo]", alvo).forEach((b2) => b2.addEventListener("click", () => {
      const g = b2.dataset.grupo;
      if (estado.recolhidos.has(g)) estado.recolhidos.delete(g); else estado.recolhidos.add(g);
      desenhar();
    }));
    $$("[data-especie]", alvo).forEach((b2) => b2.addEventListener("click", () => {
      if (estado.especie === b2.dataset.especie) return;
      estado.especie = b2.dataset.especie;
      estado.recolhidos.clear();
      desenhar();
    }));
    $$("[data-vista]", alvo).forEach((b2) => b2.addEventListener("click", () => {
      if (estado.vista === b2.dataset.vista) return;
      estado.vista = b2.dataset.vista;
      estado.recolhidos.clear();
      desenhar();
      if (estado.vista === "peneira" && !penBase && !penErro) carregarPeneiras();
    }));
    // clique num número da matriz: contratos e lotes que formam aquele saldo
    $$(".pbi-cel", alvo).forEach((td) => td.addEventListener("click", () => {
      const cel = { rotulo: td.dataset.g, qualidades: td.dataset.qs.split(",").filter(Boolean), i: Number(td.dataset.i),
        mes: mesesMatriz()[Number(td.dataset.i)], valor: td.textContent.trim() };
      if (pen?.d) { const d = pen.d; carregarClientes(ctx).then((cli) => abrirComposicaoPeneira(d, cel, cli)); } else abrirComposicao(ctx, estado, cel);
    }));
    $("#pbiImagem", alvo)?.addEventListener("click", (ev) => salvarImagemFisica(ev.currentTarget, fTela, estado, carga, ctx));
    $("[data-sim-abrir]", alvo)?.addEventListener("click", abrirSim);
    $("[data-sim-editar]", alvo)?.addEventListener("click", abrirSim);
    $("[data-sim-desfazer]", alvo)?.addEventListener("click", () => {
      const salva = estado.simSalva;
      ligarSim(new Set(), null);
      toast(salva ? `Posição original. "${salva.nome}" continua salva: escolha no seletor para ligar de novo.` : "Posição original.");
    });
    $("[data-sim-escolher]", alvo)?.addEventListener("change", (e) => escolherSim(e.target.value));
    $("#pbiPadraoPen", alvo)?.addEventListener("change", (e) => { estado.padraoPen = e.target.value; desenhar(); });
    $("#pbiClassePen", alvo)?.addEventListener("change", (e) => { estado.classePen = e.target.value; estado.padraoPen = ""; desenhar(); });
    // filtro de várias peneiras: cada marca redesenha e a lista continua aberta
    const multi = $("[data-pen-multi]", alvo);
    if (multi) {
      multi.addEventListener("toggle", () => { estado.penAberto = multi.open; });
      $$("input[data-meio]", multi).forEach((cx) => { cx.indeterminate = true; });
      const atual = () => new Set(pen?.d?.peneirasSel ?? []);
      $$("[data-pen]", multi).forEach((cx) => cx.addEventListener("change", () => {
        const s = atual();
        if (cx.checked) s.add(cx.dataset.pen); else s.delete(cx.dataset.pen);
        estado.peneirasSel = s; desenhar();
      }));
      $$("[data-pen-grupo]", multi).forEach((cx) => cx.addEventListener("change", () => {
        const s = atual(), g = pen?.d?.todasPeneiras.find((x) => x.nome === cx.dataset.penGrupo);
        for (const c of g?.qualidades ?? []) { if (cx.checked) s.add(c); else s.delete(c); }
        estado.peneirasSel = s; desenhar();
      }));
      $("[data-pen-limpar]", multi)?.addEventListener("click", () => { estado.peneirasSel = new Set(); desenhar(); });
    }
    $("#pbiDe", alvo)?.addEventListener("change", (e) => { estado.de = e.target.value; desenhar(); });
    $("#pbiAte", alvo)?.addEventListener("change", (e) => { estado.ate = e.target.value; desenhar(); });
    // − / + 1 mês: mexe no fim do período
    $$("[data-meses]", alvo).forEach((b2) => b2.addEventListener("click", () => {
      const ym = mesesMatriz().map((m) => m.slice(0, 7));
      const atual = $("#pbiAte", alvo)?.value ?? ym.at(-1);
      const i = ym.indexOf(atual) + Number(b2.dataset.meses);
      estado.de = $("#pbiDe", alvo)?.value ?? estado.de;
      estado.ate = ym[Math.max(ym.indexOf(estado.de), Math.min(ym.length - 1, i))];
      desenhar();
    }));
  };
  desenhar();
  // clique fora da lista de peneiras fecha a lista (sai sozinho quando a página troca)
  const fecharPeneiras = (e) => {
    if (!alvo.isConnected) { document.removeEventListener("click", fecharPeneiras); return; }
    if (!estado.penAberto || e.target.closest?.("[data-pen-multi]")) return;
    estado.penAberto = false;
    const m = $("[data-pen-multi]", alvo);
    if (m) m.open = false;
  };
  document.addEventListener("click", fecharPeneiras);
}

// Imagem da matriz por padrão: Arábica em cima e Conilon embaixo, com os filtros da tela
// (componentes, período, grupos recolhidos). Estilos em linha e sempre no tema claro,
// para a imagem sair igual qualquer que seja o tema de quem baixa.
const HTML2CANVAS_URL = "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js";
let html2canvasPromise = null;
function carregarHtml2canvas() {
  html2canvasPromise ??= new Promise((ok, falha) => {
    if (window.html2canvas) return ok(window.html2canvas);
    const s = document.createElement("script");
    s.src = HTML2CANVAS_URL;
    s.onload = () => ok(window.html2canvas);
    s.onerror = () => { html2canvasPromise = null; falha(new Error("Unable to load the image generator. Check your connection.")); };
    document.head.appendChild(s);
  });
  return html2canvasPromise;
}

async function salvarImagemFisica(botao, f, estado, carga, ctx) {
  botao.disabled = true;
  const caixa = document.createElement("div");
  try {
    const capturar = await carregarHtml2canvas();
    const cor = { texto: "#1b2e22", texto2: "#5a7a69", texto3: "#8aab97", borda: "#dde8e2", brand: "#2d4a3e",
      long: "#1e8a4c", short: "#c62828", nil: "#c9d3cd", fundoLong: "rgba(30, 138, 76, .12)", fundoShort: "rgba(198, 40, 40, .12)" };
    const th = (txt, extra = "", attrs = "") => `<th ${attrs} style="background:${cor.brand};color:#fff;font-weight:700;text-align:left;padding:7px 10px;white-space:nowrap;border-left:1px solid rgba(255,255,255,.12);${extra}">${txt}</th>`;
    const tdv = (v, total) => {
      const k = Math.abs(v) < 0.5 ? "nil" : v > 0 ? "long" : "short";
      const estilo = !total ? (k === "short" ? `color:${cor.short};` : "")
        : k === "nil" ? `color:${cor.texto3};font-weight:700;`
        : `color:${cor[k]};background:${k === "long" ? cor.fundoLong : cor.fundoShort};font-weight:700;`;
      return `<td style="text-align:right;padding:6px 10px;white-space:nowrap;${estilo}">${numPbi(v)}</td>`;
    };
    const tabela = (especie, titulo) => {
      const d = dadosMatriz(f, estado, especie);
      if (!d) return `<div style="padding:14px;color:${cor.texto2}">${esc(titulo)}: no data by standard in this Position.</div>`;
      const { meses, acumulado, grupos, totGrupo, ym, de, ate } = d;
      const fechado = (g) => estado.recolhidos.has(g.nome);
      const linhas = meses.map((m, i) => {
        if (ym[i] < de || ym[i] > ate) return "";
        let geral = 0;
        const cels = grupos.map((g) => {
          const t = totGrupo(g, i);
          geral += t;
          return `${fechado(g) ? "" : g.qualidades.map((c) => tdv(acumulado[c][i], false)).join("")}${tdv(t, true)}`;
        }).join("");
        return `<tr style="border-top:1px solid ${cor.borda}"><th style="text-align:left;font-weight:700;padding:6px 10px;white-space:nowrap;border-right:1px solid ${cor.borda}">${esc(mesLongo(m))}</th>${cels}${tdv(geral, true)}</tr>`;
      }).join("");
      return `<table style="border-collapse:collapse;width:100%;font-size:13px;font-variant-numeric:tabular-nums">
        <thead>
          <tr>${th(esc(titulo), "font-size:14px")}${grupos.map((g) => th(esc(g.nome), "font-size:14px", `colspan="${fechado(g) ? 1 : g.qualidades.length + 1}"`)).join("")}${th("Total", "font-size:14px;vertical-align:middle", `rowspan="2"`)}</tr>
          <tr>${th("MONTH")}${grupos.map((g) => (fechado(g) ? "" : g.qualidades.map((c) => th(esc(c))).join("")) + th("Total")).join("")}</tr>
        </thead>
        <tbody>${linhas}</tbody>
      </table>`;
    };
    const base = dadosMatriz(f, estado, "arabica") ?? dadosMatriz(f, estado, "conilon");
    const periodo = base ? `${mesLongo(`${base.de}-01`)} to ${mesLongo(`${base.ate}-01`)}` : "";
    const fonte = ctx.fonte === "api" ? "Digisul API" : "Spreadsheet";
    const quadro = (html) => `<div style="background:#fff;border:1px solid ${cor.borda};border-radius:10px;overflow:hidden;margin-top:14px">${html}</div>`;
    const leg = (k, rot) => `<span style="display:inline-flex;align-items:center;gap:5px"><i style="display:inline-block;width:11px;height:11px;background:${cor[k]}"></i>${rot}</span>`;

    caixa.setAttribute("data-sem-traducao", "");
    caixa.style.cssText = `position:fixed;left:-10000px;top:0;width:max-content;min-width:900px;padding:24px;background:#f0f4f2;color:${cor.texto};font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:13px;line-height:1.4`;
    caixa.innerHTML = `
      <div style="display:flex;align-items:center;gap:14px">
        <img src="assets/logo_brascof.png" alt="" style="height:40px">
        <div style="flex:1">
          <div style="font-size:19px;font-weight:700;color:${cor.brand}">Physical Position · accumulated net position by standard</div>
          <div style="font-size:12px;color:${cor.texto2}">Position as of ${esc(fmtData(carga.data_ref))} (${esc(fonte)}${carga.created_at ? `, ${esc(dataHoraBR(carga.created_at))}` : ""})
            · ${esc(formulaComps(base?.ligados ?? []))} · ${esc(periodo)} · all figures in 60 kg bags</div>
          ${estado.sim?.size ? `<div style="margin-top:4px;font-size:12px;font-weight:700;color:#8a6a00">SIMULAÇÃO: sem ${estado.sim.size} ${estado.sim.size === 1 ? "contrato retirado" : "contratos retirados"} (não é a posição publicada)</div>` : ""}
        </div>
        <div style="display:inline-flex;gap:12px;font-size:12px;color:${cor.texto2}">${leg("long", "LONG")}${leg("short", "SHORT")}${leg("nil", "NIL")}</div>
      </div>
      ${quadro(tabela("arabica", "ARÁBICA"))}
      ${quadro(tabela("conilon", "CONILON"))}`;
    document.body.appendChild(caixa);
    await Promise.all([...caixa.querySelectorAll("img")].map((i) => (i.complete ? null : new Promise((ok) => { i.onload = i.onerror = ok; }))));
    await document.fonts?.ready;
    const canvas = await capturar(caixa, { scale: 2, backgroundColor: "#f0f4f2", logging: false, useCORS: true });
    const a = document.createElement("a");
    a.download = `Physical Position ${carga.data_ref ?? ""}${estado.sim?.size ? " SIMULACAO" : ""}.png`.replace(" .png", ".png");
    a.href = canvas.toDataURL("image/png");
    a.click();
  } catch (e) {
    toast(e.message, "erro");
  } finally {
    caixa.remove();
    botao.disabled = false;
  }
}


// ---------------------------------------------------------------- Contracts
// lotes: inteiro quando a fração é desprezível (somas como 2611.97 viram 2,612)
const contratos = (n) => `${fmtN(n)} ${n === 1 ? "contract" : "contracts"}`;
// Diferencial das vendas de exportação: no sistema o do Conilon vem multiplicado
// por 100 (mesma correção do Power BI, "Diferencial Tratado")
const difExportacao = (r) => (r.diferencial != null && norm(r.especie) === "CONILON" ? r.diferencial / 100 : r.diferencial);
// O preço final (Vlr. Final) do Conilon vem igualmente ×100 — conferido contra o "Valor Contrato (US$)"
const precoExportacao = (r) => (r.vlr_final != null && norm(r.especie) === "CONILON" ? r.vlr_final / 100 : r.vlr_final);

const fmtLotes = (v) => (v == null ? "—" : Math.abs(v - Math.round(v)) < 0.05 ? fmtN(Math.round(v)) : fmtN(v, 1));

// quem fixa, do ponto de vista da Brascof
const QUEM_FIXA = {
  purchases: { COMPRADOR: "Brascof", VENDEDOR: "Supplier" },
  expsales: { EXPORTADOR: "Brascof", IMPORTADOR: "Importer" },
  intsales: { VENDEDOR: "Brascof", COMPRADOR: "Client" },
};

const COLS_FIX = [["fixador", "Fixed by", "quem"], ["lotes", "Lots", "l"], ["lotes_fixados", "Lots fixed", "l"],
  ["lotes_a_fixar", "Lots to fix", "l"], ["_prazo", "Fix by (FND)", "fx"]];

const TABELAS = {
  purchases: {
    titulo: "Purchases", saldo: ["a_entregar", "To deliver"],
    cols: [["contrato", "Contract"], ["fornecedor", "Supplier"], ["padrao", "Quality"], ["especie", "Species"], ["modalidade", "Type"],
      ["sacas", "Bags", "n"], ["a_entregar", "To deliver", "n"], ["prev_entrega", "Delivery", "d"], ["bolsa", "Exchange"],
      ["mes_bolsa", "Month", "m"], ["diferencial", "Diff", "n2"], ...COLS_FIX,
      ["preco", "Price R$/bag", "n2"], ["a_pagar", "To pay R$", "n"], ["certificador", "Certificate"]],
  },
  expsales: {
    titulo: "Export sales", saldo: ["saldo", "To ship"],
    cols: [["contrato", "Contract"], ["importador", "Importer"], ["padrao", "Quality"], ["especie", "Species"], ["sacas", "Bags", "n"],
      ["saldo", "To ship", "n"], ["prev_carga", "Est. loading", "d"], ["embarque", "Shipment", "m"], ["bolsa", "Exchange"],
      ["fixar_mes", "Month", "m"], ["diferencial", "Diff", "n2"], ...COLS_FIX,
      ["vlr_final", "Final price", "n2"], ["unidade", "Unit"], ["incoterm", "Incoterm"], ["certificacao", "Certificate"]],
  },
  intsales: {
    titulo: "Domestic sales", saldo: ["a_entregar", "To deliver"],
    cols: [["contrato", "Contract"], ["cliente", "Client"], ["padrao", "Quality"], ["especie", "Species"], ["modalidade", "Type"],
      ["sacas", "Bags", "n"], ["a_entregar", "To deliver", "n"], ["prev_embarque", "Est. shipment", "d"], ["bolsa", "Exchange"],
      ["fixar_mes", "Month", "m"], ...COLS_FIX, ["preco", "Price R$/bag", "n2"], ["a_receber", "To receive R$", "n"]],
  },
  inventory: {
    titulo: "Inventory", saldo: ["sacas", "Bags"],
    cols: [["lote", "Lot"], ["padrao", "Quality"], ["especie", "Species"], ["bebida", "Cup"], ["peneiras", "Screen"],
      ["sacas", "Bags", "n"], ["safra", "Crop"], ["armazem", "Warehouse"], ["certificador", "Certificate"],
      ["entrada", "Entry", "d"], ["custo", "Cost R$/bag", "n2"]],
  },
};

const NIVEL_FX = {
  vencido: ["critico", "alert", (d) => `${-d} d overdue`],
  urgente: ["alerta", "alert", (d) => (d === 0 ? "today" : `in ${d} d`)],
  breve: ["neutro", "clock", (d) => `in ${d} d`],
  ok: ["", "", (d) => `in ${d} d`],
};

function celula(r, k, tipo, aba) {
  const v = r[k];
  if (tipo === "fx") {
    const p = r._fx;
    if (!p) return `<td>—</td>`;
    const [cls, ic, rot] = NIVEL_FX[p.nivel];
    return `<td class="nowrap">${esc(fmtData(p.data))} <span class="fx ${cls ? `fx-${cls}` : ""}">${ic ? icon(ic) : ""}${esc(rot(p.dias))}</span></td>`;
  }
  if (tipo === "quem") {
    const quem = QUEM_FIXA[aba]?.[norm(v)];
    return `<td title="${esc(v ?? "")}">${esc(quem ?? v ?? "—")}</td>`;
  }
  const numerico = tipo === "n" || tipo === "n2" || tipo === "l";
  const txt = v == null ? "—" : tipo === "n" ? fmtN(v) : tipo === "n2" ? fmtN(v, 2) : tipo === "l" ? fmtLotes(v)
    : tipo === "d" ? fmtData(v) : tipo === "m" ? fmtMes(v) : v;
  return `<td class="${numerico ? "num" : ""} ${numerico && v < 0 ? "neg" : ""}">${esc(txt)}</td>`;
}

const FILTROS_FIX = [["", "All contracts"], ["afixar", "With lots to fix"], ["alerta", `Overdue or due within ${ALERTA_DIAS} days`],
  ["breve", `Due within ${AVISO_DIAS} days`], ["fixados", "Fully fixed"]];

function passaFiltroFix(r, filtro) {
  const p = r._fx;
  if (!filtro) return true;
  if (filtro === "afixar") return r.lotes_a_fixar > 0;
  if (filtro === "alerta") return p && (p.nivel === "vencido" || p.nivel === "urgente");
  if (filtro === "breve") return p && p.nivel !== "ok";
  if (filtro === "vencido" || filtro === "urgente") return p?.nivel === filtro;
  if (filtro === "fixados") return r.lotes > 0 && !(r.lotes_a_fixar > 0);
  return true;
}

async function painelContratos(alvo, carga, ctx) {
  let detalhes;
  try { detalhes = await ctx.api.positionDetalhe(["purchases", "expsales", "intsales", "inventory"]); }
  catch (e) { alvo.innerHTML = `<div class="vazio">${icon("lock")}<h3>Contracts unavailable</h3><p>${esc(e.message)}</p></div>`; return; }
  // prazo de fixação calculado uma vez por linha (a data de hoje muda o alerta, não o upload)
  for (const tipo of Object.keys(CAMPO_MES)) {
    for (const r of detalhes[tipo] ?? []) { r._fx = prazoFixacao(r, tipo); r._prazo = r._fx?.data ?? null; }
  }
  for (const r of detalhes.expsales ?? []) { r.diferencial = difExportacao(r); r.vlr_final = precoExportacao(r); }
  const temLotes = (detalhes.purchases ?? []).some((r) => "lotes_a_fixar" in r);
  const alertas = alertasFixacao(detalhes);
  const saldoAcima = ctx.ve ? saldoAcimaDoContrato(detalhes) : []; // só admin e quem publica
  // estufado e pendente de saída do estoque: Prev. Carga anterior a hoje e ainda com saldo
  // (vem da sincronização com o Digisul; null = ainda não há)
  const hoje = hojeIso();
  const logistica = await ctx.api.positionDetalheApi?.(["logistica"])
    .then((d) => (d.logistica ? d.logistica.filter((r) => r.prev_carga && r.prev_carga < hoje) : null)).catch(() => null);
  let aba = "purchases", busca = "", especie = "", qualidade = "", mes = "", fix = "", ordem = null;
  let bolsaSel = "NY", unidade = "lotes";
  const abas = () => [...Object.entries(TABELAS).map(([k, d]) => [k, `${d.titulo} (${(detalhes[k] ?? []).length})`]),
    ["bolsa", "By exchange month"],
    ...(logistica ? [["logistica", `Stuffed, pending stock exit (${logistica.length})`]] : [])];

  const desenhar = () => {
    if (aba === "bolsa") {
      alvo.innerHTML = painelBolsa(detalhes, carga.resumo.termm, { bolsa: bolsaSel, unidade }, abas());
      ligarSegmentos(alvo, "segAba", (k) => { aba = k; qualidade = ""; busca = ""; mes = ""; fix = ""; ordem = null; desenhar(); });
      ligarSegmentos(alvo, "segBolsaMes", (k) => { bolsaSel = k; desenhar(); });
      ligarSegmentos(alvo, "segUnidade", (k) => { unidade = k; desenhar(); });
      $$(".pos-cel-clic", alvo).forEach((td) => td.addEventListener("click", () =>
        abrirContratosBolsa(detalhes, { bolsa: bolsaSel, unidade }, td.dataset.col, td.dataset.yms)));
      return;
    }
    if (aba === "logistica") {
      alvo.innerHTML = painelLogistica(logistica, { busca, especie, ordem }, abas());
      ligarSegmentos(alvo, "segAba", (k) => { aba = k; qualidade = ""; busca = ""; mes = ""; fix = ""; ordem = null; desenhar(); });
      const fb = $("#fBusca", alvo);
      fb.addEventListener("input", () => { busca = fb.value; desenhar(); $("#fBusca", alvo).focus(); $("#fBusca", alvo).setSelectionRange(busca.length, busca.length); });
      $("#fEspecie", alvo).addEventListener("change", (e) => { especie = e.target.value; desenhar(); });
      $$("[data-ordem]", alvo).forEach((b) => b.addEventListener("click", () => {
        const k = b.dataset.ordem;
        ordem = ordem?.[0] === k ? (ordem[1] > 0 ? [k, -1] : null) : [k, 1];
        desenhar();
      }));
      return;
    }
    const def = TABELAS[aba];
    const todas = detalhes[aba] ?? [];
    const campoMes = CAMPO_MES[aba];
    const ehFix = !!campoMes && temLotes;
    const qualidades = [...new Set(todas.map((r) => r.padrao).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    const meses = campoMes ? [...new Set(todas.map((r) => r[campoMes]?.slice(0, 7)).filter(Boolean))].sort() : [];
    const t = busca.toLowerCase();
    // linhas com os filtros comuns (sem o de fixação): base dos indicadores
    const base = todas.filter((r) => (!especie || norm(r.especie) === especie) && (!qualidade || r.padrao === qualidade)
      && (!mes || r[campoMes]?.slice(0, 7) === mes)
      && (!t || def.cols.some(([k]) => String(r[k] ?? "").toLowerCase().includes(t))));
    let linhas = ehFix ? base.filter((r) => passaFiltroFix(r, fix)) : base;
    if (ordem) {
      const [k, dir] = ordem;
      linhas = [...linhas].sort((a, b) => {
        const x = a[k], y = b[k];
        if (x == null) return 1; if (y == null) return -1;
        return (typeof x === "number" ? x - y : String(x).localeCompare(String(y), "en", { numeric: true })) * dir;
      });
    }
    const soma = (rows, k) => rows.reduce((s, r) => s + (r[k] ?? 0), 0);
    const [kSaldo, rotSaldo] = def.saldo;

    // indicadores de fixação (sobre as linhas já filtradas por espécie, qualidade, mês e busca)
    const comLotes = base.filter((r) => r.lotes > 0);
    const aFixar = base.filter((r) => r.lotes_a_fixar > 0);
    const lotesAFixar = soma(aFixar, "lotes_a_fixar"), lotesFixados = soma(comLotes, "lotes_fixados");
    const pct = lotesAFixar + lotesFixados ? Math.round((lotesFixados / (lotesAFixar + lotesFixados)) * 100) : null;
    const nivel = (n) => base.filter((r) => r._fx?.nivel === n);
    const [vencidos, urgentes, breves] = ["vencido", "urgente", "breve"].map(nivel);
    const tile = (chave, titulo, valor, sub, cls = "") => `<button type="button" class="pos-kpi pos-kpi-sm ${cls} ${fix === chave ? "on" : ""}" data-fix="${chave}" aria-pressed="${fix === chave}">
      <span class="pos-kpi-t">${titulo}</span><span class="pos-kpi-v">${valor}</span><span class="pos-kpi-s">${sub}</span></button>`;
    const lotesDe = (rows) => fmtLotes(soma(rows, "lotes_a_fixar"));

    const totalAlerta = alertas.vencido.c + alertas.urgente.c;
    const NOMES = { purchases: "purchases", expsales: "export sales", intsales: "domestic sales" };
    const porTipo = Object.keys(CAMPO_MES).map((k) => [k, (alertas.vencido.tipos[k] ?? 0) + (alertas.urgente.tipos[k] ?? 0)]).filter(([, n]) => n);

    alvo.innerHTML = `
    ${blocoAlertas("alertasContratos", [alertaSaldoAcima(saldoAcima)])}
    ${temLotes && totalAlerta ? `<div class="pos-alerta" role="alert">${icon("alert")}
      <div><strong>Fixation alert:</strong>
        ${alertas.vencido.c ? `${alertas.vencido.c} ${alertas.vencido.c === 1 ? "contract" : "contracts"} (${fmtLotes(alertas.vencido.l)} lots) past the first notice day` : ""}
        ${alertas.vencido.c && alertas.urgente.c ? " · " : ""}
        ${alertas.urgente.c ? `${alertas.urgente.c} ${alertas.urgente.c === 1 ? "contract" : "contracts"} (${fmtLotes(alertas.urgente.l)} lots) due within ${ALERTA_DIAS} days` : ""}
        <span class="pos-alerta-links">${porTipo.map(([k, n]) => `<button type="button" class="link" data-ver-alerta="${k}">${n} in ${NOMES[k]}</button>`).join("")}</span>
      </div></div>` : ""}
    <div class="pos-filtros">
      ${segmentos("segAba", abas(), aba)}
      <label class="busca sm">${icon("search")}<input type="search" id="fBusca" placeholder="Search contract, supplier…" value="${esc(busca)}"></label>
      <select id="fEspecie" aria-label="Species"><option value="">All species</option>
        <option value="ARABICA" ${especie === "ARABICA" ? "selected" : ""}>Arabica</option><option value="CONILON" ${especie === "CONILON" ? "selected" : ""}>Conilon</option></select>
      <select id="fQual" aria-label="Quality"><option value="">All qualities</option>${qualidades.map((q) => `<option ${q === qualidade ? "selected" : ""}>${esc(q)}</option>`).join("")}</select>
      ${campoMes ? `<select id="fMes" aria-label="Exchange month"><option value="">All months</option>${meses.map((m) => `<option value="${m}" ${m === mes ? "selected" : ""}>${fmtMes(m + "-01")}</option>`).join("")}</select>` : ""}
      ${ehFix ? `<select id="fFix" aria-label="Fixation">${FILTROS_FIX.map(([k, t2]) => `<option value="${k}" ${k === fix ? "selected" : ""}>${t2}</option>`).join("")}</select>` : ""}
    </div>
    ${ehFix ? `<div class="pos-kpis pos-kpis-fix">
      ${tile("afixar", "To fix", `${fmtLotes(lotesAFixar)} lots`, `${contratos(aFixar.length)} · ${fmtN(soma(aFixar, "a_fixar"))} bags`)}
      ${tile("fixados", "Fixed", `${fmtLotes(lotesFixados)} lots`, pct == null ? "No lots in these contracts" : `${pct}% of the lots fixed`)}
      ${tile("vencido", "Past first notice day", `${contratos(vencidos.length)}`, `${lotesDe(vencidos)} lots to fix`, vencidos.length ? "pos-kpi-critico" : "")}
      ${tile("urgente", `Due within ${ALERTA_DIAS} days`, `${contratos(urgentes.length)}`, `${lotesDe(urgentes)} lots to fix`, urgentes.length ? "pos-kpi-alerta" : "")}
      ${tile("breve", `Due in ${ALERTA_DIAS + 1}–${AVISO_DIAS} days`, `${contratos(breves.length)}`, `${lotesDe(breves)} lots to fix`)}
    </div>
    <p class="muted pos-nota">Fix by = estimated first notice day of the exchange month: NY 7 and London 4 business days before the first business day of the month (holidays not counted). Counts are for the filters above.</p>`
      : campoMes && !temLotes ? `<p class="muted pos-nota">${icon("info")} Upload the Position again to see the fixation indicators and alerts.</p>` : ""}
    <div class="pos-resumo">
      <span><strong>${fmtN(linhas.length)}</strong> ${aba === "inventory" ? "lots" : "contracts"}</span>
      <span><strong>${fmtN(soma(linhas, kSaldo))}</strong> bags ${rotSaldo.toLowerCase()}</span>
      <span class="muted">${aba === "inventory" ? "All lots in stock." : "Open contracts only (to deliver/ship, to fix or to pay/receive)."}</span>
    </div>
    <div class="tabela-wrap pos-tabela pos-contratos"><table class="tabela tabela-num">
      <thead><tr>${def.cols.map(([k, rot, tipo]) => `<th class="${["n", "n2", "l"].includes(tipo) ? "num" : ""}"><button type="button" class="ordenar" data-ordem="${k}">${esc(rot)}${ordem?.[0] === k ? (ordem[1] > 0 ? " ▲" : " ▼") : ""}</button></th>`).join("")}</tr></thead>
      <tbody>${linhas.length ? linhas.map((r) => `<tr class="${r._fx?.nivel === "vencido" || r._fx?.nivel === "urgente" ? "linha-alerta" : ""}">${def.cols.map(([k, , tipo]) => celula(r, k, tipo, aba)).join("")}</tr>`).join("")
        : `<tr><td colspan="${def.cols.length}" class="vazio-td">No contracts match these filters.</td></tr>`}</tbody>
    </table></div>`;

    ligarMinimizar(alvo, desenhar);
    ligarSegmentos(alvo, "segAba", (k) => { aba = k; qualidade = ""; busca = ""; mes = ""; fix = ""; ordem = null; desenhar(); });
    const fb = $("#fBusca", alvo);
    fb.addEventListener("input", () => { busca = fb.value; desenhar(); $("#fBusca", alvo).focus(); $("#fBusca", alvo).setSelectionRange(busca.length, busca.length); });
    $("#fEspecie", alvo).addEventListener("change", (e) => { especie = e.target.value; desenhar(); });
    $("#fQual", alvo).addEventListener("change", (e) => { qualidade = e.target.value; desenhar(); });
    $("#fMes", alvo)?.addEventListener("change", (e) => { mes = e.target.value; desenhar(); });
    $("#fFix", alvo)?.addEventListener("change", (e) => { fix = e.target.value; desenhar(); });
    $$("[data-fix]", alvo).forEach((b) => b.addEventListener("click", () => { fix = fix === b.dataset.fix ? "" : b.dataset.fix; desenhar(); }));
    $$("[data-ver-alerta]", alvo).forEach((b) => b.addEventListener("click", () => {
      aba = b.dataset.verAlerta; fix = "alerta"; busca = ""; qualidade = ""; mes = ""; ordem = ["_prazo", 1]; desenhar();
    }));
    $$("[data-ordem]", alvo).forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.ordem;
      ordem = ordem?.[0] === k ? (ordem[1] > 0 ? [k, -1] : null) : [k, 1];
      desenhar();
    }));
  };
  desenhar();
}

// Por mês da bolsa (Z26, H27…): comprado e vendido, fixado e a fixar, dos contratos em
// aberto, mais os futuros da TermM. Em lotes (padrão) ou em sacas.
const SACAS_POR_LOTE = { NY: 283.5, LONDRES: 500 / 3 };
const COD_MES_BOLSA = "FGHJKMNQUVXZ";
const codigoBolsa = (ym) => `${COD_MES_BOLSA[Number(ym.slice(5, 7)) - 1]}${ym.slice(2, 4)}`;

function painelBolsa(detalhes, termm, { bolsa, unidade }, abas) {
  const lote = SACAS_POR_LOTE[bolsa];
  const emLotes = unidade === "lotes";
  const meses = new Map();
  const linha = (ym) => meses.get(ym) ?? meses.set(ym, { ym, cT: 0, cF: 0, cA: 0, eT: 0, eF: 0, eA: 0, iT: 0, iF: 0, iA: 0, fut: 0 }).get(ym);
  // compras (c), vendas de exportação (e) e internas (i): total, fixado, a fixar
  for (const [tipo, p] of [["purchases", "c"], ["expsales", "e"], ["intsales", "i"]]) {
    for (const r of detalhes[tipo] ?? []) {
      const m = r[CAMPO_MES[tipo]];
      if (norm(r.bolsa) !== bolsa || !m) continue;
      const l = linha(m.slice(0, 7));
      if (emLotes) {
        l[p + "T"] += r.lotes ?? 0; l[p + "F"] += r.lotes_fixados ?? 0; l[p + "A"] += r.lotes_a_fixar ?? 0;
      } else {
        const aFixar = r.a_fixar ?? 0;
        l[p + "T"] += r.sacas ?? 0; l[p + "F"] += (r.sacas ?? 0) - aFixar; l[p + "A"] += aFixar;
      }
    }
  }
  // futuros: coluna FUTURES da TermM (sacas; NY = Arábica, Londres = Robusta)
  for (const m of termm?.[bolsa === "NY" ? "arabica" : "robusta"]?.meses ?? []) {
    if (!m.futures) continue;
    linha(m.mes.slice(0, 7)).fut += emLotes ? m.futures / lote : m.futures;
  }
  // meses já vencidos só aparecem se ainda houver o que fixar (aí ficam marcados)
  const mesAtual = hojeIso().slice(0, 7);
  const temAFixar = (l) => Math.abs(l.cA) > 0.05 || Math.abs(l.eA + l.iA) > 0.05;
  const lista = [...meses.values()].filter((l) => l.ym >= mesAtual || temAFixar(l)).sort((a, b) => a.ym.localeCompare(b.ym));
  const tot = lista.reduce((t, l) => { for (const k of Object.keys(t)) t[k] += l[k]; return t; },
    { cT: 0, cF: 0, cA: 0, eT: 0, eF: 0, eA: 0, iT: 0, iF: 0, iA: 0, fut: 0 });
  const f = (v) => (emLotes ? fmtLotes(v) : fmtN(v));
  // célula com número abre os contratos que a formam (abrirContratosBolsa); futuros não têm contrato
  const c = (v, forte = false, col = null, yms = "") => (Math.abs(v) < 0.05
    ? `<td class="num ${forte ? "forte" : ""}"><span class="zero">–</span></td>`
    : `<td class="num ${forte ? "forte" : ""}${col ? " pos-cel-clic" : ""}"${col ? ` data-col="${col}" data-yms="${yms}" title="${esc(tr("Click to see the contracts"))}"` : ""}>${f(v)}</td>`);
  const vendas = (l, k) => l["e" + k] + l["i" + k];
  const corpo = (l, total = false) => {
    const aFixar = l.cA - vendas(l, "A");
    const yms = total ? lista.map((x) => x.ym).join(",") : l.ym;
    return `${c(l.cT, total, "cT", yms)}${c(l.cF, total, "cF", yms)}${c(l.cA, total, "cA", yms)}
      ${c(vendas(l, "T"), total, "vT", yms).replace("<td ", `<td title="${esc(`${tr("Export")}: ${f(l.eT)} · ${tr("Domestic")}: ${f(l.iT)}`)}" `)}
      ${c(vendas(l, "F"), total, "vF", yms)}${c(vendas(l, "A"), total, "vA", yms)}${c(l.fut, total)}${c(aFixar, true, "net", yms)}`;
  };
  return `
    <div class="pos-filtros">
      ${segmentos("segAba", abas, "bolsa")}
      ${segmentos("segBolsaMes", [["NY", "NY (Arabica)"], ["LONDRES", "London (Robusta)"]], bolsa)}
      ${segmentos("segUnidade", [["lotes", "Lots"], ["sacas", "Bags"]], unidade)}
    </div>
    <p class="muted pos-nota">${icon("info")} <span>Open contracts by exchange month (purchases by "Mês Bolsa", sales by "Fixar Mês"). Sales are shown as positive quantities. Futures: net lots of the TermM (negative = sold). Net to fix = purchases to fix − sales to fix. Past months only appear while they still have lots to fix (marked in red).</span> <span>Click a number to see the contracts.</span></p>
    <div class="tabela-wrap pos-tabela"><table class="tabela tabela-num">
      <thead>
        <tr><th rowspan="2">Exchange month</th><th colspan="3">Purchases</th><th colspan="3">Sales (export + domestic)</th>
          <th rowspan="2">Futures</th><th rowspan="2">Net to fix</th></tr>
        <tr><th>Total</th><th>Fixed</th><th>To fix</th><th>Total</th><th>Fixed</th><th>To fix</th></tr>
      </thead>
      <tbody>${lista.length ? lista.map((l) => `<tr class="${l.ym < mesAtual ? "linha-alerta" : ""}"><td><strong>${codigoBolsa(l.ym)}</strong> <span class="muted">${esc(fmtMes(l.ym + "-01"))}</span></td>${corpo(l)}</tr>`).join("")
        : `<tr><td colspan="9" class="vazio-td">No open contracts for this exchange.</td></tr>`}</tbody>
      ${lista.length ? `<tfoot><tr class="total"><th scope="row">Total</th>${corpo(tot, true)}</tr></tfoot>` : ""}
    </table></div>`;
}

// Contratos atrás de uma célula do "por mês da bolsa": mesma conta do painel
// (lotes: Qtd. Lotes / Lotes Fixado / Lotes a Fixar; sacas: Sacas / Sacas − a fixar / a fixar)
const TIPOS_BOLSA = [["purchases", "Purchase", "fornecedor"], ["expsales", "Export", "importador"], ["intsales", "Domestic", "cliente"]];
function abrirContratosBolsa(detalhes, { bolsa, unidade }, col, yms) {
  const emLotes = unidade === "lotes";
  const meses = new Set(yms.split(","));
  const [lado, med] = col === "net" ? ["*", "A"] : [col[0], col[1]];
  const val = (r, k) => (emLotes
    ? ({ T: r.lotes, F: r.lotes_fixados, A: r.lotes_a_fixar }[k] ?? 0)
    : ({ T: r.sacas ?? 0, F: (r.sacas ?? 0) - (r.a_fixar ?? 0), A: r.a_fixar ?? 0 }[k]));
  const linhas = TIPOS_BOLSA.filter(([tipo]) => lado === "*" || (lado === "c") === (tipo === "purchases")).flatMap(([tipo, rot, parc]) =>
    (detalhes[tipo] ?? []).filter((r) => norm(r.bolsa) === bolsa && meses.has(r[CAMPO_MES[tipo]]?.slice(0, 7)) && Math.abs(val(r, med)) >= 0.005)
      .map((r) => ({ r, tipo, rot, parc: r[parc], sinal: col === "net" && tipo !== "purchases" ? -1 : 1 })));
  linhas.sort((a, b) => (a.tipo === "purchases" ? 0 : 1) - (b.tipo === "purchases" ? 0 : 1) || Math.abs(val(b.r, med)) - Math.abs(val(a.r, med)));
  const f = (v) => (emLotes ? fmtLotes(v) : fmtN(v));
  const soma = (k, comSinal = false) => linhas.reduce((s, x) => s + val(x.r, k) * (comSinal ? x.sinal : 1), 0);
  const rotCol = { T: "Total", F: "Fixed", A: "To fix" }[med];
  const titulo = `${col === "net" ? tr("Net to fix") : `${tr(lado === "c" ? "Purchases" : "Sales")} · ${tr(rotCol)}`} · ${
    meses.size === 1 ? `${codigoBolsa(yms)} ${fmtMes(yms + "-01")}` : tr("all months")}`;
  modal({
    titulo,
    largura: "modal-lg",
    corpo: `<div class="pos-alt-resumo"><span><span>Contracts</span>: <strong>${fmtN(new Set(linhas.map((x) => x.r.contrato)).size)}</strong></span>
        <span>${esc(tr(rotCol))}: <strong class="pos-alt-ef">${f(col === "net" ? soma("A", true) : soma(med))}</strong> ${esc(tr(emLotes ? "lots" : "bags"))}</span></div>
      ${col === "net" ? `<p class="muted pos-nota">Purchases to fix minus sales to fix (sales count as negative).</p>` : ""}
      <div class="tabela-wrap pos-tabela"><table class="tabela tabela-num">
        <thead><tr><th>Contract</th><th>Type</th><th>Counterparty</th><th>Quality</th><th>Month</th><th>Fixation</th>
          <th class="num">Total</th><th class="num">Fixed</th><th class="num">To fix</th></tr></thead>
        <tbody>${linhas.length ? linhas.map(({ r, tipo, rot, parc, sinal }) => `<tr><td>${esc(r.contrato)}</td><td>${esc(tr(rot))}</td><td>${esc(parc ?? "—")}</td>
            <td>${esc(r.padrao ?? "—")}</td><td>${esc(fmtMes(r[CAMPO_MES[tipo]]))}</td><td>${esc(r.status_fix ?? "—")}</td>
            ${["T", "F", "A"].map((k) => `<td class="num${k === med ? " forte" : ""}">${f(val(r, k) * (k === "A" ? sinal : 1))}</td>`).join("")}</tr>`).join("")
          : `<tr><td colspan="9" class="vazio-td">No contracts.</td></tr>`}</tbody>
        ${linhas.length ? `<tfoot><tr class="total"><th scope="row" colspan="6">Total</th>
          ${col === "net" ? `<td></td><td></td>` : `<td class="num">${f(soma("T"))}</td><td class="num">${f(soma("F"))}</td>`}<td class="num">${f(soma("A", col === "net"))}</td></tr></tfoot>` : ""}
      </table></div>`,
  });
  const m = $$(".modal").at(-1);
  if (m) { m.classList.add("pos"); marcarNegativos(m); }
}

// Estufado e pendente de saída do estoque (regra da área de exportação): Prev. Carga
// anterior a hoje e saldo ainda sem saída no Digisul. ETD anterior a ontem e sem
// data de BL = "BL pending" (o navio já saiu e falta o BL).
const COLS_LOGISTICA = [["contrato", "Contract"], ["importador", "Importer"], ["padrao", "Quality"], ["especie", "Species"],
  ["sacas", "Bags", "n"], ["prev_carga", "Est. loading", "d"], ["_dias", "Days", "n"], ["_status", "Status"], ["cheio", "Full container", "d"],
  ["etd", "ETD", "d"], ["data_bl", "BL date", "d"], ["navio", "Vessel"], ["estufagem", "Stuffing site"], ["terminal", "Terminal"],
  ["containers", "Containers", "n"]];

function painelLogistica(todas, { busca, especie, ordem }, abas) {
  const hoje = hojeIso();
  const d = new Date(hoje + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - 1);
  const ontem = d.toISOString().slice(0, 10);
  const dias = (iso) => Math.round((new Date(hoje + "T12:00:00Z") - new Date(iso + "T12:00:00Z")) / 864e5);
  const t = busca.toLowerCase();
  let linhas = todas.map((r) => {
    const blPendente = !!r.etd && r.etd < ontem && !r.data_bl;
    return {
      ...r,
      _dias: dias(r.prev_carga),
      _status: blPendente ? "BL pending" : r.cheio && r.cheio <= hoje ? "Full container delivered" : r.nfs ? "Invoice issued" : "—",
      _nivel: blPendente ? "vencido" : "",
    };
  }).filter((r) => (!especie || norm(r.especie) === especie)
    && (!t || COLS_LOGISTICA.some(([k]) => String(r[k] ?? "").toLowerCase().includes(t))));
  const [k, dir] = ordem ?? ["prev_carga", 1];
  linhas.sort((a, b) => {
    const x = a[k], y = b[k];
    if (x == null) return 1; if (y == null) return -1;
    return (typeof x === "number" ? x - y : String(x).localeCompare(String(y), "en", { numeric: true })) * dir;
  });
  const soma = (rows) => rows.reduce((s, r) => s + (r.sacas ?? 0), 0);
  const vencidos = linhas.filter((r) => r._nivel === "vencido"), antigos = linhas.filter((r) => r._dias > 7);
  const arabica = linhas.filter((r) => norm(r.especie) === "ARABICA"), conilon = linhas.filter((r) => norm(r.especie) === "CONILON");
  const celulaLog = (r, col, tipo) => {
    const v = r[col];
    if (col === "cheio" && v && r.etd && v > r.etd) {
      return `<td class="num" title="${esc(tr("Full container date is after the ETD"))}">${icon("alert")} ${esc(fmtData(v))}</td>`;
    }
    if (tipo === "n") return `<td class="num">${v == null ? "—" : fmtN(v)}</td>`;
    if (tipo === "d") return `<td class="num">${esc(fmtData(v))}</td>`;
    if (col === "_status") return `<td><span class="pill ${v === "BL pending" ? "pill-critico" : ""}">${esc(v)}</span></td>`;
    return `<td>${esc(v ?? "—")}</td>`;
  };
  const tile = (titulo, valor, sub, cls = "") => `<div class="pos-kpi pos-kpi-sm pos-kpi-est ${cls}">
    <span class="pos-kpi-t">${titulo}</span><span class="pos-kpi-v">${valor}</span><span class="pos-kpi-s">${sub}</span></div>`;
  return `
    <div class="pos-filtros">
      ${segmentos("segAba", abas, "logistica")}
      <label class="busca sm">${icon("search")}<input type="search" id="fBusca" placeholder="Search contract, vessel…" value="${esc(busca)}"></label>
      <select id="fEspecie" aria-label="Species"><option value="">All species</option>
        <option value="ARABICA" ${especie === "ARABICA" ? "selected" : ""}>Arabica</option><option value="CONILON" ${especie === "CONILON" ? "selected" : ""}>Conilon</option></select>
    </div>
    <div class="pos-kpis pos-kpis-fix">
      ${tile("Pending stock exit", `${fmtN(soma(linhas))} bags`, contratos(linhas.length))}
      ${tile("Loaded over 7 days ago", `${fmtN(soma(antigos))} bags`, contratos(antigos.length), antigos.length ? "pos-kpi-alerta" : "")}
      ${tile("BL pending (ETD before yesterday)", `${fmtN(soma(vencidos))} bags`, contratos(vencidos.length), vencidos.length ? "pos-kpi-critico" : "")}
      ${tile("Arabica · Conilon", `${fmtN(soma(arabica))} · ${fmtN(soma(conilon))}`, "bags")}
    </div>
    <p class="muted pos-nota">${icon("info")} <span>Export contracts with an estimated loading date before today and bags still without exit from stock in Digisul. From the Digisul API, updated every 2 hours.</span></p>
    <div class="tabela-wrap pos-tabela pos-contratos"><table class="tabela tabela-num">
      <thead><tr>${COLS_LOGISTICA.map(([c, rot, tipo]) => `<th class="${["n", "d"].includes(tipo) ? "num" : ""}"><button type="button" class="ordenar" data-ordem="${c}">${esc(rot)}${k === c && ordem ? (dir > 0 ? " ▲" : " ▼") : ""}</button></th>`).join("")}</tr></thead>
      <tbody>${linhas.length ? linhas.map((r) => `<tr class="${r._nivel === "vencido" ? "linha-alerta" : ""}">${COLS_LOGISTICA.map(([c, , tipo]) => celulaLog(r, c, tipo)).join("")}</tr>`).join("")
        : `<tr><td colspan="${COLS_LOGISTICA.length}" class="vazio-td">No contracts match these filters.</td></tr>`}</tbody>
    </table></div>`;
}

// =====================================================================
// CROP OVER CROP: Export Sales e Purchases
// Venda realizada = mês do BL; safra = coluna Safras do contrato.
// Compra = mês da emissão do contrato; safra = coluna Safra.
// Ano-safra de julho a junho; o que cai fora vira "Earlier" / "Later".
// =====================================================================
const LB_SACA = 60 * 2.20462262;            // libras por saca de 60 kg
const USDT_PARA_CLB = 100 / 2204.62262;     // US$/t → ¢/lb
const MES_INICIO_SAFRA = 7;
const MESES_SAFRA = ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun"];

const inicioSafra = (s) => { const m = String(s ?? "").match(/^(\d{4})/); return m ? Number(m[1]) : null; };
const safraAnterior = (s) => { const i = inicioSafra(s); return i == null ? null : `${i - 1}/${i}`; };
// posição do mês dentro da safra: 0 = julho do 1º ano … 11 = junho; -1 antes, 12 depois
function posicaoSafra(iso, safra) {
  const ini = inicioSafra(safra);
  if (!iso || ini == null) return null;
  const [y, m] = iso.split("-").map(Number);
  return Math.max(-1, Math.min(12, (y - ini) * 12 + (m - MES_INICIO_SAFRA)));
}
const SEM_DATA = 99; // saldo a embarcar sem previsão de carga
const rotuloPosicao = (k) => tr(k === SEM_DATA ? "No date" : k < 0 ? "Earlier" : k > 11 ? "Later" : MESES_SAFRA[k]);

// ---------------------------------------------------------------- cliente final (mesma regra do Power BI)
function clienteFinal(r) {
  const a = String(r.alertas ?? "").trim();
  if (a) return a;
  const ref = String(r.referencia ?? "").trim().toUpperCase();
  if (ref.startsWith("PH")) return "HACOFCO";
  if (ref.startsWith("P0") || ref.startsWith("P6")) return "AMCOF";
  return null;
}
const REGRAS_CLIENTE = [
  [(c) => c === "JJ" || c.includes("JJ TYPE"), "KRAFT / JJ"],
  [["LAVAZZA"], "LAVAZZA"], [["JDE"], "JDE"], [["DUNKIN"], "DUNKIN DONUTS"], [["GESTION CARGO", "COLCAFE"], "COLCAFE"],
  [["GIMOKA"], "GIMOKA"], [["KRAFT"], "KRAFT / JJ"], [["DARBOVEN"], "DARBOVEN"], [["MEHMET", "EFENDI"], "MEHMET EFENDI"],
  [["ILLY"], "ILLY"], [["NESTLE", "ZOEGAS"], "NESTLE"], [["ALLEGRO"], "ALLEGRO"], [["MELITTA"], "MELITTA"], [["WESTROCK"], "WESTROCK"],
  [["LUCKIN"], "LUCKIN CHINA"], [["K-FEE", "K FEE", "KFEE"], "K-FEE"], [["CAFINCO"], "CAFINCO"], [["CAFIVER"], "CAFIVER"],
  [["CAFE SATI"], "CAFE SATI"], [["CAFE TOSTADO"], "CAFE TOSTADO DE EXPORTACION"], [["PAULIG"], "PAULIG"], [["CARUSO"], "CARUSO"],
  [["DALLMAY"], "DALLMAY"], [["COFHOLD"], "COFHOLD"], [["COFFEIN", "COFFEEIN"], "COFFEIN"], [["CCC"], "CCC"],
  [["MOTHER PARKER", "MPARKER", "MPUSA", "EIGHT O"], "MOTHER PARKERS"], [["GAVINA"], "GAVINA"], [["SWISS WATER"], "SWISS WATER"],
  [["S&D"], "S&D"], [["STARBUCKS"], "STARBUCKS"], [["VOLCAFE"], "VOLCAFE"], [["MITSUI"], "MITSUI"], [["BLASER TRADING"], "BLASER TRADING"],
  [["WAKEFIELD"], "WAKEFIELD"], [["BENNET"], "BENNETTS"], [["RUCQUOY"], "RUCQUOY"], [["FALCON COFFEES"], "FALCON COFFEES"],
  [["SUCAFINA"], "SUCAFINA"], [["WALTER MATTER"], "WALTER MATTER"], [["ICT"], "ICT"], [["AMCOF"], "AMCOF"], [["HACOFCO"], "HACOFCO"],
];
const SEM_CLIENTE = "(no client)";
function clientePadronizado(r) {
  const bruto = clienteFinal(r);
  if (!bruto) return SEM_CLIENTE;
  const c = bruto.toUpperCase();
  for (const [teste, nome] of REGRAS_CLIENTE) {
    if (typeof teste === "function" ? teste(c) : teste.some((t) => c.includes(t))) return nome;
  }
  return bruto;
}

// ---------------------------------------------------------------- agregação
const novoAcumulado = () => ({ sacas: 0, valor: 0, brl: 0, brlUsd: 0, difPeso: 0, difSacas: 0, precoPeso: 0, precoSacas: 0, n: 0 });
function agregar(linhas, chave) {
  const m = new Map();
  for (const r of linhas) {
    const k = chave(r);
    const a = m.get(k) ?? novoAcumulado();
    a.sacas += r._sacas; a.valor += r._valor; a.n++;
    if (r._brl != null) { a.brl += r._brl; a.brlUsd += r._valor; }
    if (r._dif != null) { a.difPeso += r._dif * r._sacas; a.difSacas += r._sacas; }
    if (r._preco != null) { a.precoPeso += r._preco * r._sacas; a.precoSacas += r._sacas; }
    m.set(k, a);
  }
  return m;
}
const VAZIO = novoAcumulado();
const total = (linhas) => agregar(linhas, () => 0).get(0) ?? VAZIO;
const media = (a, campo) => (a?.[campo + "Sacas"] ? a[campo + "Peso"] / a[campo + "Sacas"] : null);
// PTAX média ponderada pelo valor em US$
const ptaxMedia = (a) => (a?.brlUsd ? a.brl / a.brlUsd : null);

const fmtDin = (v, moeda = "$") => {
  const a = Math.abs(v);
  const txt = a >= 1e6 ? `${moeda}${fmtN(a / 1e6, 2)}M` : a >= 1e3 ? `${moeda}${fmtN(a / 1e3, 1)}K` : `${moeda}${fmtN(a)}`;
  return v < 0 ? `(${txt})` : txt;
};
// variação contra o ano anterior: % para volumes e valores, diferença absoluta para preços/diferenciais
function yoy(atual, ant, { abs = false, dec = 2 } = {}) {
  if (atual == null || ant == null || (!abs && !ant)) return `<span class="muted">—</span>`;
  const d = atual - ant;
  if (Math.abs(d) < 1e-9) return `<span class="yoy">= 0</span>`;
  const seta = d > 0 ? "▲" : "▼";
  const txt = abs ? `${d > 0 ? "+" : ""}${fmtN(d, dec)}` : `${d > 0 ? "+" : ""}${fmtN((d / Math.abs(ant)) * 100, 0, "%")}`;
  return `<span class="yoy">${seta} ${txt}</span>`;
}
const barra = (v, max) => `<span class="cel-barra"><i style="width:${max ? Math.max(0, Math.min(100, (v / max) * 100)) : 0}%"></i><b>${fmtN(v)}</b></span>`;
const fmtSinalDec = (v) => (v > 0 ? "+" : "") + fmtN(v, 2);
const pct = (v, base) => (base ? fmtN((v / base) * 100, 1, "%") : "—");

// barras agrupadas: safra escolhida (série 1) × safra anterior (cinza), um eixo em sacas
async function graficoSafras(canvas, { rotulos, atual, anterior, rotAtual, rotAnterior }) {
  const Chart = await carregarChart();
  const t = tema();
  const c = new Chart(canvas, {
    type: "bar",
    data: {
      labels: rotulos,
      datasets: [
        { label: rotAtual, data: atual, backgroundColor: t.s1, borderRadius: 3, maxBarThickness: 26 },
        ...(anterior ? [{ label: rotAnterior, data: anterior, backgroundColor: t.muda, borderRadius: 3, maxBarThickness: 26 }] : []),
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
      interaction: { mode: "index", intersect: false },
      scales: {
        x: { grid: { display: false }, border: { color: t.grade }, ticks: { color: t.muda, font: { size: 11 } } },
        y: { grid: { color: t.grade }, border: { display: false }, ticks: { color: t.muda, font: { size: 11 }, callback: (v) => fmtK(v) },
          title: { display: true, text: tr("bags (60 kg)"), color: t.muda, font: { size: 11 } } },
      },
      plugins: {
        legend: { position: "top", align: "start", labels: { color: t.tinta2, boxWidth: 10, boxHeight: 10, padding: 14, font: { size: 12 } } },
        tooltip: { callbacks: { label: (ctx) => ` ${ctx.dataset.label}: ${fmtN(ctx.raw)} ${tr("bags")}` } },
      },
    },
  });
  graficos.push(c);
}

// Monta a visão comum aos dois cards. `cfg` descreve o que muda entre vendas e compras.
async function painelSafras(alvo, ctx, cfg) {
  let dados;
  try { dados = (await ctx.api.positionDetalhe([cfg.tipo]))[cfg.tipo] ?? []; }
  catch (e) { alvo.innerHTML = `<div class="vazio">${icon("lock")}<h3>${esc(cfg.titulo)} unavailable</h3><p>${esc(e.message)}</p></div>`; return; }
  if (!dados.length) {
    alvo.innerHTML = `<p class="muted pos-nota">${icon("info")} Upload the Position again to build this view (it needs the full contract history).</p>`;
    return;
  }
  dados.forEach(cfg.preparar);
  const safras = [...new Set(dados.map((r) => r.safra).filter((s) => inicioSafra(s) != null))].sort();
  const comMovimento = safras.filter((s) => dados.some((r) => r.safra === s && r._pos != null));
  // abre na safra corrente (a que contém hoje), se houver dados dela
  const hoje = hojeIso();
  const corrente = safras.find((s) => { const p = posicaoSafra(hoje, s); return p >= 0 && p <= 11; });
  let safra = comMovimento.includes(corrente) ? corrente : comMovimento.at(-1) ?? safras.at(-1);
  let bolsa = "NY", extra = "", qualidade = "", contrato = "", ranking = cfg.rankings[0][0];
  // aEntregar: só o saldo ainda a embarcar, pela previsão de carga (sem comparação com a safra anterior)
  let aEntregar = false;
  const temSaldo = dados.some((r) => "saldo" in r);

  const desenhar = async () => {
    limparGraficos();
    const temBrl = !!cfg.temBrl && !aEntregar;
    const busca = contrato.trim().toUpperCase();
    const fonte = aEntregar
      ? dados.filter((r) => r.saldo > 0).map((r) => ({ ...r, _sacas: r.saldo, _valor: r._valorE ?? 0, _brl: null, _pos: r._posE }))
      : dados;
    const daBolsa = fonte.filter((r) => r._pos != null && (!bolsa || norm(r.bolsa) === bolsa));
    const base = daBolsa.filter((r) => (!extra || cfg.extra.valor(r) === extra) && (!qualidade || r.padrao === qualidade)
      && (!busca || String(r.contrato ?? "").toUpperCase().includes(busca)));
    const atual = base.filter((r) => r.safra === safra);
    const ant = safraAnterior(safra);
    // safra em andamento (ou futura): compara com o mesmo período da anterior, até o mês de hoje
    const posHoje = posicaoSafra(hoje, safra);
    const emAndamento = posHoje <= 11;
    const limite = emAndamento ? posHoje : 12;
    const anterior = aEntregar ? [] : base.filter((r) => r.safra === ant && r._pos <= limite);
    const semPreco = aEntregar ? atual.filter((r) => r._valorE == null) : [];
    const rotVol = aEntregar ? "To ship" : cfg.rotVolume;
    const rotValor = aEntregar ? "Est. value" : cfg.rotValor;
    const periodo = !emAndamento ? "full crop" : limite >= 0 ? `Jul–${MESES_SAFRA[limite]}, same period` : "same period, before the crop year";
    const tA = total(atual), tP = total(anterior);
    const temDif = !!bolsa;
    const unDif = cfg.unidadeDif(bolsa);
    const dif = (a) => (temDif && media(a, "dif") != null ? fmtSinalDec(media(a, "dif")) : "—");
    const dDif = (a, b) => (temDif ? yoy(media(a, "dif"), media(b, "dif"), { abs: true }) : "—");

    // tabela por mês (posição na safra)
    const mA = agregar(atual, (r) => r._pos), mP = agregar(anterior, (r) => r._pos);
    const posicoes = [...new Set([...mA.keys(), ...mP.keys()])].sort((a, b) => a - b);
    const maxMes = Math.max(1, ...[...mA.values()].map((a) => a.sacas));

    // opções dos filtros (dentro da bolsa escolhida)
    const opcoesExtra = [...new Set(daBolsa.map(cfg.extra.valor).filter(Boolean))].sort();
    const opcoesQual = [...new Set(daBolsa.map((r) => r.padrao).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    const semPtax = temBrl ? atual.filter((r) => r._brl == null).length : 0;

    const tileK = (titulo, valor, py, delta) => `<div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">${titulo}</span>
      <span class="pos-kpi-v">${valor}</span>${aEntregar ? "" : `<span class="pos-kpi-s"><span>PY:</span> ${py} ${delta}</span>`}</div>`;
    const rotRk = cfg.rankings.find(([k]) => k === ranking)[1];

    alvo.innerHTML = `
    <div class="pos-filtros">
      <select id="fSafra" aria-label="Crop">${safras.slice().reverse().map((s) => `<option ${s === safra ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>
      ${segmentos("segBolsa", [["NY", "NY (Arabica)"], ["LONDRES", "London (Robusta)"], ["", "All"]], bolsa)}
      <select id="fExtra" aria-label="${esc(cfg.extra.rotulo)}"><option value="">${esc(cfg.extra.todos)}</option>${opcoesExtra.map((v) => `<option ${v === extra ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>
      <select id="fQual" aria-label="Quality"><option value="">All qualities</option>${opcoesQual.map((v) => `<option ${v === qualidade ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>
      <label class="busca sm">${icon("search")}<input type="search" id="fContrato" placeholder="Search contract…" value="${esc(contrato)}"></label>
      ${cfg.temEntregar ? `<label class="check-linha"><input type="checkbox" id="fEntregar" ${aEntregar ? "checked" : ""}><span>Open balance to ship only</span></label>` : ""}
      <span class="muted pos-nota">${aEntregar ? "Balance still to ship · by estimated loading month" : `Compared with ${esc(ant ?? "—")} · ${periodo}`}</span>
    </div>
    ${aEntregar && !temSaldo ? `<p class="muted pos-nota">${icon("info")} Upload the Position again to see the open balance to ship.</p>` : ""}
    ${aEntregar && semPreco.length ? `<p class="muted pos-nota">${icon("info")} <span>${fmtN(semPreco.length)} contracts (${fmtN(semPreco.reduce((s, r) => s + r._sacas, 0))} bags) still without a final price — pending fixation.</span> <span>Value and average price consider only priced contracts.</span></p>` : ""}
    <div class="pos-kpis">
      ${tileK(`${rotVol} · bags`, fmtN(tA.sacas), fmtN(tP.sacas), yoy(tA.sacas, tP.sacas))}
      ${aEntregar ? tileK("Contracts", fmtN(tA.n), "", "") : ""}
      ${tileK(rotValor, fmtDin(tA.valor, cfg.moeda), fmtDin(tP.valor, cfg.moeda), yoy(tA.valor, tP.valor))}
      ${temBrl ? tileK("Revenue R$ · PTAX D-1", fmtDin(tA.brl, "R$"), fmtDin(tP.brl, "R$"), yoy(tA.brl, tP.brl)) : ""}
      ${tileK(`${cfg.rotPreco}`, media(tA, "preco") == null ? "—" : fmtN(media(tA, "preco"), 2), media(tP, "preco") == null ? "—" : fmtN(media(tP, "preco"), 2), yoy(media(tA, "preco"), media(tP, "preco"), { abs: true }))}
      ${tileK(`${cfg.rotDif} · ${unDif}`, dif(tA), dif(tP), temDif ? dDif(tA, tP) : `<span class="muted">select an exchange</span>`)}
    </div>
    ${temBrl ? `<p class="muted pos-nota">Revenue R$ = revenue US$ × PTAX (buy) of the business day before each BL. Average PTAX: ${ptaxMedia(tA) == null ? "—" : fmtN(ptaxMedia(tA), 4)}.${semPtax ? ` <span>${semPtax} shipments without PTAX — upload the Position again.</span>` : ""}</p>` : ""}

    <section class="pos-card">
      <div class="pos-card-h"><h2>${aEntregar ? `${esc(rotVol)} by month · ${esc(safra)}` : `${esc(rotVol)} by month · ${esc(safra)} vs ${esc(ant ?? "—")}`}</h2>
        <p class="muted">${esc(aEntregar ? "Open balance (Saldo) by estimated loading month (Prev. Carga, or the shipment month when there is no estimate); crop from the contract. Value estimated at the final price." : cfg.notaMes)}</p></div>
      <div class="pos-grafico pos-grafico-sm"><canvas id="gSafra" role="img" aria-label="${esc(rotVol)} by month, this crop and previous crop"></canvas></div>
      <div class="tabela-wrap pos-tabela"><table class="tabela tabela-num">
        <thead><tr><th>Month</th><th class="num">Volume</th><th class="num cmp">PY</th><th class="num cmp">YOY</th>
          <th class="num">${esc(rotValor)}</th><th class="num cmp">PY</th><th class="num cmp">YOY</th>
          ${temBrl ? `<th class="num">Revenue R$</th><th class="num">Avg PTAX</th>` : ""}
          <th class="num">${esc(cfg.rotDif)}</th><th class="num cmp">PY</th><th class="num cmp">Δ</th></tr></thead>
        <tbody>${posicoes.map((p) => { const a = mA.get(p) ?? VAZIO, b = mP.get(p); return `<tr><td>${rotuloPosicao(p)}</td>
          <td class="num">${barra(a.sacas, maxMes)}</td><td class="num cmp">${b ? fmtN(b.sacas) : "—"}</td><td class="num cmp">${yoy(a.sacas, b?.sacas)}</td>
          <td class="num">${fmtDin(a.valor, cfg.moeda)}</td><td class="num cmp">${b ? fmtDin(b.valor, cfg.moeda) : "—"}</td><td class="num cmp">${yoy(a.valor, b?.valor)}</td>
          ${temBrl ? `<td class="num">${fmtDin(a.brl, "R$")}</td><td class="num">${ptaxMedia(a) == null ? "—" : fmtN(ptaxMedia(a), 4)}</td>` : ""}
          <td class="num">${dif(a)}</td><td class="num cmp">${b ? dif(b) : "—"}</td><td class="num cmp">${dDif(a, b)}</td></tr>`; }).join("")}</tbody>
        <tfoot><tr class="total"><th scope="row">Total</th><td class="num">${fmtN(tA.sacas)}</td><td class="num cmp">${fmtN(tP.sacas)}</td><td class="num cmp">${yoy(tA.sacas, tP.sacas)}</td>
          <td class="num">${fmtDin(tA.valor, cfg.moeda)}</td><td class="num cmp">${fmtDin(tP.valor, cfg.moeda)}</td><td class="num cmp">${yoy(tA.valor, tP.valor)}</td>
          ${temBrl ? `<td class="num">${fmtDin(tA.brl, "R$")}</td><td class="num">${ptaxMedia(tA) == null ? "—" : fmtN(ptaxMedia(tA), 4)}</td>` : ""}
          <td class="num">${dif(tA)}</td><td class="num cmp">${dif(tP)}</td><td class="num cmp">${dDif(tA, tP)}</td></tr></tfoot>
      </table></div>
    </section>

    <section class="pos-card">
      <div class="pos-card-h pos-card-h-linha"><div><h2>Report by ${esc(rotRk.toLowerCase())} · ${esc(safra)}</h2>
        <p class="muted">${aEntregar ? "Share of the open balance to ship." : `Volume share and change vs ${esc(ant ?? "—")} (${periodo}).`}${cfg.dicaRanking && ranking === cfg.extra.campo ? ` ${esc(cfg.dicaRanking)}` : ""}</p></div>
        ${segmentos("segRk", cfg.rankings.map(([k, t2]) => [k, t2]), ranking)}</div>
      <div class="tabela-wrap pos-tabela">${ranking === "peneira" ? tabelaPeneiras(atual, anterior, tA, dif, dDif, cfg) : tabelaRanking(atual, anterior, tA, dif, dDif, cfg, ranking)}</div>
    </section>`;

    $("#fSafra", alvo).addEventListener("change", (e) => { safra = e.target.value; desenhar(); });
    $("#fExtra", alvo).addEventListener("change", (e) => { extra = e.target.value; desenhar(); });
    $("#fQual", alvo).addEventListener("change", (e) => { qualidade = e.target.value; desenhar(); });
    $("#fEntregar", alvo)?.addEventListener("change", (e) => { aEntregar = e.target.checked; desenhar(); });
    alvo.classList.toggle("pos-sem-comparacao", aEntregar);
    const fc = $("#fContrato", alvo);
    fc.addEventListener("input", () => { contrato = fc.value; desenhar().then(() => { const n = $("#fContrato", alvo); n.focus(); n.setSelectionRange(contrato.length, contrato.length); }); });
    ligarSegmentos(alvo, "segBolsa", (k) => { bolsa = k; extra = ""; qualidade = ""; desenhar(); });
    ligarSegmentos(alvo, "segRk", (k) => { ranking = k; desenhar(); });
    $$("[data-extra]", alvo).forEach((linha) => linha.addEventListener("click", () => { extra = extra === linha.dataset.extra ? "" : linha.dataset.extra; desenhar(); }));
    $$("[data-qual]", alvo).forEach((linha) => linha.addEventListener("click", () => { qualidade = qualidade === linha.dataset.qual ? "" : linha.dataset.qual; desenhar(); }));

    const comDados = posicoes.filter((p) => mA.has(p) || mP.has(p));
    await semQuebrar(graficoSafras, $("#gSafra", alvo), {
      rotulos: comDados.map(rotuloPosicao),
      atual: comDados.map((p) => arred(mA.get(p)?.sacas ?? 0)),
      anterior: aEntregar ? null : comDados.map((p) => arred(mP.get(p)?.sacas ?? 0)),
      rotAtual: aEntregar ? `${safra} · ${tr("To ship")}` : safra, rotAnterior: `${ant ?? tr("Previous")}${periodo === "full crop" ? "" : ` (${tr(periodo)})`}`,
    });
  };
  await desenhar();
}

// Ranking simples (cliente, qualidade, grupo, fornecedor…)
function tabelaRanking(atual, anterior, tA, dif, dDif, cfg, ranking) {
  const [rk, rot, campo] = cfg.rankings.find(([k]) => k === ranking);
  const rA = agregar(atual, campo), rP = agregar(anterior, campo);
  const itens = [...rA.entries()].sort((a, b) => b[1].sacas - a[1].sacas);
  const max = Math.max(1, ...itens.map(([, a]) => a.sacas));
  const clicavel = (k) => (cfg.extra.campo === rk ? `class="clicavel" data-extra="${esc(k)}"` : rk === "padrao" ? `class="clicavel" data-qual="${esc(k)}"` : "");
  return `<table class="tabela tabela-num">
    <thead><tr><th>${esc(rot)}</th><th class="num">Volume</th><th class="num">%</th><th class="num cmp">YOY</th>
      <th class="num">${esc(cfg.rotValor)}</th><th class="num cmp">YOY</th><th class="num">${esc(cfg.rotDif)}</th><th class="num cmp">Δ PY</th></tr></thead>
    <tbody>${itens.length ? itens.map(([k, a]) => { const b = rP.get(k); return `<tr ${clicavel(k)}><td>${esc(k)}</td>
      <td class="num">${barra(a.sacas, max)}</td><td class="num">${pct(a.sacas, tA.sacas)}</td><td class="num cmp">${yoy(a.sacas, b?.sacas)}</td>
      <td class="num">${fmtDin(a.valor, cfg.moeda)}</td><td class="num cmp">${yoy(a.valor, b?.valor)}</td>
      <td class="num">${dif(a)}</td><td class="num cmp">${dDif(a, b)}</td></tr>`; }).join("")
      : `<tr><td colspan="8" class="vazio-td">No data for these filters.</td></tr>`}</tbody>
  </table>`;
}

// Qualidade e, logo abaixo, as peneiras dela com o % dentro da qualidade
function tabelaPeneiras(atual, anterior, tA, dif, dDif, cfg) {
  // dados gravados antes da coluna Peneira existir no upload
  if (atual.length && !atual.some((r) => "peneira" in r)) {
    return `<p class="muted pos-nota pos-nota-bloco">${icon("info")} Upload the Position again to see the screens — the data on the portal was saved before screens were read from the spreadsheet.</p>`;
  }
  const chaveQ = (r) => r.padrao ?? "—";
  const chaveS = (r) => `${chaveQ(r)}\u0001${r.peneira ?? "—"}`;
  const qA = agregar(atual, chaveQ), qP = agregar(anterior, chaveQ);
  const sA = agregar(atual, chaveS), sP = agregar(anterior, chaveS);
  const quals = [...qA.entries()].sort((a, b) => b[1].sacas - a[1].sacas);
  const max = Math.max(1, ...quals.map(([, a]) => a.sacas));
  const linhas = quals.map(([q, a]) => {
    const b = qP.get(q);
    const telas = [...sA.entries()].filter(([k]) => k.startsWith(`${q}\u0001`)).sort((x, y) => y[1].sacas - x[1].sacas);
    return `<tr class="linha-grupo clicavel" data-qual="${esc(q)}"><td><strong>${esc(q)}</strong></td><td class="num">${barra(a.sacas, max)}</td>
      <td class="num">${pct(a.sacas, tA.sacas)}</td><td class="num">100%</td><td class="num cmp">${yoy(a.sacas, b?.sacas)}</td>
      <td class="num">${fmtDin(a.valor, cfg.moeda)}</td><td class="num">${dif(a)}</td><td class="num cmp">${dDif(a, b)}</td></tr>
      ${telas.map(([k, s]) => { const sp = sP.get(k); return `<tr class="linha-sub"><td>${esc(k.split("\u0001")[1])}</td>
        <td class="num">${fmtN(s.sacas)}</td><td class="num">${pct(s.sacas, tA.sacas)}</td><td class="num"><strong>${pct(s.sacas, a.sacas)}</strong></td>
        <td class="num cmp">${yoy(s.sacas, sp?.sacas)}</td><td class="num">${fmtDin(s.valor, cfg.moeda)}</td><td class="num">${dif(s)}</td><td class="num cmp">${dDif(s, sp)}</td></tr>`; }).join("")}`;
  }).join("");
  return `<table class="tabela tabela-num pos-peneiras">
    <thead><tr><th>Quality / screen</th><th class="num">Volume</th><th class="num">% of total</th><th class="num">% of quality</th><th class="num cmp">YOY</th>
      <th class="num">${esc(cfg.rotValor)}</th><th class="num">${esc(cfg.rotDif)}</th><th class="num cmp">Δ PY</th></tr></thead>
    <tbody>${linhas || `<tr><td colspan="8" class="vazio-td">No data for these filters.</td></tr>`}</tbody>
  </table>`;
}

// Export Sales: volume embarcado, receita (US$ e R$ pela PTAX D-1 de cada BL), preço e diferencial em ¢/lb
function painelVendas(alvo, carga, ctx) {
  return painelSafras(alvo, ctx, {
    tipo: "vendas", titulo: "Export sales", rotVolume: "Shipped", rotValor: "Revenue", moeda: "$", temBrl: true, temEntregar: true,
    rotPreco: "Avg final price · ¢/lb", rotDif: "Sale diff", unidadeDif: () => "¢/lb",
    notaMes: "Realized sales: month of the bill of lading (BL); crop from the contract. Crop year July to June.",
    dicaRanking: "Click a client to filter the page.",
    extra: { campo: "cliente", rotulo: "Client", todos: "All clients", valor: (r) => r._cliente },
    rankings: [["cliente", "Client", (r) => r._cliente], ["padrao", "Quality", (r) => r.padrao ?? "—"],
      ["peneira", "Quality / screen", null], ["grupo", "Quality group", (r) => r.grupo ?? "—"]],
    preparar(r) {
      const porTon = /TON/i.test(r.unidade ?? "");
      r._sacas = r.saida > 0 ? r.saida : (r.sacas ?? 0);
      // contrato pendente de fixação vem com preço final 0: fica sem preço (não entra nas médias)
      const preco = precoExportacao(r) || null;
      r._preco = preco == null ? null : porTon ? preco * USDT_PARA_CLB : preco;
      r._valor = r._preco != null ? (r._preco / 100) * r._sacas * LB_SACA : (r.valor_usd ?? 0);
      r._brl = r.ptax != null ? r._valor * r.ptax : null;
      const dif = difExportacao(r);
      r._dif = dif == null ? null : porTon ? dif * USDT_PARA_CLB : dif;
      r._pos = posicaoSafra(r.data_bl, r.safra);
      r._cliente = clientePadronizado(r);
      // saldo a embarcar: mês da previsão de carga (ou do embarque); sem data → "No date"
      const dataPrev = r.prev_carga ?? r.embarque;
      r._posE = dataPrev ? posicaoSafra(dataPrev, r.safra) : SEM_DATA;
      r._valorE = r.saldo > 0 && r._preco != null ? (r._preco / 100) * r.saldo * LB_SACA : null;
    },
  });
}

// Purchases: volume contratado, valor (R$), preço médio (R$/saca) e diferencial
function painelCompras(alvo, carga, ctx) {
  return painelSafras(alvo, ctx, {
    tipo: "compras", titulo: "Purchases", rotVolume: "Purchased", rotValor: "Value R$", moeda: "R$",
    rotPreco: "Avg price · R$/bag", rotDif: "Purch diff", unidadeDif: (b) => (b === "NY" ? "¢/lb" : b ? "exchange unit" : "select an exchange"),
    notaMes: "Purchases by contract date (issue month); crop from the contract. Crop year July to June.",
    dicaRanking: "Click a supplier to filter the page.",
    extra: { campo: "fornecedor", rotulo: "Supplier", todos: "All suppliers", valor: (r) => r.fornecedor },
    rankings: [["fornecedor", "Supplier", (r) => r.fornecedor ?? "—"], ["padrao", "Quality", (r) => r.padrao ?? "—"], ["modalidade", "Type", (r) => r.modalidade ?? "—"]],
    preparar(r) {
      r._sacas = r.sacas ?? 0;
      r._valor = r.valor ?? 0;
      r._preco = r.preco;
      r._dif = r.diferencial;
      r._pos = posicaoSafra(r.emissao, r.safra);
    },
  });
}

// =====================================================================
// DIFERENCIAIS MÉDIOS DAS EXPORTAÇÕES
// Média do diferencial de venda (ponderada pelas sacas) por mês e por
// qualidade, contando o mês pela Data de Inclusão do contrato ou pelo
// EOM Ship (mês de embarque). Mesmos dados do card Export Sales.
// =====================================================================
const mesIso = (iso) => (iso ? iso.slice(0, 7) : null);           // "2026-10-15" → "2026-10"
const somaMes = (ym, n) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const mesesEntre = (de, ate) => { const out = []; for (let m = de; m <= ate && out.length < 60; m = somaMes(m, 1)) out.push(m); return out; };
const rotMes = (ym) => fmtMes(`${ym}-01`);

// barras = sacas (eixo da direita), linha = diferencial médio (eixo da esquerda)
async function graficoDiffs(canvas, { rotulos, difs, sacas, unidade }) {
  const Chart = await carregarChart();
  const t = tema();
  const rotDif = `${tr("Avg diff")} (${unidade})`;
  const c = new Chart(canvas, {
    data: {
      labels: rotulos,
      datasets: [
        { type: "line", label: rotDif, data: difs, yAxisID: "y", borderColor: t.s1, backgroundColor: t.s1, borderWidth: 2,
          pointRadius: 3, pointHoverRadius: 5, pointBorderColor: t.sup, pointBorderWidth: 2, tension: 0, spanGaps: true, order: 0 },
        { type: "bar", label: tr("bags"), data: sacas, yAxisID: "y1", backgroundColor: t.grade, borderRadius: 3, maxBarThickness: 26, order: 1 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
      interaction: { mode: "index", intersect: false },
      scales: {
        x: { grid: { display: false }, border: { color: t.grade }, ticks: { color: t.muda, font: { size: 11 } } },
        y: { position: "left", grid: { color: t.grade }, border: { display: false }, ticks: { color: t.muda, font: { size: 11 } },
          title: { display: true, text: rotDif, color: t.muda, font: { size: 11 } } },
        y1: { position: "right", grid: { display: false }, border: { display: false }, ticks: { color: t.muda, font: { size: 11 }, callback: (v) => fmtK(v) },
          title: { display: true, text: tr("bags (60 kg)"), color: t.muda, font: { size: 11 } } },
      },
      plugins: {
        legend: { position: "top", align: "start", labels: { color: t.tinta2, boxWidth: 10, boxHeight: 10, padding: 14, font: { size: 12 } } },
        tooltip: { callbacks: { label: (ctx) => (ctx.dataset.yAxisID === "y1"
          ? ` ${fmtN(ctx.raw)} ${tr("bags")}` : ` ${rotDif}: ${ctx.raw == null ? "—" : fmtSinalDec(ctx.raw)}`) } },
      },
    },
  });
  graficos.push(c);
}

async function painelDiffs(alvo, carga, ctx) {
  let dados;
  try { dados = (await ctx.api.positionDetalhe(["vendas"])).vendas ?? []; }
  catch (e) { alvo.innerHTML = `<div class="vazio">${icon("lock")}<h3>Export sale diffs unavailable</h3><p>${esc(e.message)}</p></div>`; return; }
  // dados gravados antes de a Data de Inclusão e o EOM Ship serem lidos da planilha
  if (!dados.some((r) => "eom_ship" in r)) {
    alvo.innerHTML = `<p class="muted pos-nota pos-nota-bloco">${icon("info")} Upload the Position again to build this view — it needs the inclusion date and the EOM Ship from the spreadsheet.</p>`;
    return;
  }
  for (const r of dados) {
    const porTon = /TON/i.test(r.unidade ?? "");
    r._sacas = r.saida > 0 ? r.saida : (r.sacas ?? 0);
    const dif = difExportacao(r);
    r._difClb = dif == null ? null : porTon ? dif * USDT_PARA_CLB : dif; // sempre em ¢/lb, como no card Export Sales
    r._bolsa = norm(r.bolsa);
  }

  const hoje = mesIso(hojeIso());
  let bolsa = "NY", base = "inclusao", agrupar = "padrao", eom = "";
  const padraoPeriodo = (b) => (b === "inclusao" ? [somaMes(hoje, -11), hoje] : [somaMes(hoje, -5), somaMes(hoje, 6)]);
  let [de, ate] = padraoPeriodo(base);

  const desenhar = async () => {
    limparGraficos();
    const unidade = "¢/lb";

    const daBolsa = dados.filter((r) => r._bolsa === bolsa);
    const opcoesEom = [...new Set(daBolsa.map((r) => mesIso(r.eom_ship)).filter(Boolean))].sort();
    if (eom && !opcoesEom.includes(eom)) eom = "";
    const chaveGrupo = (r) => (agrupar === "grupo" ? r.grupo : r.padrao) ?? "—";

    const noFiltro = daBolsa.filter((r) => !eom || mesIso(r.eom_ship) === eom);
    const semData = noFiltro.filter((r) => !r[base]).length;
    const linhas = noFiltro.filter((r) => { const m = mesIso(r[base]); return m && m >= de && m <= ate; })
      .map((r) => ({ ...r, _dif: r._difClb, _valor: 0, _mes: mesIso(r[base]) }));
    const comDif = linhas.filter((r) => r._dif != null);
    const semDif = linhas.length - comDif.length;

    const porMes = agregar(comDif, (r) => r._mes);
    const porGrupo = agregar(comDif, chaveGrupo);
    const porCelula = agregar(comDif, (r) => `${chaveGrupo(r)}\u0001${r._mes}`);
    const tudo = total(comDif);
    const grupos = [...porGrupo.entries()].sort((a, b) => b[1].sacas - a[1].sacas);
    const meses = mesesEntre(de, ate).filter((m) => porMes.has(m));
    const contratos = new Set(comDif.map((r) => r.contrato)).size;
    const dif = (a) => (media(a, "dif") == null ? "—" : fmtSinalDec(media(a, "dif")));
    const cel = (a, forte = false) => (a
      ? `<td class="num ${forte ? "forte" : ""}" title="${esc(fmtN(a.sacas))} ${esc(tr("bags"))}">${dif(a)}<small>${fmtK(a.sacas)}</small></td>`
      : `<td class="num"><span class="zero">–</span></td>`);
    const porQualidade = agrupar === "padrao";
    const rotBase = base === "inclusao" ? "Inclusion date" : "EOM Ship";

    alvo.innerHTML = `
    <div class="pos-filtros">
      ${segmentos("segBolsa", [["NY", "NY (Arabica)"], ["LONDRES", "London (Robusta)"]], bolsa)}
      ${segmentos("segBase", [["inclusao", "Inclusion date"], ["eom_ship", "EOM Ship"]], base)}
      <label class="pos-mes"><span>From</span><input type="month" id="fDe" value="${de}"></label>
      <label class="pos-mes"><span>To</span><input type="month" id="fAte" value="${ate}"></label>
      <select id="fEom" aria-label="EOM Ship"><option value="">All EOM Ship</option>${opcoesEom.map((m) => `<option value="${m}" ${m === eom ? "selected" : ""}>EOM ${esc(rotMes(m))}</option>`).join("")}</select>
      ${segmentos("segAgrupar", [["padrao", "Quality"], ["grupo", "Quality group"]], agrupar)}
    </div>
    <p class="muted pos-nota">${icon("info")} <span>${base === "inclusao" ? "Months counted by inclusion date." : "Months counted by EOM Ship."}</span> <span>Average weighted by bags; Conilon diffs ÷ 100.</span>${semDif ? ` <span>${fmtN(semDif)} rows without a diff left out.</span>` : ""}${semData ? ` <span>${fmtN(semData)} rows without a date left out.</span>` : ""}</p>
    <div class="pos-kpis">
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Avg diff · ${unidade}</span><span class="pos-kpi-v">${dif(tudo)}</span></div>
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Bags</span><span class="pos-kpi-v">${fmtN(tudo.sacas)}</span></div>
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Contracts</span><span class="pos-kpi-v">${fmtN(contratos)}</span></div>
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">${porQualidade ? "Qualities" : "Quality groups"}</span><span class="pos-kpi-v">${fmtN(grupos.length)}</span></div>
    </div>

    <section class="pos-card">
      <div class="pos-card-h"><h2>${base === "inclusao" ? "Avg diff by month · Inclusion date" : "Avg diff by month · EOM Ship"}</h2>
        <p class="muted">Line: average sale diff. Bars: bags.</p></div>
      ${meses.length ? `<div class="pos-grafico pos-grafico-sm"><canvas id="gDiffs" role="img" aria-label="Average diff by month"></canvas></div>`
        : `<p class="vazio-td">No data for these filters.</p>`}
    </section>

    <section class="pos-card">
      <div class="pos-card-h"><h2>${porQualidade ? "Avg diff by quality and month" : "Avg diff by quality group and month"} · ${unidade}</h2>
        <p class="muted">Each cell: average diff and, below, the bags. Hover a cell for the exact volume.</p></div>
      <div class="tabela-wrap pos-tabela"><table class="tabela tabela-num pos-diffs">
        <thead><tr><th>${porQualidade ? "Quality" : "Quality group"}</th>${meses.map((m) => `<th class="num">${esc(rotMes(m))}</th>`).join("")}<th class="num">Total</th></tr></thead>
        <tbody>${grupos.length ? grupos.map(([g, a]) => `<tr><td>${esc(g)}</td>${meses.map((m) => cel(porCelula.get(`${g}\u0001${m}`))).join("")}${cel(a, true)}</tr>`).join("")
          : `<tr><td colspan="${meses.length + 2}" class="vazio-td">No data for these filters.</td></tr>`}</tbody>
        ${grupos.length ? `<tfoot><tr class="total"><th scope="row">Total</th>${meses.map((m) => cel(porMes.get(m))).join("")}${cel(tudo, true)}</tr></tfoot>` : ""}
      </table></div>
    </section>`;

    ligarSegmentos(alvo, "segBolsa", (k) => { bolsa = k; eom = ""; desenhar(); });
    ligarSegmentos(alvo, "segBase", (k) => { if (k === base) return; base = k; [de, ate] = padraoPeriodo(base); desenhar(); });
    ligarSegmentos(alvo, "segAgrupar", (k) => { agrupar = k; desenhar(); });
    $("#fEom", alvo).addEventListener("change", (e) => { eom = e.target.value; desenhar(); });
    $("#fDe", alvo).addEventListener("change", (e) => { if (!e.target.value) return; de = e.target.value; if (de > ate) ate = de; desenhar(); });
    $("#fAte", alvo).addEventListener("change", (e) => { if (!e.target.value) return; ate = e.target.value; if (ate < de) de = ate; desenhar(); });

    if (meses.length) {
      await semQuebrar(graficoDiffs, $("#gDiffs", alvo), {
        rotulos: meses.map(rotMes), unidade,
        difs: meses.map((m) => { const v = media(porMes.get(m), "dif"); return v == null ? null : arred(v); }),
        sacas: meses.map((m) => arred(porMes.get(m).sacas)),
      });
    }
  };
  await desenhar();
}

// =====================================================================
// DASHBOARD SALES (antes Dashboard Commercial) — era um relatório do Power BI sobre a aba ExpSales.
// Mesmas medidas de lá: diferencial médio = média simples por linha (Conilon ÷ 100),
// sacas = Sacas, entregues = Saída (sc), a entregar = Saldo (sc), cliente padronizado.
// =====================================================================
const TIPO_PADRAO = {
  FC: ["BCSW", "BC1", "BC+", "BC2", "BC3"], GC: ["BC4", "BC5", "BC6", "BC17"], GRINDERS: ["BC8", "BC9"],
  LG: ["BC10", "BC11", "BC12", "BC13"], CONILON: ["BC14", "BC15", "BC16"],
};
const ORDEM_TIPO = Object.keys(TIPO_PADRAO);
const ORDEM_PADRAO = Object.values(TIPO_PADRAO).flat();
const tipoPadrao = (p) => ORDEM_TIPO.find((k) => TIPO_PADRAO[k].includes(p)) ?? null;
const ordemTipo = (a, b) => ORDEM_TIPO.indexOf(a) - ORDEM_TIPO.indexOf(b);
const ordemPadrao = (a, b) => (ORDEM_PADRAO.indexOf(a) + 1 || 99) - (ORDEM_PADRAO.indexOf(b) + 1 || 99) || a.localeCompare(b);
// "JULY 2026" / "JULHO DE 2026"
const rotMesLongo = (ym) => new Date(`${ym}-15T12:00:00Z`).toLocaleString(LOCALE, { month: "long", year: "numeric", timeZone: "UTC" }).toUpperCase();
const fmtDif = (v) => (v == null ? "—" : fmtN(v, 2));

function medidasComercial(linhas) {
  const m = { sacas: 0, saida: 0, saldo: 0, contratos: 0, dif: null, difA: null, difC: 0 };
  const ctr = new Set(), s = { g: [0, 0], a: [0, 0], c: [0, 0] };
  for (const r of linhas) {
    m.sacas += r.sacas ?? 0; m.saida += r.saida ?? 0; m.saldo += r.saldo ?? 0; ctr.add(r.contrato);
    if (r._dif == null) continue;
    s.g[0] += r._dif; s.g[1]++;
    if (r._esp === "ARABICA") { s.a[0] += r._dif; s.a[1]++; } else if (r._esp === "CONILON") { s.c[0] += r._dif; s.c[1]++; }
  }
  m.contratos = ctr.size;
  if (s.g[1]) m.dif = s.g[0] / s.g[1];
  if (s.a[1]) m.difA = s.a[0] / s.a[1];
  if (s.c[1]) m.difC = s.c[0] / s.c[1];  // sem Conilon no filtro: 0, como no Power BI
  return m;
}

// clique num gráfico que redesenha a página: espera o Chart.js terminar de tratar o evento
// (redesenhar na hora destrói o gráfico no meio do clique e dá erro no console)
const depoisDoClique = (aoClicar, valor, e) => {
  const varios = !!(e.native?.ctrlKey || e.native?.metaKey);
  setTimeout(() => aoClicar(valor, varios), 0);
};

// valores escritos em cima das barras e dos pontos
const rotulosGrafico = {
  id: "rotulos",
  afterDatasetsDraw(chart) {
    const { ctx } = chart, t = tema();
    ctx.save();
    ctx.font = "11px system-ui, sans-serif"; ctx.fillStyle = t.tinta2; ctx.textAlign = "center";
    chart.data.datasets.forEach((ds, i) => {
      chart.getDatasetMeta(i).data.forEach((el, j) => {
        const v = ds.data[j];
        if (v == null) return;
        ctx.textBaseline = v < 0 ? "top" : "bottom";
        ctx.fillText(fmtN(v, 2), el.x, el.y + (v < 0 ? 4 : -4));
      });
    });
    ctx.restore();
  },
};

// selecao: qualidades escolhidas (as outras barras ficam apagadas); Ctrl+clique soma à escolha
async function graficoQualidades(canvas, itens, aoClicar, selecao = new Set()) {
  const Chart = await carregarChart();
  const t = tema(canvas);
  const apagada = /^#[0-9a-f]{6}$/i.test(t.s1) ? `${t.s1}55` : t.grade;
  const cores = itens.map((x) => (!selecao.size || selecao.has(x.padrao) ? t.s1 : apagada));
  const c = new Chart(canvas, {
    type: "bar",
    data: { labels: itens.map((x) => x.padrao), datasets: [{ data: itens.map((x) => arred(x.m.dif)), backgroundColor: cores, borderRadius: 3, maxBarThickness: 34 }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 250 }, layout: { padding: { top: 18, bottom: 4 } },
      onClick: (e, els) => { if (els.length) depoisDoClique(aoClicar, itens[els[0].index].padrao, e); },
      onHover: (e, els) => { e.native.target.style.cursor = els.length ? "pointer" : "default"; },
      scales: {
        x: { grid: { display: false }, border: { color: t.grade }, ticks: { color: t.muda, font: { size: 11 } } },
        y: { grid: { color: t.grade }, border: { display: false }, ticks: { color: t.muda, font: { size: 11 } }, grace: "8%" },
      },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: {
          title: (ctx) => `${tr("Quality")} ${ctx[0].label}`,
          label: (ctx) => {
            const { m } = itens[ctx.dataIndex];
            return [` ${tr("Avg diff")}: ${fmtDif(m.dif)}`, ` ${tr("Delivered")}: ${fmtN(m.saida)} ${tr("bags")}`, ` ${tr("To deliver")}: ${fmtN(m.saldo)} ${tr("bags")}`];
          },
        } },
      },
    },
    plugins: [rotulosGrafico],
  });
  graficos.push(c);
}

async function graficoHistorico(canvas, { rotulos, arabica, conilon }) {
  const Chart = await carregarChart();
  const t = tema(canvas);
  const linha = (rot, dados, cor) => ({ label: tr(rot), data: dados, borderColor: cor, backgroundColor: cor, borderWidth: 2, tension: 0.35,
    pointRadius: 3, pointHoverRadius: 5, pointBorderColor: t.sup, pointBorderWidth: 2, spanGaps: true });
  const c = new Chart(canvas, {
    type: "line",
    data: { labels: rotulos, datasets: [linha("Avg diff Arabica", arabica, t.s1), linha("Avg diff Conilon", conilon, t.s2)] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 250 }, layout: { padding: { top: 18 } },
      interaction: { mode: "index", intersect: false },
      scales: {
        x: { grid: { display: false }, border: { color: t.grade }, ticks: { color: t.muda, font: { size: 11 } } },
        y: { grid: { color: t.grade }, border: { display: false }, ticks: { color: t.muda, font: { size: 11 } }, grace: "10%" },
      },
      plugins: {
        legend: { position: "bottom", align: "start", labels: { color: t.tinta2, boxWidth: 10, boxHeight: 10, padding: 14, font: { size: 12 } } },
        tooltip: { callbacks: { label: (ctx) => ` ${ctx.dataset.label}: ${fmtDif(ctx.raw)}` } },
      },
    },
    plugins: [rotulosGrafico],
  });
  graficos.push(c);
}

// sacas por qualidade (BC): entregue + a entregar empilhados; clique escolhe a qualidade
async function graficoSacasQualidade(canvas, itens, aoClicar, selecao = new Set()) {
  const Chart = await carregarChart();
  const t = tema(canvas);
  const apaga = (cor) => (/^#[0-9a-f]{6}$/i.test(cor) ? `${cor}55` : t.grade);
  const cores = (cor) => itens.map((x) => (!selecao.size || selecao.has(x.padrao) ? cor : apaga(cor)));
  const c = new Chart(canvas, {
    type: "bar",
    data: { labels: itens.map((x) => x.padrao), datasets: [
      { label: tr("Delivered"), data: itens.map((x) => arred(x.m.saida)), backgroundColor: cores(t.s1), borderRadius: 3, maxBarThickness: 34, stack: "s" },
      { label: tr("To be delivered"), data: itens.map((x) => arred(x.m.saldo)), backgroundColor: cores(t.s2), borderRadius: 3, maxBarThickness: 34, stack: "s" },
    ] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
      interaction: { mode: "index", intersect: false },
      onClick: (e, els) => { if (els.length) depoisDoClique(aoClicar, itens[els[0].index].padrao, e); },
      onHover: (e, els) => { e.native.target.style.cursor = els.length ? "pointer" : "default"; },
      scales: {
        x: { stacked: true, grid: { display: false }, border: { color: t.grade }, ticks: { color: t.muda, font: { size: 11 } } },
        y: { stacked: true, grid: { color: t.grade }, border: { display: false }, ticks: { color: t.muda, font: { size: 11 }, callback: (v) => fmtK(v) } },
      },
      plugins: {
        legend: { position: "bottom", align: "start", labels: { color: t.tinta2, boxWidth: 10, boxHeight: 10, padding: 14, font: { size: 12 } } },
        tooltip: { callbacks: {
          title: (ctx) => `${tr("Quality")} ${ctx[0].label}`,
          label: (ctx) => ` ${ctx.dataset.label}: ${fmtN(ctx.raw)} ${tr("bags")}`,
          footer: (ctx) => `${tr("Total")}: ${fmtN(itens[ctx[0].dataIndex].m.sacas)} ${tr("bags")}`,
        } },
      },
    },
  });
  graficos.push(c);
}

const CHAVE_ABA_COM = "bi-comercial-aba";      // aba aberta do Dashboard Sales (nesta sessão do navegador)
const CHAVE_CLI_COM = "bi-comercial-cliente";  // cliente escolhido na aba By client

async function painelComercial(alvo, carga, ctx) {
  alvo.classList.add("pos-comercial"); // séries no verde da marca (css)
  let dados = null;
  try { dados = (await ctx.api.positionDetalhe(["comercial"])).comercial ?? null; } catch { /* cai no aviso abaixo */ }
  if (!dados) {
    alvo.innerHTML = `<p class="muted pos-nota pos-nota-bloco">${icon("info")} Upload the Position again (or update from Digisul) to build this view — it needs every row of the ExpSales sheet.</p>`;
    return;
  }
  for (const r of dados) {
    r._esp = norm(r.especie);
    r._dif = r.diferencial == null ? null : r._esp === "CONILON" ? r.diferencial / 100 : r.diferencial;
    // preço do Conilon em c/lb vem ×100, como o diferencial ($/Ton. já vem certo)
    const cem = r._esp === "CONILON" && !/ton/i.test(r.unidade ?? "") ? 100 : 1;
    r._fixado = r.vlr_fixado == null ? null : r.vlr_fixado / cem;
    r._final = r.vlr_final == null ? null : r.vlr_final / cem;
    r._cliente = clientePadronizado(r);
    r._tipo = tipoPadrao(r.padrao);
    r._emb = mesIso(r.embarque);
    r._inc = mesIso(r.inclusao);
  }
  // segmentações do Power BI: [chave, rótulo, valor da linha, ordem, texto da opção]
  // (as listas só mostram linhas com grupo de qualidade, como lá)
  const alfa = (a, b) => a.localeCompare(b);
  const FILTROS = [
    ["tipo", "Quality group", (r) => r._tipo, ordemTipo],
    ["eom", "EOM Ship", (r) => r._emb, alfa, rotMesLongo],
    ["padrao", "Quality", (r) => r.padrao, ordemPadrao],
    ["peneira", "Screen", (r) => r.peneira, alfa],
    ["cliente", "Client", (r) => r._cliente, alfa],
    ["especie", "Variety", (r) => r.especie, alfa],
  ];
  // cada filtro é um conjunto de valores escolhidos (vazio = todos), como no Power BI
  const filtro = Object.fromEntries(FILTROS.map(([k]) => [k, new Set()]));
  // de onde veio cada escolha: "lista" (as caixas de filtro no topo) vale para TODOS os visuais;
  // "visual" (clique num cliente, numa linha do To be shipped ou numa barra) filtra os outros
  // visuais e só destaca no próprio, para dar para clicar em mais de um (Ctrl+clique)
  const origem = {};
  const hoje = mesIso(hojeIso());
  let de = `${hoje.slice(0, 4)}-01`, ate = hoje;
  const abertos = new Set();
  let listaAberta = null; // filtro com a lista de escolha aberta (continua aberta ao redesenhar)
  // exceto: um filtro ou uma lista deles (o visual não se filtra pela própria escolha, só destaca)
  const passa = (r, exceto) => FILTROS.every(([k, , val]) => (Array.isArray(exceto) ? exceto.includes(k) : k === exceto) || !filtro[k].size || filtro[k].has(val(r)));
  // filtros que o visual dessas dimensões ignora: só os escolhidos clicando nele
  const doVisual = (ks) => [].concat(ks).filter((k) => origem[k] === "visual");
  // clique escolhe só aquele valor (de novo: limpa); Ctrl+clique soma ou tira da seleção
  const selecionar = (k, v, varios) => {
    const s = filtro[k];
    origem[k] = "visual";
    if (varios) { if (!s.delete(v)) s.add(v); }
    else if (s.size === 1 && s.has(v)) s.clear();
    else { s.clear(); s.add(v); }
    desenhar();
  };
  // destaque do que foi escolhido no próprio visual (o resto fica apagado)
  const marca = (k, v) => (!filtro[k].size ? "" : filtro[k].has(v) ? " on" : " apagado");

  // a embarcar: mês de embarque > grupo > qualidade > peneira. Como o filtro "Sacas a Entregar ≥ 1"
  // do Power BI, vale no nível mais fino: só entram as linhas de combinações com saldo ≥ 1,
  // e as médias dos níveis de cima são calculadas só sobre elas.
  // [chave, ordem, rótulo, filtro da página que o clique escolhe]
  const NIVEIS = [
    [(r) => r._emb ?? "", alfa, (v) => (v ? rotMesLongo(v) : tr("No date")), "eom"],
    [(r) => r._tipo ?? "", ordemTipo, (v) => v || "—", "tipo"],
    [(r) => r.padrao ?? "", ordemPadrao, (v) => v || "—", "padrao"],
    [(r) => r.peneira ?? "", alfa, (v) => v || "—", "peneira"],
  ];
  // peneiras clicadas na árvore (mês > grupo > qualidade > peneira): o card "Quality" mostra
  // a especificação (Qualidade) dos contratos delas, como um "valores selecionados" do Power BI
  const folhasSel = new Set();
  const linhasArvore = (rows, nivel, caminho) => {
    const [chave, ordem, rotulo, fk] = NIVEIS[nivel];
    const grupos = new Map();
    for (const r of rows) { const k = chave(r); (grupos.get(k) ?? grupos.set(k, []).get(k)).push(r); }
    const folha = nivel === NIVEIS.length - 1;
    return [...grupos.keys()].sort(ordem).flatMap((k) => {
      const g = grupos.get(k), mg = medidasComercial(g);
      const id = `${caminho}\u0001${k}`, aberto = !folha && abertos.has(id);
      const tog = folha ? `<span class="pos-com-folha"></span>`
        : `<button type="button" class="pos-com-tog" data-no="${esc(id)}" aria-expanded="${aberto}" title="${aberto ? "Collapse" : "Expand"}">${aberto ? "⊟" : "⊞"}</button>`;
      // todo nível filtra a página: clique escolhe, Ctrl+clique soma ou tira da seleção
      const clic = k ? ` data-fk="${fk}" data-fv="${esc(k)}"${folha ? ` data-folha="${esc(id.slice(1))}"` : ""}` : "";
      const destaque = folha && folhasSel.size ? (folhasSel.has(id.slice(1)) ? " on" : " apagado") : marca(fk, k);
      return [`<tr class="pos-com-n${nivel}${clic ? ` pos-clic${destaque}` : ""}"${clic}><td style="padding-left:${10 + nivel * 18}px">${tog}${esc(rotulo(k))}</td>${celNum(mg.saldo)}
        <td class="num">${fmtDif(mg.difA)}</td><td class="num">${fmtDif(mg.difC)}</td></tr>`,
        ...(aberto ? linhasArvore(g, nivel + 1, id) : [])];
    });
  };

  const desenharGeral = async () => {
    limparGraficos();
    const linhas = dados.filter((r) => passa(r));
    const m = medidasComercial(linhas);
    // opções de cada lista: o que existe com os outros filtros (e o que já está escolhido)
    const opcoes = (k, val, ordem) => [...new Set([...dados.filter((r) => r._tipo && passa(r, k)).map(val).filter(Boolean), ...filtro[k]])].sort(ordem);
    // cada visual mostra tudo da própria dimensão (com a escolha em destaque) e filtra pelos outros
    const semFiltro = (k) => dados.filter((r) => passa(r, doVisual(k)));
    // último contrato registrado: o da maior data de inclusão; a data mostrada é a maior emissão
    const ult = linhas.reduce((u, r) => (r.inclusao && (!u || r.inclusao > u.inclusao || (r.inclusao === u.inclusao && r.contrato > u.contrato)) ? r : u), null);
    const emissao = linhas.reduce((x, r) => (r.emissao && (!x || r.emissao > x) ? r.emissao : x), null);

    const porCliente = [...semFiltro("cliente").reduce((mp, r) => mp.set(r._cliente, (mp.get(r._cliente) ?? 0) + (r.sacas ?? 0)), new Map())]
      .filter(([, v]) => v).sort((a, b) => b[1] - a[1]);
    const maxCli = porCliente[0]?.[1] ?? 0;
    // "Sacas a Entregar ≥ 1" vale por mês > grupo > qualidade > peneira (a especificação não muda a conta)
    const folha = (r) => [r._emb ?? "", r._tipo ?? "", r.padrao ?? "", r.peneira ?? ""].join("\u0001");
    // a árvore respeita os filtros das listas; o que foi clicado nela fica em destaque (o resto apagado)
    const linhasEmb = dados.filter((r) => passa(r, doVisual(["eom", "tipo", "padrao", "peneira"])));
    const saldoFolha = linhasEmb.reduce((mp, r) => mp.set(folha(r), (mp.get(folha(r)) ?? 0) + (r.saldo ?? 0)), new Map());
    const aEmbarcar = linhasEmb.filter((r) => saldoFolha.get(folha(r)) >= 1);
    // total: só o que passa em todos os filtros (bate com os KPIs mesmo com algo clicado na árvore)
    const mE = medidasComercial(aEmbarcar.filter((r) => passa(r)));
    const arvore = linhasArvore(aEmbarcar, 0, "");

    // "valores selecionados": especificação (Qualidade) dos contratos da peneira escolhida.
    // Clicada na árvore: só os contratos daquele mês > qualidade > peneira; escolhida na lista: todos com saldo.
    let cardQual = "";
    if (filtro.peneira.size) {
      const sel = [...folhasSel].filter((f) => filtro.peneira.has(f.split("\u0001")[3]));
      const base = sel.length ? aEmbarcar.filter((r) => sel.includes(folha(r))) : linhas;
      const comSaldo = base.filter((r) => (r.saldo ?? 0) >= 1);
      const porQual = new Map();
      for (const r of comSaldo.length ? comSaldo : base) {
        const q = r.qualidade || "";
        const o = porQual.get(q) ?? porQual.set(q, { saldo: 0, ctr: new Set() }).get(q);
        o.saldo += r.saldo ?? 0; o.ctr.add(r.contrato);
      }
      const itens = [...porQual].sort((a, b) => b[1].saldo - a[1].saldo);
      const titulo = sel.length
        ? sel.map((f) => { const [emb, , padrao, pen] = f.split("\u0001"); return `${emb ? rotMesLongo(emb) : tr("No date")} · ${padrao || "—"} · ${pen}`; }).join(" | ")
        : [...filtro.peneira].join(", ");
      const semTexto = itens.every(([q]) => !q);
      cardQual = `<section class="pos-card pos-com-quals">
        <div class="pos-card-h"><h2>Quality <span class="muted">· ${esc(titulo)}</span></h2></div>
        ${semTexto ? `<p class="muted pos-nota">${icon("info")} Upload the Position again (or update from Digisul) to see the contract specification.</p>`
          : `<div class="tabela-wrap"><table class="tabela tabela-num">
          <thead><tr><th>Specification</th><th class="num">Contracts</th><th class="num">Bags to be delivered</th></tr></thead>
          <tbody>${itens.map(([q, o]) => `<tr><td class="pos-com-espec">${esc(q || "—")}</td><td class="num">${fmtN(o.ctr.size)}</td>${celNum(o.saldo)}</tr>`).join("")}</tbody>
        </table></div>`}
      </section>`;
    }

    // diferencial médio por qualidade, do maior para o menor
    const porPadrao = [...semFiltro("padrao").reduce((mp, r) => (r.padrao ? mp.set(r.padrao, [...(mp.get(r.padrao) ?? []), r]) : mp), new Map())]
      .map(([padrao, rows]) => ({ padrao, m: medidasComercial(rows) })).filter((x) => x.m.dif != null).sort((a, b) => b.m.dif - a.m.dif);

    // histórico pelo mês da data de inclusão
    const meses = mesesEntre(de, ate).filter((mes) => linhas.some((r) => r._inc === mes));
    const porMes = new Map(meses.map((mes) => [mes, medidasComercial(linhas.filter((r) => r._inc === mes))]));
    const temConilon = (mes) => linhas.some((r) => r._inc === mes && r._esp === "CONILON" && r._dif != null);

    const algumFiltro = FILTROS.some(([k]) => filtro[k].size);
    // lista de escolha com caixinhas (várias opções), busca, "todos" e "limpar"
    const lista = ([k, rot, val, ordem, fmt]) => {
      const sel = filtro[k], txt = (v) => (fmt ? fmt(v) : v);
      const resumo = !sel.size ? tr("All") : sel.size === 1 ? txt([...sel][0]) : `${sel.size} ${tr("selected")}`;
      const ops = opcoes(k, val, ordem);
      return `<div class="pos-mes pos-multi${listaAberta === k ? " aberta" : ""}" data-multi="${k}"><span>${esc(tr(rot))}</span>
        <button type="button" class="pos-multi-b${sel.size ? " ativo" : ""}" aria-haspopup="listbox" aria-expanded="${listaAberta === k}"><span>${esc(resumo)}</span><span class="pos-multi-seta" aria-hidden="true">▾</span></button>
        <div class="pos-multi-p" role="listbox" aria-multiselectable="true">
          ${ops.length > 8 ? `<input type="search" class="pos-multi-busca" placeholder="${esc(tr("Search…"))}" aria-label="${esc(tr("Search"))}">` : ""}
          <div class="pos-multi-acoes"><button type="button" data-todos>${esc(tr("Select all"))}</button><button type="button" data-limpar>${esc(tr("Clear"))}</button></div>
          <div class="pos-multi-ops">${ops.map((v) => `<label><input type="checkbox" value="${esc(v)}" ${sel.has(v) ? "checked" : ""}><span>${esc(txt(v))}</span></label>`).join("")}</div>
        </div></div>`;
    };
    alvo.innerHTML = `
    ${abasNoPainel()}
    <div class="pos-com-cab">
      <h2>${esc(filtro.cliente.size === 1 ? [...filtro.cliente][0] : tr("Dashboard Sales"))}</h2>
      ${ult ? `<span class="muted"><span>Last contract:</span> <strong>${esc(ult.contrato)}</strong> (${esc(fmtData(emissao))})</span>` : ""}
    </div>
    <div class="pos-filtros">
      ${FILTROS.map(lista).join("")}
      ${algumFiltro ? `<button type="button" class="btn" id="comLimpar">${icon("x")}<span>Clear filters</span></button>` : ""}
    </div>
    <p class="muted pos-nota">${icon("info")} <span>${esc(tr("The filters above apply to every view. Click a client, any line of To be shipped or a quality bar to filter the other views; Ctrl+click to pick more than one."))}</span></p>
    <div class="pos-kpis pos-kpis-fix">
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Total contracts</span><span class="pos-kpi-v">${fmtN(m.contratos)}</span></div>
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Total bags</span><span class="pos-kpi-v">${fmtN(m.sacas)}</span></div>
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Avg diff Arabica</span><span class="pos-kpi-v">${fmtDif(m.difA)}</span></div>
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Avg diff Conilon</span><span class="pos-kpi-v">${fmtDif(m.difC)}</span></div>
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Bags to be delivered</span><span class="pos-kpi-v">${fmtN(m.saldo)}</span></div>
    </div>
    ${cardQual}
    <div class="pos-duas">
      <section class="pos-card">
        <div class="pos-card-h"><h2>Bags per client</h2></div>
        <div class="tabela-wrap pos-tabela pos-com-alto"><table class="tabela tabela-num">
          <tbody>${porCliente.length ? porCliente.map(([cli, v]) => `<tr class="pos-clic${marca("cliente", cli)}" data-cliente="${esc(cli)}"><td>${esc(cli)}</td><td class="num">${barra(v, maxCli)}</td></tr>`).join("")
            : `<tr><td class="vazio-td">No data for these filters.</td></tr>`}</tbody>
        </table></div>
      </section>
      <section class="pos-card">
        <div class="pos-card-h"><h2>To be shipped</h2><p class="muted">⊞ opens the quality group, the quality and the screen.</p></div>
        <div class="tabela-wrap pos-tabela pos-com-alto"><table class="tabela tabela-num pos-com-arvore">
          <thead><tr><th>Shipment</th><th class="num">Bags to be delivered</th><th class="num">Avg diff Arabica</th><th class="num">Avg diff Conilon</th></tr></thead>
          <tbody>${arvore.join("") || `<tr><td colspan="4" class="vazio-td">Nothing left to ship for these filters.</td></tr>`}</tbody>
          ${arvore.length ? `<tfoot><tr class="total"><th scope="row">Total</th>${celNum(mE.saldo, { forte: true })}<td class="num forte">${fmtDif(mE.difA)}</td><td class="num forte">${fmtDif(mE.difC)}</td></tr></tfoot>` : ""}
        </table></div>
      </section>
    </div>
    <div class="pos-duas">
      <section class="pos-card">
        <div class="pos-card-h"><h2>Avg diff per quality</h2><p class="muted">Simple average of the contract lines; Conilon diffs ÷ 100.</p></div>
        ${porPadrao.length ? `<div class="pos-grafico"><canvas id="gComQual" role="img" aria-label="Average diff per quality"></canvas></div>` : `<p class="vazio-td">No data for these filters.</p>`}
      </section>
      <section class="pos-card">
        <div class="pos-card-h pos-card-h-linha"><div><h2>Historical diff</h2><p class="muted">By month of the inclusion date.</p></div>
          <div class="pos-filtros"><label class="pos-mes"><span>From</span><input type="month" id="comDe" value="${de}"></label>
          <label class="pos-mes"><span>To</span><input type="month" id="comAte" value="${ate}"></label></div></div>
        ${meses.length ? `<div class="pos-grafico"><canvas id="gComHist" role="img" aria-label="Average diff by month"></canvas></div>` : `<p class="vazio-td">No contracts included in this period.</p>`}
      </section>
    </div>`;

    // listas de escolha: abre/fecha no botão; cada caixinha redesenha com a lista ainda aberta
    $$("[data-multi]", alvo).forEach((caixa) => {
      const k = caixa.dataset.multi, p = $(".pos-multi-p", caixa);
      $(".pos-multi-b", caixa).addEventListener("click", () => {
        listaAberta = listaAberta === k ? null : k;
        $$("[data-multi]", alvo).forEach((c) => c.classList.toggle("aberta", c.dataset.multi === listaAberta));
        if (listaAberta) $(".pos-multi-busca", caixa)?.focus();
      });
      const aplicar = (valores) => {
        const rolagem = $(".pos-multi-ops", caixa).scrollTop;
        filtro[k] = new Set(valores);
        origem[k] = "lista";
        if (k === "peneira") folhasSel.clear(); // escolhida na lista: vale a peneira inteira
        desenhar().then(() => { const o = $(`[data-multi="${k}"] .pos-multi-ops`, alvo); if (o) o.scrollTop = rolagem; });
      };
      $$("input[type=checkbox]", p).forEach((cb) => cb.addEventListener("change", () =>
        aplicar($$("input[type=checkbox]:checked", p).map((x) => x.value))));
      $("[data-todos]", p).addEventListener("click", () => aplicar($$("input[type=checkbox]", p).filter((x) => !x.closest("label").hidden).map((x) => x.value)));
      $("[data-limpar]", p).addEventListener("click", () => aplicar([]));
      $(".pos-multi-busca", p)?.addEventListener("input", (e) => {
        const q = norm(e.target.value);
        $$("label", p).forEach((l) => { l.hidden = !!q && !norm(l.textContent).includes(q); });
      });
    });
    ligarAbasNoPainel();
    $("#comLimpar", alvo)?.addEventListener("click", () => { FILTROS.forEach(([k]) => filtro[k].clear()); folhasSel.clear(); listaAberta = null; desenhar(); });
    $$("tr[data-cliente]", alvo).forEach((l) => l.addEventListener("click", (e) => selecionar("cliente", l.dataset.cliente, e.ctrlKey || e.metaKey)));
    $$("tr[data-fk]", alvo).forEach((l) => l.addEventListener("click", (e) => {
      const varios = e.ctrlKey || e.metaKey, f = l.dataset.folha;
      if (!f) { selecionar(l.dataset.fk, l.dataset.fv, varios); return; }
      // peneira da árvore: guarda o caminho (mês > qualidade > peneira) e filtra a página pelas peneiras escolhidas
      if (varios) { if (!folhasSel.delete(f)) folhasSel.add(f); }
      else if (folhasSel.size === 1 && folhasSel.has(f)) folhasSel.clear();
      else { folhasSel.clear(); folhasSel.add(f); }
      filtro.peneira = new Set([...folhasSel].map((x) => x.split("\u0001")[3]));
      origem.peneira = "visual";
      desenhar();
    }));
    $$(".pos-com-tog", alvo).forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();  // abrir o mês não filtra
      if (!abertos.delete(b.dataset.no)) abertos.add(b.dataset.no);
      desenhar();
    }));
    $("#comDe", alvo)?.addEventListener("change", (e) => { if (!e.target.value) return; de = e.target.value; if (de > ate) ate = de; desenhar(); });
    $("#comAte", alvo)?.addEventListener("change", (e) => { if (!e.target.value) return; ate = e.target.value; if (ate < de) de = ate; desenhar(); });

    if (porPadrao.length) {
      await semQuebrar(graficoQualidades, $("#gComQual", alvo), porPadrao, (p, varios) => selecionar("padrao", p, varios), filtro.padrao);
    }
    if (meses.length) {
      await semQuebrar(graficoHistorico, $("#gComHist", alvo), {
        rotulos: meses.map(rotMes),
        arabica: meses.map((mes) => (porMes.get(mes).difA == null ? null : arred(porMes.get(mes).difA))),
        conilon: meses.map((mes) => (temConilon(mes) ? arred(porMes.get(mes).difC) : null)),
      });
    }
  };
  // ------------------------------------------------------------- aba By client
  // Um cliente por vez: tudo o que já foi vendido a ele (contratos, sacas, entregue, a entregar,
  // diff médio) e a divisão por qualidade (BC) e peneira, mais o que falta embarcar mês a mês.
  // Clicar numa barra de qualidade ou numa linha de BC filtra os números (Ctrl+clique soma).
  const porSacasCli = [...dados.reduce((mp, r) => (r._cliente ? mp.set(r._cliente, (mp.get(r._cliente) ?? 0) + (r.sacas ?? 0)) : mp), new Map())]
    .filter(([, v]) => v).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const existeCli = (c) => porSacasCli.some(([k]) => k === c);
  let cliSel = (() => { try { return sessionStorage.getItem(CHAVE_CLI_COM); } catch { return null; } })();
  let cliAberto = false;               // lista de clientes aberta
  const bcCli = new Set();             // qualidades escolhidas na aba
  const trocadosCli = new Set();       // nós abertos/fechados à mão (padrão: BCs abertos, meses fechados)
  const escolherCliente = (c) => {
    cliSel = c; cliAberto = false; bcCli.clear(); trocadosCli.clear();
    try { sessionStorage.setItem(CHAVE_CLI_COM, c); } catch { /* fica só nesta tela */ }
    desenhar();
  };
  const selecionarBc = (bc, varios) => {
    if (varios) { if (!bcCli.delete(bc)) bcCli.add(bc); }
    else if (bcCli.size === 1 && bcCli.has(bc)) bcCli.clear();
    else { bcCli.clear(); bcCli.add(bc); }
    desenhar();
  };
  const marcaBc = (bc) => (!bcCli.size ? "" : bcCli.has(bc) ? " on" : " apagado");

  // árvore: niveis = [[chave, ordem, rótulo em HTML, clique escolhe a qualidade]]; cols(medidas, linhas) devolve as <td>
  const arvoreCli = (rows, niveis, estaAberto, cols, nivel, caminho) => {
    const [chave, ordem, rotulo, clic] = niveis[nivel];
    const grupos = new Map();
    for (const r of rows) { const k = chave(r); (grupos.get(k) ?? grupos.set(k, []).get(k)).push(r); }
    const folha = nivel === niveis.length - 1;
    return [...grupos.keys()].sort(ordem).flatMap((k) => {
      const g = grupos.get(k), id = `${caminho}\u0001${k}`, aberto = !folha && estaAberto(id, nivel);
      const tog = folha ? `<span class="pos-com-folha"></span>`
        : `<button type="button" class="pos-com-tog" data-no="${esc(id)}" aria-expanded="${aberto}" title="${aberto ? "Collapse" : "Expand"}">${aberto ? "⊟" : "⊞"}</button>`;
      const attr = clic && k ? ` class="pos-com-n${nivel} pos-clic${marcaBc(k)}" data-bc="${esc(k)}"` : ` class="pos-com-n${nivel}"`;
      return [`<tr${attr}><td style="padding-left:${10 + nivel * 18}px">${tog}${rotulo(k)}</td>${cols(medidasComercial(g), g, folha)}</tr>`,
        ...(aberto ? arvoreCli(g, niveis, estaAberto, cols, nivel + 1, id) : [])];
    });
  };
  // diff médio de um conjunto que pode misturar Arábica e Conilon
  const difMista = (m, rows) => {
    const temA = rows.some((r) => r._esp === "ARABICA" && r._dif != null), temC = rows.some((r) => r._esp === "CONILON" && r._dif != null);
    if (temA && temC) return `A ${fmtDif(m.difA)} · C ${fmtDif(m.difC)}`;
    return fmtDif(temC ? m.difC : m.difA);
  };
  const ordemBc = (a, b) => ordemPadrao(a || "~", b || "~");
  const alfaCli = (a, b) => a.localeCompare(b);

  const desenharCliente = async () => {
    limparGraficos();
    if (!cliSel || !existeCli(cliSel)) {
      // sem cliente guardado: o escolhido na outra aba (se for um só) ou o maior em sacas
      const daGeral = filtro.cliente.size === 1 ? [...filtro.cliente][0] : null;
      cliSel = daGeral && existeCli(daGeral) ? daGeral : porSacasCli[0]?.[0] ?? null;
    }
    const doCli = dados.filter((r) => r._cliente === cliSel);
    const linhas = doCli.filter((r) => !bcCli.size || bcCli.has(r.padrao));
    const m = medidasComercial(linhas);
    const ult = linhas.reduce((u, r) => (r.inclusao && (!u || r.inclusao > u.inclusao || (r.inclusao === u.inclusao && r.contrato > u.contrato)) ? r : u), null);
    const emissao = linhas.reduce((x, r) => (r.emissao && (!x || r.emissao > x) ? r.emissao : x), null);
    const primeira = linhas.reduce((x, r) => (r.emissao && (!x || r.emissao < x) ? r.emissao : x), null);

    // por qualidade: BC > peneira (sempre o cliente inteiro; a escolha fica em destaque)
    const mCli = medidasComercial(doCli);
    const pct = (v) => (mCli.sacas ? `${fmtN((v / mCli.sacas) * 100, 1)}%` : "—");
    // descrição da qualidade (coluna Qualidade do contrato) na linha da peneira: as diferentes,
    // da que tem mais sacas para a que tem menos, uma por linha
    const especificacoes = (g) => {
      const mp = new Map();
      for (const r of g) { const q = (r.qualidade ?? "").trim(); if (q) mp.set(q, (mp.get(q) ?? 0) + (r.sacas ?? 0)); }
      return [...mp].sort((a, b) => b[1] - a[1]).map(([q]) => `<div>${esc(q)}</div>`).join("");
    };
    const colsQual = (mg, g, folha) => `<td class="pos-com-espec">${folha ? especificacoes(g) : ""}</td><td class="num">${fmtN(mg.contratos)}</td>${celNum(mg.sacas)}<td class="num muted">${pct(mg.sacas)}</td>${celNum(mg.saida)}${celNum(mg.saldo)}<td class="num">${difMista(mg, g)}</td>`;
    const arvQual = arvoreCli(doCli, [
      [(r) => r.padrao ?? "", ordemBc, (v) => `${esc(v || "—")}${tipoPadrao(v) ? ` <span class="muted pos-com-tipo">${esc(tipoPadrao(v))}</span>` : ""}`, true],
      [(r) => r.peneira ?? "", alfaCli, (v) => esc(v || "—")],
    ], (id, n) => (n === 0) !== trocadosCli.has(id), colsQual, 0, "q");

    // a embarcar: mês de embarque > BC > peneira, só combinações com saldo ≥ 1 (como na outra aba)
    const folha = (r) => [r._emb ?? "", r.padrao ?? "", r.peneira ?? ""].join("\u0001");
    const saldoFolha = linhas.reduce((mp, r) => mp.set(folha(r), (mp.get(folha(r)) ?? 0) + (r.saldo ?? 0)), new Map());
    const aEmbarcar = linhas.filter((r) => saldoFolha.get(folha(r)) >= 1);
    const mE = medidasComercial(aEmbarcar);
    const colsEmb = (mg, g) => `<td class="num">${fmtN(mg.contratos)}</td>${celNum(mg.saldo)}<td class="num">${difMista(mg, g)}</td>`;
    const arvEmb = arvoreCli(aEmbarcar, [
      [(r) => r._emb ?? "", (a, b) => (a || "~").localeCompare(b || "~"), (v) => esc(v ? rotMesLongo(v) : tr("No date"))],
      [(r) => r.padrao ?? "", ordemBc, (v) => esc(v || "—")],
      [(r) => r.peneira ?? "", alfaCli, (v) => esc(v || "—")],
    ], (id) => trocadosCli.has(id), colsEmb, 0, "e");

    // gráficos por qualidade (cliente inteiro, escolha em destaque)
    const gruposBc = [...doCli.reduce((mp, r) => (r.padrao ? mp.set(r.padrao, [...(mp.get(r.padrao) ?? []), r]) : mp), new Map())]
      .map(([padrao, rows]) => ({ padrao, m: medidasComercial(rows) }));
    const porDif = gruposBc.filter((x) => x.m.dif != null).sort((a, b) => b.m.dif - a.m.dif);
    const porSacas = [...gruposBc].sort((a, b) => ordemPadrao(a.padrao, b.padrao));

    alvo.innerHTML = `
    ${abasNoPainel()}
    <div class="pos-com-cab">
      <h2>${esc(cliSel ?? tr("Dashboard Sales"))}</h2>
      ${ult ? `<span class="muted"><span>First contract:</span> ${esc(fmtData(primeira))} · <span>Last contract:</span> <strong>${esc(ult.contrato)}</strong> (${esc(fmtData(emissao))})</span>` : ""}
    </div>
    <div class="pos-filtros">
      <div class="pos-mes pos-multi pos-unico${cliAberto ? " aberta" : ""}" id="cliEscolha"><span>Client</span>
        <button type="button" class="pos-multi-b ativo" aria-haspopup="listbox" aria-expanded="${cliAberto}"><span>${esc(cliSel ?? "—")}</span><span class="pos-multi-seta" aria-hidden="true">▾</span></button>
        <div class="pos-multi-p" role="listbox">
          <input type="search" class="pos-multi-busca" placeholder="${esc(tr("Search…"))}" aria-label="${esc(tr("Search"))}">
          <div class="pos-multi-ops">${porSacasCli.map(([c, v]) => `<button type="button" role="option" class="pos-unico-op${c === cliSel ? " on" : ""}" aria-selected="${c === cliSel}" data-cli="${esc(c)}"><span>${esc(c)}</span><span class="muted">${fmtN(v)}</span></button>`).join("")}</div>
        </div></div>
      ${bcCli.size ? `<button type="button" class="btn" id="cliLimparBc">${icon("x")}<span>Clear quality</span></button>` : ""}
    </div>
    <p class="muted pos-nota">${icon("info")} <span>Pick one client. Click a quality bar or a BC line to filter the numbers; Ctrl+click to pick more than one.</span></p>
    ${!cliSel ? `<p class="vazio-td">No sales yet.</p>` : `
    <div class="pos-kpis pos-kpis-fix pos-kpis-6">
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Total contracts</span><span class="pos-kpi-v">${fmtN(m.contratos)}</span></div>
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Total bags</span><span class="pos-kpi-v">${fmtN(m.sacas)}</span></div>
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Bags delivered</span><span class="pos-kpi-v">${fmtN(m.saida)}</span></div>
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Bags to be delivered</span><span class="pos-kpi-v">${fmtN(m.saldo)}</span></div>
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Avg diff Arabica</span><span class="pos-kpi-v">${fmtDif(m.difA)}</span></div>
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Avg diff Conilon</span><span class="pos-kpi-v">${fmtDif(m.difC)}</span></div>
    </div>
    <section class="pos-card">
      <div class="pos-card-h pos-card-h-linha"><div><h2>Per quality</h2><p class="muted">Every contract with this client, by BC and screen. ⊞/⊟ opens or closes the screens.</p></div>
        <div class="pos-filtros"><button type="button" class="link" id="cliAbrirTudo">Expand all</button><button type="button" class="link" id="cliFecharTudo">Collapse all</button></div></div>
      <div class="tabela-wrap pos-tabela"><table class="tabela tabela-num pos-com-arvore">
        <thead><tr><th>Quality · screen</th><th>Quality description</th><th class="num">Contracts</th><th class="num">Total bags</th><th class="num">% of bags</th><th class="num">Delivered</th><th class="num">Bags to be delivered</th><th class="num">Avg diff</th></tr></thead>
        <tbody>${arvQual.join("") || `<tr><td colspan="8" class="vazio-td">No contracts for this client.</td></tr>`}</tbody>
        ${arvQual.length ? `<tfoot><tr class="total"><th scope="row">Total</th><td></td><td class="num forte">${fmtN(mCli.contratos)}</td>${celNum(mCli.sacas, { forte: true })}<td class="num forte">100%</td>${celNum(mCli.saida, { forte: true })}${celNum(mCli.saldo, { forte: true })}<td class="num forte">${difMista(mCli, doCli)}</td></tr></tfoot>` : ""}
      </table></div>
    </section>
    <div class="pos-duas">
      <section class="pos-card">
        <div class="pos-card-h"><h2>Bags per quality</h2><p class="muted">Delivered and to be delivered.</p></div>
        ${porSacas.length ? `<div class="pos-grafico"><canvas id="gCliSacas" role="img" aria-label="Bags per quality"></canvas></div>` : `<p class="vazio-td">No data.</p>`}
      </section>
      <section class="pos-card">
        <div class="pos-card-h"><h2>Avg diff per quality</h2><p class="muted">Simple average of the contract lines; Conilon diffs ÷ 100.</p></div>
        ${porDif.length ? `<div class="pos-grafico"><canvas id="gCliDif" role="img" aria-label="Average diff per quality"></canvas></div>` : `<p class="vazio-td">No data.</p>`}
      </section>
    </div>
    <section class="pos-card">
      <div class="pos-card-h"><h2>To be shipped</h2><p class="muted">⊞ opens the quality and the screen.</p></div>
      <div class="tabela-wrap pos-tabela pos-com-alto"><table class="tabela tabela-num pos-com-arvore">
        <thead><tr><th>Shipment</th><th class="num">Contracts</th><th class="num">Bags to be delivered</th><th class="num">Avg diff</th></tr></thead>
        <tbody>${arvEmb.join("") || `<tr><td colspan="4" class="vazio-td">Nothing left to ship for this client.</td></tr>`}</tbody>
        ${arvEmb.length ? `<tfoot><tr class="total"><th scope="row">Total</th><td class="num forte">${fmtN(mE.contratos)}</td>${celNum(mE.saldo, { forte: true })}<td class="num forte">${difMista(mE, aEmbarcar)}</td></tr></tfoot>` : ""}
      </table></div>
    </section>`}`;

    ligarAbasNoPainel();
    const caixa = $("#cliEscolha", alvo);
    $(".pos-multi-b", caixa).addEventListener("click", () => {
      cliAberto = !cliAberto;
      caixa.classList.toggle("aberta", cliAberto);
      if (cliAberto) { $(".pos-multi-busca", caixa).focus(); $(".pos-unico-op.on", caixa)?.scrollIntoView({ block: "nearest" }); }
    });
    const busca = $(".pos-multi-busca", caixa);
    busca.addEventListener("input", () => {
      const q = norm(busca.value);
      $$(".pos-unico-op", caixa).forEach((o) => { o.hidden = !!q && !norm(o.dataset.cli).includes(q); });
    });
    busca.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { const o = $$(".pos-unico-op", caixa).find((x) => !x.hidden); if (o) escolherCliente(o.dataset.cli); }
      if (e.key === "Escape") { cliAberto = false; caixa.classList.remove("aberta"); }
    });
    $$(".pos-unico-op", caixa).forEach((o) => o.addEventListener("click", () => escolherCliente(o.dataset.cli)));
    $("#cliLimparBc", alvo)?.addEventListener("click", () => { bcCli.clear(); desenhar(); });
    $$("tr[data-bc]", alvo).forEach((l) => l.addEventListener("click", (e) => selecionarBc(l.dataset.bc, e.ctrlKey || e.metaKey)));
    $$(".pos-com-tog", alvo).forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();  // abrir não filtra
      if (!trocadosCli.delete(b.dataset.no)) trocadosCli.add(b.dataset.no);
      desenhar();
    }));
    // abrir/fechar todas as qualidades da tabela "Per quality"
    const idsBc = [...new Set(doCli.map((r) => `q\u0001${r.padrao ?? ""}`))];
    $("#cliAbrirTudo", alvo)?.addEventListener("click", () => { idsBc.forEach((id) => trocadosCli.delete(id)); desenhar(); });
    $("#cliFecharTudo", alvo)?.addEventListener("click", () => { idsBc.forEach((id) => trocadosCli.add(id)); desenhar(); });

    if (porSacas.length) await semQuebrar(graficoSacasQualidade, $("#gCliSacas", alvo), porSacas, selecionarBc, bcCli);
    if (porDif.length) await semQuebrar(graficoQualidades, $("#gCliDif", alvo), porDif, selecionarBc, bcCli);
  };

  // ------------------------------------------------------------- aba Contracts
  // Cliente > mês de embarque > contrato, com o preço (fixação, bolsa, diff, fixado, final)
  // e a qualidade (BC, peneira e a especificação do contrato). Cliente e mês mostram os totais.
  const temPreco = dados.some((r) => r.status_fix != null || r.vlr_final != null);
  let ctrMostrar = "abertos";            // "abertos" (saldo ≥ 1) ou "todos"
  let ctrOrdem = "mes";                  // "mes" (mês > cliente) ou "cliente" (cliente > mês)
  let ctrBusca = "";                     // texto da busca (cliente, contrato, qualidade)
  let ctrDe = "", ctrAte = "";           // meses de embarque (vazio = sem limite)
  let ctrPadrao = "", ctrPeneira = "";   // qualidade (BC…) e peneira (vazio = todas)
  const ctrTrocados = new Set();         // nós abertos/fechados à mão (padrão: tudo fechado; com busca, aberto)
  const unidadeCurta = (u) => (!u ? "" : /ton/i.test(u) ? "$/t" : /cts|lb/i.test(u) ? "c/lb" : u);
  // preço médio ponderado pelas sacas, só dos contratos com preço final; Arábica e Conilon
  // separados (NY × Londres) e, dentro de cada um, só se a unidade for a mesma
  const precoMedio = (rows) => ["ARABICA", "CONILON"].map((esp) => {
    const comPreco = rows.filter((r) => (esp === "CONILON") === (r._esp === "CONILON") && (r._final ?? 0) > 0);
    if (!comPreco.length) return null;
    const unids = new Set(comPreco.map((r) => unidadeCurta(r.unidade)));
    const sac = comPreco.reduce((s, r) => s + (r.sacas ?? 0), 0);
    return unids.size !== 1 || !sac ? { esp, misto: true }
      : { esp, v: comPreco.reduce((s, r) => s + r._final * (r.sacas ?? 0), 0) / sac, u: [...unids][0] };
  }).filter(Boolean);
  const fmtPrecoMedio = (ps) => (!ps.length ? "—" : ps.map((p) => `${ps.length > 1 ? `${p.esp[0]} ` : ""}${p.misto
    ? `<span class="muted">${esc(tr("mixed units"))}</span>` : `${fmtN(p.v, 2)} <span class="muted">${esc(p.u)}</span>`}`).join(" · "));
  const rotFix = (s) => (!s ? "—" : /totalmente/i.test(s) ? tr("Fixed") : /parcial/i.test(s) ? tr("Partly fixed") : /pendente/i.test(s) ? tr("To fix") : s);
  const clsFix = (s) => (/totalmente/i.test(s ?? "") ? "ok" : /parcial/i.test(s ?? "") ? "alerta" : /pendente/i.test(s ?? "") ? "neutro" : "");

  // contratos marcados para passar para a HACOFCO (gravados no banco, iguais para todos)
  let hacofco;                           // Map contrato → { marcado_por, marcado_em }; null = sem a tabela
  let ctrSoHac = false;                  // mostrar só os marcados
  const marcado = (r) => !!hacofco?.has(r.contrato);
  const caixaHac = (r) => {
    const m = hacofco?.get(r.contrato);
    const dica = m ? `${tr("Marked")}${m.marcado_por ? ` ${tr("by")} ${m.marcado_por}` : ""}${m.marcado_em ? ` · ${dataHoraBR(m.marcado_em)}` : ""}` : tr("Mark to pass to HACOFCO");
    return `<td class="pos-ctr-hac"><label title="${esc(dica)}"><input type="checkbox" data-hac="${esc(r.contrato)}" ${m ? "checked" : ""} aria-label="${esc(`HACOFCO · ${r.contrato}`)}"></label></td>`;
  };
  const somaHac = (rows) => {
    const sel = rows.filter(marcado);
    return sel.length ? `<td class="pos-ctr-hac num"><span class="pos-ctr-hac-n" title="${esc(tr("Marked for HACOFCO"))}">✓ ${fmtN(sel.length)} · ${fmtN(sel.reduce((s, r) => s + (r.saldo ?? 0), 0))}</span></td>` : "<td></td>";
  };

  // Excel com os contratos marcados (todos, qualquer que seja o filtro da tela)
  const exportarHacofco = async (botao) => {
    const rows = dados.filter(marcado).sort((a, b) => (a._emb || "~").localeCompare(b._emb || "~") || a._cliente.localeCompare(b._cliente) || String(a.contrato).localeCompare(String(b.contrato)));
    if (!rows.length) { toast(tr("No contract marked for HACOFCO yet."), "erro"); return; }
    botao.disabled = true;
    try {
      const XLSX = await carregarXlsx();
      const data = (iso) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`) : null);
      const n2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
      const cab = ["Shipment", "Client", "Contract", "Issued", "Quality", "Screen", "Specification", "Variety", "Bags", "To be delivered",
        "Fixation", "Market", "Fix month", "Reference", "Diff", "Fixed", "Final price", "Unit", "Marked by", "Marked on"];
      const linhas = rows.map((r) => {
        const m = hacofco.get(r.contrato);
        return [r._emb ? data(`${r._emb}-01`) : null, r._cliente, r.contrato, data(r.emissao), r.padrao ?? "", r.peneira ?? "", r.qualidade ?? "", r.especie ?? "",
          r.sacas ?? 0, r.saldo ?? 0, rotFix(r.status_fix), r.bolsa ?? "", r.fixar_mes ? data(r.fixar_mes) : null, r.referencia ?? "", n2(r._dif),
          (r._fixado ?? 0) > 0 ? n2(r._fixado) : null, (r._final ?? 0) > 0 ? n2(r._final) : null, unidadeCurta(r.unidade),
          m?.marcado_por ?? "", m?.marcado_em ? data(m.marcado_em) : null];
      });
      const tot = ["Total", "", `${rows.length} ${tr(rows.length === 1 ? "contract" : "contracts")}`, null, "", "", "", "",
        rows.reduce((s, r) => s + (r.sacas ?? 0), 0), rows.reduce((s, r) => s + (r.saldo ?? 0), 0)];
      const ws = XLSX.utils.aoa_to_sheet([cab.map(tr), ...linhas, tot], { cellDates: true, dateNF: "dd/mm/yyyy" });
      ws["!cols"] = [10, 26, 16, 11, 7, 12, 60, 10, 9, 12, 11, 9, 10, 14, 8, 9, 11, 6, 12, 11].map((wch) => ({ wch }));
      ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: linhas.length, c: cab.length - 1 } }) };
      for (const [ref, c] of Object.entries(ws)) {
        if (ref[0] === "!" || /^[A-Z]+1$/.test(ref)) continue;
        if (/^A\d+$/.test(ref) && c.t === "d") c.z = "mmm/yyyy";
        else if (/^M\d+$/.test(ref) && c.t === "d") c.z = "mmm/yy";
        else if (/^[IJ]\d+$/.test(ref) && c.t === "n") c.z = "#,##0";
        else if (/^[OPQ]\d+$/.test(ref) && c.t === "n") c.z = "#,##0.00;(#,##0.00)";
      }
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "HACOFCO");
      XLSX.writeFile(wb, `HACOFCO contracts ${hojeIso()}.xlsx`);
    } catch (e) {
      toast(e.message, "erro");
    } finally {
      botao.disabled = false;
    }
  };

  const desenharContratos = async () => {
    limparGraficos();
    if (hacofco === undefined) hacofco = (await ctx.api.hacofcoMarcados?.().catch(() => null)) ?? null;
    const q = norm(ctrBusca);
    // padrões (BC…) de todos os contratos; peneiras só as do padrão escolhido
    const padroes = [...new Set(dados.map((r) => r.padrao).filter(Boolean))].sort(ordemPadrao);
    const peneiras = [...new Set(dados.filter((r) => !ctrPadrao || r.padrao === ctrPadrao).map((r) => r.peneira).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (ctrPadrao && !padroes.includes(ctrPadrao)) ctrPadrao = "";
    if (ctrPeneira && !peneiras.includes(ctrPeneira)) ctrPeneira = "";
    const base = dados.filter((r) => (ctrMostrar === "todos" || (r.saldo ?? 0) >= 1) && (!ctrSoHac || marcado(r))
      && (!ctrDe || (r._emb && r._emb >= ctrDe)) && (!ctrAte || (r._emb && r._emb <= ctrAte))
      && (!ctrPadrao || r.padrao === ctrPadrao) && (!ctrPeneira || r.peneira === ctrPeneira)
      && (!q || norm(`${r._cliente} ${r.contrato} ${r.referencia ?? ""} ${r.padrao ?? ""} ${r.peneira ?? ""} ${r.qualidade ?? ""}`).includes(q)));
    const mesesEmb = [...new Set(dados.map((r) => r._emb).filter(Boolean))].sort();
    // os dois níveis: cliente > mês ou mês > cliente (clientes do maior para o menor em sacas; meses em ordem)
    const DIM = {
      cliente: { chave: (r) => r._cliente, rot: (k) => `<strong>${esc(k)}</strong>`, ordem: (ga, gb) => gb.sac - ga.sac || ga.k.localeCompare(gb.k) },
      mes: { chave: (r) => r._emb ?? "", rot: (k) => esc(k ? rotMesLongo(k) : tr("No date")), ordem: (ga, gb) => (ga.k || "~").localeCompare(gb.k || "~") },
    };
    const [d0, d1] = ctrOrdem === "mes" ? [DIM.mes, DIM.cliente] : [DIM.cliente, DIM.mes];
    const agrupar = (rows, dim) => {
      const mp = new Map();
      for (const r of rows) { const k = dim.chave(r); (mp.get(k) ?? mp.set(k, []).get(k)).push(r); }
      return [...mp].map(([k, g]) => ({ k, rows: g, sac: g.reduce((s, r) => s + (r.sacas ?? 0), 0) })).sort(dim.ordem);
    };
    const grupos = agrupar(base, d0);
    const clientes = new Set(base.map((r) => r._cliente));
    const aberto = (id) => (q ? !ctrTrocados.has(id) : ctrTrocados.has(id));
    const tog = (id, ab) => `<button type="button" class="pos-com-tog" data-no="${esc(id)}" aria-expanded="${ab}" title="${ab ? "Collapse" : "Expand"}">${ab ? "⊟" : "⊞"}</button>`;
    const totais = (rows) => {
      const mg = medidasComercial(rows);
      return `<td class="num">${fmtN(mg.contratos)}</td>${celNum(mg.sacas)}${celNum(mg.saldo)}<td></td><td></td><td></td><td class="num">${difMista(mg, rows)}</td><td></td>${somaHac(rows)}<td class="num">${fmtPrecoMedio(precoMedio(rows))}</td>`;
    };
    const linhas = grupos.flatMap(({ k: k0, rows }) => {
      const idC = `${ctrOrdem}\u0001${k0}`, abC = aberto(idC);
      return [`<tr class="pos-com-n0"><td colspan="2">${tog(idC, abC)}${d0.rot(k0)}</td>${totais(rows)}</tr>`,
        ...(!abC ? [] : agrupar(rows, d1).flatMap(({ k: k1, rows: g }) => {
          const idM = `${idC}\u0001${k1}`, abM = aberto(idM);
          return [`<tr class="pos-com-n1"><td colspan="2" style="padding-left:28px">${tog(idM, abM)}${d1.rot(k1)}</td>${totais(g)}</tr>`,
            ...(!abM ? [] : [...g].sort((a, b) => ordemPadrao(a.padrao || "~", b.padrao || "~") || String(a.contrato).localeCompare(String(b.contrato))).map((r) => `
              <tr class="pos-com-n2 pos-ctr-linha">
                <td style="padding-left:56px"><strong>${esc(r.contrato)}</strong>${r.emissao ? `<div class="muted pos-ctr-sub">${esc(fmtData(r.emissao))}</div>` : ""}</td>
                <td class="pos-ctr-qual"><strong>${esc(r.padrao ?? "—")}</strong>${r.peneira ? ` · ${esc(r.peneira)}` : ""}${r.qualidade ? `<div class="pos-ctr-espec">${esc(r.qualidade)}</div>` : ""}</td>
                <td></td>${celNum(r.sacas)}${celNum(r.saldo)}
                <td>${r.status_fix ? `<span class="pill pill-${clsFix(r.status_fix)}">${esc(rotFix(r.status_fix))}</span>` : "—"}</td>
                <td>${esc([r.bolsa, r.fixar_mes ? rotMes(mesIso(r.fixar_mes)) : null].filter(Boolean).join(" · ") || "—")}</td>
                <td class="pos-ctr-ref">${esc(r.referencia ?? "—")}</td>
                <td class="num">${fmtDif(r._dif)}</td>
                <td class="num">${(r._fixado ?? 0) > 0 ? fmtN(r._fixado, 2) : "—"}</td>
                ${caixaHac(r)}
                <td class="num">${(r._final ?? 0) > 0 ? `<strong>${fmtN(r._final, 2)}</strong> <span class="muted">${esc(unidadeCurta(r.unidade))}</span>` : "—"}</td>
              </tr>`))];
        }))];
    });
    const mT = medidasComercial(base);
    const opMes = (sel, vazio) => `<option value="">${esc(vazio)}</option>${mesesEmb.map((m) => `<option value="${m}" ${m === sel ? "selected" : ""}>${esc(rotMesLongo(m))}</option>`).join("")}`;
    const opLista = (vals, sel, vazio) => `<option value="">${esc(vazio)}</option>${vals.map((v) => `<option value="${esc(v)}" ${v === sel ? "selected" : ""}>${esc(v)}</option>`).join("")}`;

    const nHac = dados.filter(marcado).length;
    const rolagem = $(".pos-ctr", alvo)?.closest(".tabela-wrap")?.scrollTop ?? 0; // marcar não perde o lugar na tabela
    alvo.innerHTML = `
    ${abasNoPainel()}
    ${hacofco === null ? `<p class="muted pos-nota pos-nota-bloco">${icon("info")} The HACOFCO list could not be loaded (run section 41 of supabase/schema.sql, or check your access to Dashboard Sales).</p>` : ""}
    <div class="pos-filtros">
      <label class="pos-ctr-so-hac"><input type="checkbox" id="ctrSoHac" ${ctrSoHac ? "checked" : ""}><span>Only HACOFCO</span></label>
      <button type="button" class="btn" id="ctrExportar" ${nHac ? "" : "disabled"} title="Download the contracts marked for HACOFCO">${icon("download")}<span>Export HACOFCO (${fmtN(nHac)})</span></button>
      ${segmentos("ctrOrdem", [["mes", "Month › client"], ["cliente", "Client › month"]], ctrOrdem)}
      ${segmentos("ctrMostrar", [["abertos", "Open contracts"], ["todos", "All contracts"]], ctrMostrar)}
      <label class="pos-mes"><span>Shipment from</span><select id="ctrDe">${opMes(ctrDe, tr("Any"))}</select></label>
      <label class="pos-mes"><span>to</span><select id="ctrAte">${opMes(ctrAte, tr("Any"))}</select></label>
      <label class="pos-mes"><span>Quality</span><select id="ctrPadrao">${opLista(padroes, ctrPadrao, tr("All qualities"))}</select></label>
      <label class="pos-mes"><span>Screen</span><select id="ctrPeneira">${opLista(peneiras, ctrPeneira, tr("All screens"))}</select></label>
      <label class="busca sm">${icon("search")}<input type="search" id="ctrBusca" placeholder="${esc(tr("Search client, contract, reference or quality…"))}" value="${esc(ctrBusca)}"></label>
      <button type="button" class="link" id="ctrAbrir">Expand all</button><button type="button" class="link" id="ctrFechar">Collapse all</button>
    </div>
    ${temPreco ? "" : `<p class="muted pos-nota pos-nota-bloco">${icon("info")} Prices appear after the next Digisul update (or a new spreadsheet upload).</p>`}
    <p class="muted pos-nota">${icon("info")} <span>${ctrOrdem === "mes" ? "Shipment month › client › contract" : "Client › shipment month › contract"}. Month and client lines show the totals; the average final price is weighted by bags (fixed contracts only).</span></p>
    <section class="pos-card">
      <div class="tabela-wrap pos-tabela pos-com-alto"><table class="tabela tabela-num pos-com-arvore pos-ctr">
        <thead><tr><th>${ctrOrdem === "mes" ? "Shipment · client · contract" : "Client · shipment · contract"}</th><th>Quality · screen · specification</th><th class="num">Contracts</th><th class="num">Bags</th><th class="num">To be delivered</th>
          <th>Fixation</th><th>Market · month</th><th>Reference</th><th class="num">Diff</th><th class="num">Fixed</th><th class="pos-ctr-hac" title="Mark the contracts to pass to HACOFCO">HACOFCO</th><th class="num">Final price</th></tr></thead>
        <tbody>${linhas.join("") || `<tr><td colspan="12" class="vazio-td">No contracts with these filters.</td></tr>`}</tbody>
        ${clientes.size ? `<tfoot><tr class="total"><th scope="row" colspan="2">Total · ${fmtN(clientes.size)} ${esc(tr(clientes.size === 1 ? "client" : "clients"))}</th><td class="num forte">${fmtN(mT.contratos)}</td>${celNum(mT.sacas, { forte: true })}${celNum(mT.saldo, { forte: true })}<td></td><td></td><td></td><td class="num forte">${difMista(mT, base)}</td><td></td>${somaHac(base)}<td class="num forte">${fmtPrecoMedio(precoMedio(base))}</td></tr></tfoot>` : ""}
      </table></div>
    </section>`;

    ligarAbasNoPainel();
    const caixaTabela = $(".pos-ctr", alvo)?.closest(".tabela-wrap");
    if (caixaTabela) caixaTabela.scrollTop = rolagem;
    $("#ctrSoHac", alvo).addEventListener("change", (e) => { ctrSoHac = e.target.checked; desenhar(); });
    $("#ctrExportar", alvo).addEventListener("click", (e) => exportarHacofco(e.currentTarget));
    // marcar / desmarcar: grava na hora (para todos) e redesenha os totais
    $$("input[data-hac]", alvo).forEach((cx) => cx.addEventListener("change", async () => {
      const ctr = cx.dataset.hac, on = cx.checked;
      if (!hacofco) { cx.checked = !on; toast(tr("The HACOFCO list is not available."), "erro"); return; }
      cx.disabled = true;
      try {
        await ctx.api.marcarHacofco(ctr, on);
        if (on) hacofco.set(ctr, { contrato: ctr, marcado_por: null, marcado_em: new Date().toISOString() });
        else hacofco.delete(ctr);
        // a lista do banco: quem marcou e o que os outros marcaram enquanto isso
        hacofco = (await ctx.api.hacofcoMarcados().catch(() => null)) ?? hacofco;
      } catch (e) {
        cx.checked = !on;
        toast(e.message, "erro");
      }
      desenhar();
    }));
    ligarSegmentos(alvo, "ctrMostrar", (v) => { ctrMostrar = v; desenhar(); });
    ligarSegmentos(alvo, "ctrOrdem", (v) => { ctrOrdem = v; ctrTrocados.clear(); desenhar(); });
    $("#ctrDe", alvo).addEventListener("change", (e) => { ctrDe = e.target.value; desenhar(); });
    $("#ctrAte", alvo).addEventListener("change", (e) => { ctrAte = e.target.value; desenhar(); });
    $("#ctrPadrao", alvo).addEventListener("change", (e) => { ctrPadrao = e.target.value; desenhar(); });
    $("#ctrPeneira", alvo).addEventListener("change", (e) => { ctrPeneira = e.target.value; desenhar(); });
    let espera;
    $("#ctrBusca", alvo).addEventListener("input", (e) => {
      clearTimeout(espera);
      espera = setTimeout(() => {
        ctrBusca = e.target.value; ctrTrocados.clear(); desenhar();
        const b = $("#ctrBusca", alvo); b.focus(); b.setSelectionRange(b.value.length, b.value.length);
      }, 250);
    });
    $$(".pos-com-tog", alvo).forEach((b) => b.addEventListener("click", () => { if (!ctrTrocados.delete(b.dataset.no)) ctrTrocados.add(b.dataset.no); desenhar(); }));
    // abrir tudo: os dois níveis; fechar tudo: só o primeiro
    const ids = grupos.flatMap(({ k, rows }) => [`${ctrOrdem}\u0001${k}`, ...new Set(rows.map((r) => `${ctrOrdem}\u0001${k}\u0001${d1.chave(r)}`))]);
    $("#ctrAbrir", alvo).addEventListener("click", () => { ctrTrocados.clear(); if (!q) ids.forEach((id) => ctrTrocados.add(id)); desenhar(); });
    $("#ctrFechar", alvo).addEventListener("click", () => { ctrTrocados.clear(); if (q) ids.forEach((id) => ctrTrocados.add(id)); desenhar(); });
  };

  // abas no cabeçalho verde da página (como no Dashboard Purchases)
  const ABAS_COM = [["geral", "Sales Overview", "chart"], ["cliente", "By client", "users"], ["contratos", "Contracts", "file"]];
  let aba = (() => { try { const a = sessionStorage.getItem(CHAVE_ABA_COM); return ABAS_COM.some(([k]) => k === a) ? a : "geral"; } catch { return "geral"; } })();
  const montarAbas = () => {
    const cab = alvo.closest(".visor")?.querySelector("header.cab");
    if (!cab) return false;
    cab.querySelector("#comAbas")?.remove();
    const nav = document.createElement("nav");
    nav.className = "cab-abas"; nav.id = "comAbas"; nav.setAttribute("role", "tablist");
    nav.innerHTML = ABAS_COM.map(([k, t, ic]) => `<button type="button" role="tab" data-aba="${k}" class="${k === aba ? "on" : ""}" aria-selected="${k === aba}">${icon(ic)}<span>${esc(tr(t))}</span></button>`).join("");
    nav.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => trocarAba(b.dataset.aba)));
    cab.appendChild(nav);
    return true;
  };
  const trocarAba = (k) => {
    if (k === aba) return;
    aba = k;
    try { sessionStorage.setItem(CHAVE_ABA_COM, k); } catch { /* fica só nesta tela */ }
    listaAberta = null; cliAberto = false;
    const nav = alvo.closest(".visor")?.querySelector("#comAbas");
    nav?.querySelectorAll("button").forEach((b) => { const on = b.dataset.aba === k; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); });
    desenhar();
  };
  // sem o cabeçalho (ex.: tela cheia), as abas ficam no topo do painel
  const abasNoCabecalho = montarAbas();
  const abasNoPainel = () => (abasNoCabecalho ? "" : `<div class="pos-filtros">${segmentos("comAbasSeg", ABAS_COM.map(([k, t]) => [k, t]), aba)}</div>`);
  const ligarAbasNoPainel = () => ligarSegmentos(alvo, "comAbasSeg", trocarAba);
  const desenhar = () => (aba === "cliente" ? desenharCliente() : aba === "contratos" ? desenharContratos() : desenharGeral());

  // clique fora da lista aberta fecha (uma vez por página)
  const fechar = (e) => {
    if (!alvo.isConnected) { document.removeEventListener("click", fechar); return; }
    if (listaAberta && !e.target.closest?.("[data-multi]")) {
      listaAberta = null;
      $$("[data-multi]", alvo).forEach((c) => c.classList.remove("aberta"));
    }
    if (cliAberto && !e.target.closest?.("#cliEscolha")) {
      cliAberto = false;
      $("#cliEscolha", alvo)?.classList.remove("aberta");
    }
  };
  document.addEventListener("click", fechar);
  await desenhar();
}

// =====================================================================
// DASHBOARD PURCHASES (portal:position-purchasing)
// Todas as compras (tipo 'compras', histórico inteiro) + o saldo a entregar dos
// contratos em aberto (tipo 'purchases') + o corretor de cada contrato, que não
// está no Position: vem ao vivo do Digisul pelo brascof-api (/api/compras-corretores).
// Mês = mês da emissão do contrato. Diferencial médio ponderado pelas sacas:
// Arábica na bolsa de NY (¢/lb), Conilon na de Londres (ver difConilonCompra).
// Corretagem estimada = valor final (R$) × % cadastrada no Digisul.
// =====================================================================
const SEM_CORRETOR = "(no broker)";
// textos da aba Overview: compras (Purchases Overview) ou vendas internas (Domestic Sales)
const ROT_CP = {
  titulo: "Purchases", forn: "Supplier", fornQS: "Supplier / quality / screen", aRec: "To receive", kpiRec: "Bags to receive", dif: "Diff bica",
  nota: "Purchases by contract issue date. The filters above apply to every view; click a month, a supplier, a quality, a broker or a quality bar to filter the other views; Ctrl+click to pick more than one.",
  porMes: "Purchases by month", semDados: "No purchases for these filters.", top: "Top suppliers",
  porMesSub: "Bags by contract issue month, Arabica and Conilon, with the running total of the period. Click a month to see only its purchases on the whole page.",
  matriz: "Bags per supplier · month by month", matrizMes: "Bags purchased in each month.",
};
const ROT_DOM = {
  titulo: "Domestic Sales", forn: "Client", fornQS: "Client / quality / screen", aRec: "To deliver", kpiRec: "Bags to deliver", dif: "Diff",
  nota: "Domestic sales by contract issue date. The filters above apply to every view; click a month, a client, a quality, a broker or a quality bar to filter the other views; Ctrl+click to pick more than one.",
  porMes: "Domestic sales by month", semDados: "No domestic sales for these filters.", top: "Top clients",
  porMesSub: "Bags by contract issue month, Arabica and Conilon, with the running total of the period. Click a month to see only its sales on the whole page.",
  matriz: "Bags per client · month by month", matrizMes: "Bags sold in each month.",
};
const CHAVE_ABA_CP = "bi-compras-aba"; // aba aberta do Dashboard Purchases (nesta sessão do navegador)
// "Diferencial por Categoria de Peneiras" do contrato de compra (o Diferencial do Position é o
// Diferencial Bica). Cada coluna só aparece quando algum contrato da tabela tem o valor.
const COMPS_DIF = [["ltgb", "GTLB"], ["mtgb", "MTGB"], ["lg", "LG"], ["moka", "Moka"], ["grinder", "Grinder"]];
const contratoPaiCompra = (c) => String(c ?? "").match(/^(BR[CV]-\d+\/\d{2})/)?.[1] ?? null;
// Diferencial do Conilon nas compras: parte dos contratos vem do Digisul multiplicada por 100
// (-2043 = -20,43; -609 = -6,09) e parte já vem certa (-22,98; -4,54). Nenhum diferencial real
// passa de ±25 e o menor multiplicado é 33 (= -0,33): de 30 para cima divide por 100.
// (Nas vendas todos vêm ×100: o Dashboard Sales divide todos.)
const difConilonCompra = (d) => (d == null ? null : Math.abs(d) >= 30 ? d / 100 : d);
// Diferencial das vendas internas: 0 = não preenchido (não entra na média). Na Arábica parte vem
// ×100 a mais (-19500 = -195,00 ¢/lb; nenhum real chega a ±1000); no Conilon vale difConilonCompra e
// o que nem assim fica abaixo de ±30 é erro de digitação no Digisul (ex.: 20040) e fica fora da média.
const difVendaInt = (d, esp) => {
  if (!d) return null;
  if (esp === "ARABICA") return Math.abs(d) >= 1000 ? d / 100 : d;
  const x = difConilonCompra(d);
  return esp === "CONILON" && Math.abs(x) >= 30 ? null : x;
};
// Contrato a fixar que ainda não entregou nada vem do Digisul com preço provisório (R$ 0,01 a 0,60
// por saca): não conta no preço médio. Nenhum preço real de café chega perto de R$ 100/saca.
const PRECO_MIN_SACA = 100;
const temPrecoCompra = (r) => r.valor > 0 && r.sacas > 0 && r.valor / r.sacas >= PRECO_MIN_SACA;

function medidasCompra(linhas) {
  const m = { contratos: 0, sacas: 0, sacasA: 0, sacasC: 0, valor: 0, valorA: 0, valorSacasA: 0, valorC: 0, valorSacasC: 0,
    difA: null, difC: null, aEnt: 0, aEntA: 0, aEntC: 0 };
  const ctr = new Set(), dA = [0, 0], dC = [0, 0];
  for (const r of linhas) {
    const s = r.sacas ?? 0;
    ctr.add(r.contrato);
    m.sacas += s; m.valor += r.valor ?? 0; m.aEnt += r._aEnt;
    if (r._esp === "ARABICA") {
      m.sacasA += s; m.aEntA += r._aEnt;
      if (temPrecoCompra(r)) { m.valorA += r.valor; m.valorSacasA += s; }
      if (r._difA != null && s) { dA[0] += r._difA * s; dA[1] += s; }
    } else if (r._esp === "CONILON") {
      m.sacasC += s; m.aEntC += r._aEnt;
      if (temPrecoCompra(r)) { m.valorC += r.valor; m.valorSacasC += s; }
      if (r._difC != null && s) { dC[0] += r._difC * s; dC[1] += s; }
    }
  }
  m.contratos = ctr.size;
  if (dA[1]) m.difA = dA[0] / dA[1];
  if (dC[1]) m.difC = dC[0] / dC[1];
  m.precoA = m.valorSacasA ? m.valorA / m.valorSacasA : null;
  m.precoC = m.valorSacasC ? m.valorC / m.valorSacasC : null;
  return m;
}

// Lista de escolha com caixinhas (mesmo visual das do Dashboard Sales)
function listaMulti({ k, rot, ops, sel, fmt, aberta }) {
  const txt = (v) => (fmt ? fmt(v) : v);
  const resumo = !sel.size ? tr("All") : sel.size === 1 ? txt([...sel][0]) : `${sel.size} ${tr("selected")}`;
  return `<div class="pos-mes pos-multi${aberta ? " aberta" : ""}" data-multi="${k}"><span>${esc(tr(rot))}</span>
    <button type="button" class="pos-multi-b${sel.size ? " ativo" : ""}" aria-haspopup="listbox" aria-expanded="${aberta}"><span>${esc(resumo)}</span><span class="pos-multi-seta" aria-hidden="true">▾</span></button>
    <div class="pos-multi-p" role="listbox" aria-multiselectable="true">
      ${ops.length > 8 ? `<input type="search" class="pos-multi-busca" placeholder="${esc(tr("Search…"))}" aria-label="${esc(tr("Search"))}">` : ""}
      <div class="pos-multi-acoes"><button type="button" data-todos>${esc(tr("Select all"))}</button><button type="button" data-limpar>${esc(tr("Clear"))}</button></div>
      <div class="pos-multi-ops">${ops.map((v) => `<label><input type="checkbox" value="${esc(v)}" ${sel.has(v) ? "checked" : ""}><span>${esc(txt(v))}</span></label>`).join("")}</div>
    </div></div>`;
}
// estado = { aberta } (compartilhado com quem desenha); aplicar(k, valores) redesenha e devolve a promessa
function ligarListasMulti(alvo, estado, aplicar) {
  $$("[data-multi]", alvo).forEach((caixa) => {
    const k = caixa.dataset.multi, p = $(".pos-multi-p", caixa);
    $(".pos-multi-b", caixa).addEventListener("click", () => {
      estado.aberta = estado.aberta === k ? null : k;
      $$("[data-multi]", alvo).forEach((c) => c.classList.toggle("aberta", c.dataset.multi === estado.aberta));
      if (estado.aberta) $(".pos-multi-busca", caixa)?.focus();
    });
    const aplicarAqui = (valores) => {
      const rolagem = $(".pos-multi-ops", caixa).scrollTop;
      aplicar(k, valores).then(() => { const o = $(`[data-multi="${k}"] .pos-multi-ops`, alvo); if (o) o.scrollTop = rolagem; });
    };
    $$("input[type=checkbox]", p).forEach((cb) => cb.addEventListener("change", () => aplicarAqui($$("input[type=checkbox]:checked", p).map((x) => x.value))));
    $("[data-todos]", p).addEventListener("click", () => aplicarAqui($$("input[type=checkbox]", p).filter((x) => !x.closest("label").hidden).map((x) => x.value)));
    $("[data-limpar]", p).addEventListener("click", () => aplicarAqui([]));
    $(".pos-multi-busca", p)?.addEventListener("input", (e) => {
      const q = norm(e.target.value);
      $$("label", p).forEach((l) => { l.hidden = !!q && !norm(l.textContent).includes(q); });
    });
  });
}

// barras empilhadas Arábica / Conilon por mês + linha do acumulado (eixo da direita)
// meses e aoClicar(mes, varios): clicar num mês (barra ou coluna) filtra a página; selecao = meses escolhidos (os outros ficam apagados)
async function graficoComprasMes(canvas, { rotulos, arabica, conilon, acumulado, meses = [], aoClicar, selecao = new Set() }) {
  const Chart = await carregarChart();
  const t = tema(canvas);
  const apaga = (cor) => (/^#[0-9a-f]{6}$/i.test(cor) ? `${cor}55` : t.grade);
  const cores = (cor) => meses.length ? meses.map((m) => (!selecao.size || selecao.has(m) ? cor : apaga(cor))) : cor;
  const c = new Chart(canvas, {
    data: {
      labels: rotulos,
      datasets: [
        { type: "line", label: tr("Accumulated"), data: acumulado, yAxisID: "y2", borderColor: t.tinta2, backgroundColor: t.tinta2, borderWidth: 2,
          borderDash: [5, 4], pointRadius: 2.5, pointHoverRadius: 5, tension: 0.25, order: 0 },
        { type: "bar", label: "Arabica", data: arabica, backgroundColor: cores(t.s1), borderRadius: 3, maxBarThickness: 34, stack: "s", order: 1 },
        { type: "bar", label: "Conilon", data: conilon, backgroundColor: cores(t.s2), borderRadius: 3, maxBarThickness: 34, stack: "s", order: 1 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
      interaction: { mode: "index", intersect: false },
      onClick: (e, els) => { if (aoClicar && els.length && meses[els[0].index]) depoisDoClique(aoClicar, meses[els[0].index], e); },
      onHover: (e, els) => { if (aoClicar) e.native.target.style.cursor = els.length ? "pointer" : "default"; },
      scales: {
        x: { stacked: true, grid: { display: false }, border: { color: t.grade }, ticks: { color: t.muda, font: { size: 11 } } },
        y: { stacked: true, grid: { color: t.grade }, border: { display: false }, ticks: { color: t.muda, font: { size: 11 }, callback: (v) => fmtK(v) },
          title: { display: true, text: tr("bags (60 kg)"), color: t.muda, font: { size: 11 } } },
        y2: { position: "right", grid: { display: false }, border: { display: false }, beginAtZero: true,
          ticks: { color: t.muda, font: { size: 11 }, callback: (v) => fmtK(v) },
          title: { display: true, text: tr("accumulated"), color: t.muda, font: { size: 11 } } },
      },
      plugins: {
        legend: { position: "top", align: "start", labels: { color: t.tinta2, boxWidth: 10, boxHeight: 10, padding: 14, font: { size: 12 } } },
        tooltip: { callbacks: { label: (ctx) => ` ${ctx.dataset.label}: ${fmtN(ctx.raw)} ${tr("bags")}` } },
      },
    },
  });
  graficos.push(c);
}

// diferencial médio por qualidade (uma espécie por vez: as unidades são diferentes)
async function graficoDifQualidade(canvas, itens, unidade, aoClicar, selecao) {
  const Chart = await carregarChart();
  const t = tema(canvas);
  const apagada = /^#[0-9a-f]{6}$/i.test(t.s1) ? `${t.s1}55` : t.grade;
  const c = new Chart(canvas, {
    type: "bar",
    data: { labels: itens.map((x) => x.padrao), datasets: [{ data: itens.map((x) => arred(x.dif)),
      backgroundColor: itens.map((x) => (!selecao.size || selecao.has(x.padrao) ? t.s1 : apagada)), borderRadius: 3, maxBarThickness: 34 }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 250 }, layout: { padding: { top: 18, bottom: 4 } },
      onClick: (e, els) => { if (els.length) depoisDoClique(aoClicar, itens[els[0].index].padrao, e); },
      onHover: (e, els) => { e.native.target.style.cursor = els.length ? "pointer" : "default"; },
      scales: {
        x: { grid: { display: false }, border: { color: t.grade }, ticks: { color: t.muda, font: { size: 11 } } },
        y: { grid: { color: t.grade }, border: { display: false }, ticks: { color: t.muda, font: { size: 11 } }, grace: "8%" },
      },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: {
          title: (ctx) => `${tr("Quality")} ${ctx[0].label}`,
          label: (ctx) => { const x = itens[ctx.dataIndex]; return [` ${tr("Avg diff")}: ${fmtDif(x.dif)} ${unidade}`, ` ${tr("Bags")}: ${fmtN(x.sacas)}`]; },
        } },
      },
    },
    plugins: [rotulosGrafico],
  });
  graficos.push(c);
}

async function painelComprasDash(alvo, carga, ctx) {
  alvo.classList.add("pos-comercial"); // séries no verde da marca, Conilon em dourado (css)
  let dados = null, abertos = [], vendasInt = [];
  try {
    const d = await ctx.api.positionDetalhe(["compras", "purchases", "vendas_internas"]);
    dados = d.compras ?? null;
    abertos = d.purchases ?? [];
    vendasInt = d.vendas_internas ?? [];
  } catch { /* cai no aviso abaixo */ }
  if (!dados) {
    alvo.innerHTML = `<p class="muted pos-nota pos-nota-bloco">${icon("info")} Upload the Position again (or update from Digisul) to build this view — it needs every purchase contract.</p>`;
    return;
  }
  const porContrato = new Map(abertos.map((r) => [r.contrato, r]));
  const prepComum = (r) => {
    r._esp = norm(r.especie);
    const bolsa = norm(r.bolsa);
    // diferencial só conta na bolsa da espécie (um contrato de Conilon na BMF tem outra unidade)
    r._difA = r._esp === "ARABICA" && bolsa === "NY" ? r.diferencial : null;
    r._difC = r._esp === "CONILON" && bolsa === "LONDRES" ? difConilonCompra(r.diferencial) : null;
    r._dif = r._esp === "CONILON" ? difConilonCompra(r.diferencial) : r.diferencial;
    r._mes = mesIso(r.emissao);
    r._tipo = tipoPadrao(r.padrao);
  };
  // aba Domestic Sales: as vendas internas no mesmo formato das compras (cliente no lugar do fornecedor).
  // Vencimento da venda como no Dashboard Brokers: 1º vencimento se Normal, senão a previsão de embarque.
  const dadosDom = vendasInt.map((v) => {
    const r = { contrato: v.contrato, fornecedor: v.cliente, emissao: v.emissao, safra: v.safra, sacas: v.sacas, padrao: v.padrao,
      especie: v.especie, bolsa: v.bolsa, modalidade: v.modalidade, diferencial: difVendaInt(v.diferencial, norm(v.especie)), preco: v.preco, valor: v.valor };
    prepComum(r);
    r._dom = true;
    r._aEnt = v.a_entregar > 0 ? v.a_entregar : 0;
    r._pen = v.peneira ?? null;
    r._venc = (norm(v.modalidade) === "NORMAL" ? v.vencimento : v.prev_embarque) ?? v.vencimento ?? v.prev_embarque ?? null;
    r._difs = {}; r._corr = null; r._ab = null; r._dolar = null; r._vfix = null;
    return r;
  });
  const dadosCp = dados;
  for (const r of dados) {
    prepComum(r);
    const aberto = porContrato.get(r.contrato);
    // a receber: saldo dos contratos de compra em aberto (o café que ainda vamos receber)
    r._aEnt = aberto?.a_entregar > 0 ? aberto.a_entregar : 0;
    r._pen = aberto?.peneira ?? null;
    r._difs = {};
    r._venc = null; // vencimento do contrato (vem do Digisul com os corretores)
    r._corr = null;
    r._ab = aberto ?? null; // linha do contrato em aberto (lotes a fixar, mês da bolsa, quem fixa)
    r._dolar = null; r._vfix = null; // dólar e valor fixado na bolsa (Digisul)
  }

  // corretores, peneira e diferenciais por componente: ao vivo do Digisul (brascof-api);
  // sem eles o resto do painel funciona normalmente
  let corretoresErro = null, corretoresEm = null, difsAviso = null, corrDomErro = null;
  const carregarCorretores = async () => {
    try {
      const j = await ctx.api.comprasCorretores();
      // corretores das vendas internas (aba Domestic Sales): vêm na mesma resposta, em `vendas`
      const mapaV = j.vendas ?? null;
      corrDomErro = mapaV ? null : j.erroVendas || "Domestic sales brokers are not available from Digisul yet.";
      for (const r of dadosDom) {
        const lista = mapaV?.[r.contrato] ?? mapaV?.[contratoPaiCompra(r.contrato)] ?? null;
        r._corr = lista?.length ? lista : null;
      }
      const mapa = j.contratos ?? {}, compras = j.compras ?? null;
      for (const r of dadosCp) {
        const lista = mapa[r.contrato] ?? mapa[contratoPaiCompra(r.contrato)] ?? null;
        r._corr = lista?.length ? lista : null;
        const c = compras?.[r.contrato];
        if (!c) continue;
        r._pen = c.peneira ?? r._pen;
        r._venc = c.vencimento ?? null;
        r._dolar = c.dolar ?? null;
        r._vfix = c.valor_fixado ?? null;
        r._difs = Object.fromEntries(Object.entries(c.dif ?? {}).map(([k, v]) => [k, r._esp === "CONILON" ? difConilonCompra(v) : v]));
      }
      // diferencial por categoria de peneira: depende da consulta brascof_pesq_diferencial_peneira no Digisul
      const temDifs = dadosCp.some((r) => Object.keys(r._difs).length);
      difsAviso = temDifs ? null : j.erroDifPeneira
        ? "Diffs by screen category (GTLB, MTGB, LG) are not available from Digisul yet: the query brascof_pesq_diferencial_peneira must be created there."
        : null;
      corretoresEm = j.consultadoEm ?? new Date().toISOString();
      corretoresErro = null;
    } catch (e) { corretoresErro = e.message; }
  };
  const nomesCorretor = (r) => (r._corr ? [...new Set(r._corr.map((c) => c.nome))] : [SEM_CORRETOR]);

  const alfa = (a, b) => a.localeCompare(b);
  // [chave, rótulo, valores da linha (lista), ordem]
  const FILTROS = [
    ["especie", "Variety", (r) => [r.especie], alfa],
    ["safra", "Crop", (r) => [r.safra], (a, b) => b.localeCompare(a)],
    ["tipo", "Quality group", (r) => [r._tipo], ordemTipo],
    ["padrao", "Quality", (r) => [r.padrao], ordemPadrao],
    ["fornecedor", "Supplier", (r) => [r.fornecedor], alfa],
    ["corretor", "Broker", nomesCorretor, alfa],
    ["modalidade", "Type", (r) => [r.modalidade], alfa],
  ];
  const filtro = Object.fromEntries(FILTROS.map(([k]) => [k, new Set()]));
  const hoje = mesIso(hojeIso());
  let de = `${hoje.slice(0, 4)}-01`, ate = hoje;
  let espDif = "ARABICA", espForn = "ARABICA", visaoMatriz = "mes", busca = "";
  const abertosForn = new Set(); // nós abertos da árvore fornecedor > qualidade > peneira
  const abertosMesFix = new Set(); // meses da bolsa abertos na aba Fixations
  const estadoLista = { aberta: null };
  const noPeriodo = (r) => !!r._mes && r._mes >= de && r._mes <= ate;
  // meses clicados no gráfico "Purchases by month" (vazio = o período inteiro): filtram toda a aba
  const mesSel = new Set();
  const noMes = (r) => !mesSel.size || mesSel.has(r._mes);
  const selecionarMes = (mes, varios) => {
    if (varios) { if (!mesSel.delete(mes)) mesSel.add(mes); }
    else if (mesSel.size === 1 && mesSel.has(mes)) mesSel.clear();
    else { mesSel.clear(); mesSel.add(mes); }
    desenhar();
  };
  // período mudou: sai o mês escolhido que ficou de fora
  const ajustarMesSel = () => { for (const mes of [...mesSel]) if (mes < de || mes > ate) mesSel.delete(mes); };
  // filtro de contrato: parte do número, sem diferenciar maiúsculas ("0459/26", "brc-0459")
  const passaBusca = (r) => !busca || String(r.contrato ?? "").toUpperCase().includes(busca.trim().toUpperCase());
  const passa = (r, exceto) => passaBusca(r) && FILTROS.every(([k, , val]) => k === exceto || !filtro[k].size || val(r).some((v) => filtro[k].has(v)));
  // de onde veio cada escolha: "lista" (as caixas de filtro no topo) vale para TODOS os visuais;
  // "visual" (clique num fornecedor, qualidade, corretor ou barra) filtra os outros e só destaca no próprio
  let origem = {};
  const exceto = (k) => (origem[k] === "visual" ? k : null);
  const selecionar = (k, v, varios) => {
    const s = filtro[k];
    origem[k] = "visual";
    if (varios) { if (!s.delete(v)) s.add(v); }
    else if (s.size === 1 && s.has(v)) s.clear();
    else { s.clear(); s.add(v); }
    desenhar();
  };
  const marca = (k, v) => (!filtro[k].size ? "" : filtro[k].has(v) ? " on" : " apagado");
  const kpi = (titulo, valor, sub = "") => `<div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">${esc(titulo)}</span>
    <span class="pos-kpi-v">${valor}</span>${sub ? `<span class="pos-kpi-s">${sub}</span>` : ""}</div>`;
  const pctFmt = (v) => (v == null ? "—" : `${fmtN(v, 2)}%`);
  const nomeCorr = (r) => (r._corr ? r._corr.map((c) => c.nome).join(" / ") : corretoresEm ? "—" : "…");
  // vencimento do contrato: já passou em vermelho, ainda vai vencer (a receber) em verde
  const hojeDia = hojeIso();
  const vencimento = (r) => {
    if (!corretoresEm && !r._dom) return "…"; // o da venda interna já vem do Position
    if (!r._venc) return "—";
    const passou = r._venc < hojeDia;
    return `<span style="color:var(${passou ? "--critico" : "--ok"});font-weight:600" title="${esc(tr(passou ? "Past due date" : "Due ahead"))}">${esc(fmtData(r._venc))}</span>`;
  };

  // abas no cabeçalho verde da página: visão geral das compras e fixações
  const ABAS_CP = [["geral", "Purchases Overview", "chart"], ["fix", "Fixations", "clock"], ["dom", "Domestic Sales", "users"]];
  let aba = (() => { try { const s = sessionStorage.getItem(CHAVE_ABA_CP); return s === "fix" || s === "dom" ? s : "geral"; } catch { return "geral"; } })();
  // Domestic Sales usa a mesma tela do Purchases Overview com os seus próprios dados e filtros:
  // ao trocar de grupo (compras ⇄ vendas internas) guarda os filtros de um e volta os do outro
  const grupoDe = (k) => (k === "dom" ? "dom" : "cp");
  const estados = {};
  const estadoAtual = () => ({
    dados, filtro: Object.fromEntries(Object.entries(filtro).map(([k, s]) => [k, new Set(s)])), origem: { ...origem }, de, ate, busca, espDif, espForn, visaoMatriz,
    mesSel: new Set(mesSel), abertosForn: new Set(abertosForn),
  });
  const estadoInicial = (g) => ({
    dados: g === "dom" ? dadosDom : dadosCp, filtro: Object.fromEntries(FILTROS.map(([k]) => [k, new Set()])),
    de: `${hoje.slice(0, 4)}-01`, ate: hoje, busca: "", espDif: "ARABICA", espForn: "ARABICA", visaoMatriz: "mes", mesSel: new Set(), abertosForn: new Set(),
  });
  const aplicarEstado = (s) => {
    ({ dados, de, ate, busca, espDif, espForn, visaoMatriz } = s);
    for (const [k] of FILTROS) filtro[k] = s.filtro[k];
    origem = { ...(s.origem ?? {}) };
    mesSel.clear(); s.mesSel.forEach((x) => mesSel.add(x));
    abertosForn.clear(); s.abertosForn.forEach((x) => abertosForn.add(x));
  };
  if (grupoDe(aba) === "dom") aplicarEstado(estadoInicial("dom"));
  const montarAbas = () => {
    const cab = alvo.closest(".visor")?.querySelector("header.cab");
    if (!cab) return false;
    cab.querySelector("#cpAbas")?.remove();
    const nav = document.createElement("nav");
    nav.className = "cab-abas"; nav.id = "cpAbas"; nav.setAttribute("role", "tablist");
    nav.innerHTML = ABAS_CP.map(([k, t, ic]) => `<button type="button" role="tab" data-aba="${k}" class="${k === aba ? "on" : ""}" aria-selected="${k === aba}">${icon(ic)}<span>${esc(tr(t))}</span></button>`).join("");
    nav.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => trocarAba(b.dataset.aba)));
    cab.appendChild(nav);
    return true;
  };
  const trocarAba = (k) => {
    if (k === aba) return;
    if (grupoDe(k) !== grupoDe(aba)) {
      estados[grupoDe(aba)] = estadoAtual();
      aplicarEstado(estados[grupoDe(k)] ?? estadoInicial(grupoDe(k)));
    }
    aba = k;
    try { sessionStorage.setItem(CHAVE_ABA_CP, k); } catch { /* fica só nesta tela */ }
    estadoLista.aberta = null;
    const nav = alvo.closest(".visor")?.querySelector("#cpAbas");
    nav?.querySelectorAll("button").forEach((b) => { const on = b.dataset.aba === k; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); });
    desenhar();
  };
  // sem o cabeçalho (ex.: tela cheia), as abas ficam no topo do painel
  const abasNoCabecalho = montarAbas();
  const abasNoPainel = () => (abasNoCabecalho ? "" : `<div class="pos-filtros">${segmentos("cpAbasSeg", ABAS_CP.map(([k, t]) => [k, t]), aba)}</div>`);
  const ligarAbasNoPainel = () => ligarSegmentos(alvo, "cpAbasSeg", trocarAba);

  const desenhar = () => (aba === "fix" ? desenharFix() : desenharGeral());

  // ------------------------------------------------------------- aba Fixations
  // Todos os contratos de compra em aberto (qualquer data de emissão) com os filtros da página.
  // Bolsa: lotes a fixar, pelo prazo (First Notice Day do mês da bolsa, regra de position-calc).
  // Dólar: bolsa já fixada, café a receber e o contrato sem dólar no Digisul (câmbio a fixar).
  const fxCel = (fx) => {
    if (!fx) return `<td>—</td>`;
    const [cls, ic, rot] = NIVEL_FX[fx.nivel];
    return `<td class="nowrap">${esc(fmtData(fx.data))} <span class="fx ${cls ? `fx-${cls}` : ""}">${ic ? icon(ic) : ""}${esc(rot(fx.dias))}</span></td>`;
  };
  const nomeBolsa = (b) => ({ NY: "NY", LONDRES: "London" })[norm(b)] ?? (b || "—");
  const mesBolsa = (iso) => (iso ? `${fmtMes(iso)} (${codigoBolsa(iso.slice(0, 7))})` : "—");
  const desenharFix = async () => {
    limparGraficos();
    const base = (exceto) => dados.filter((r) => r._ab && passa(r, exceto));
    const linhasAb = base();
    const opcoesAb = (k, val, ordem) => [...new Set([...base(k).flatMap(val).filter(Boolean), ...filtro[k]])].sort(ordem);
    const soma = (xs, f) => xs.reduce((s, x) => s + (f(x) || 0), 0);

    // bolsa a fixar, do prazo mais próximo para o mais longe
    const aFixar = linhasAb.filter((r) => r._ab.lotes_a_fixar > 0).map((r) => ({ r, p: r._ab, fx: prazoFixacao(r._ab, "purchases") }))
      .sort((a, b) => (a.fx?.data ?? "9999").localeCompare(b.fx?.data ?? "9999") || a.r.contrato.localeCompare(b.r.contrato));
    const nivel = (n) => aFixar.filter((x) => x.fx?.nivel === n);
    const lotesDe = (b) => soma(aFixar.filter((x) => norm(x.p.bolsa) === b), (x) => x.p.lotes_a_fixar);
    const vencidos = nivel("vencido"), urgentes = nivel("urgente"), breves = nivel("breve");

    // por mês da bolsa (o prazo é o mesmo para o mês inteiro)
    const porMesBolsa = new Map();
    for (const x of aFixar) {
      const k = `${norm(x.p.bolsa)}|${x.p.mes_bolsa ?? ""}`;
      const o = porMesBolsa.get(k) ?? porMesBolsa.set(k, { k, bolsa: x.p.bolsa, mes: x.p.mes_bolsa, fx: x.fx, ctr: 0, lotes: 0, sacas: 0, aRec: 0, itens: [] }).get(k);
      o.ctr++; o.lotes += x.p.lotes_a_fixar; o.sacas += x.p.a_fixar ?? 0; o.aRec += x.r._aEnt; o.itens.push(x);
    }
    // ⊞ do mês abre os contratos dele: contrato (fornecedor), vencimento, lotes e sacas
    const linhaMes = (o) => {
      const aberto = abertosMesFix.has(o.k);
      const filhos = !aberto ? "" : [...o.itens].sort((a, b) => b.p.lotes_a_fixar - a.p.lotes_a_fixar).map(({ r, p }) => `<tr class="pos-com-n1">
        <td style="padding-left:34px">${esc(r.contrato)}</td><td class="muted">${esc(r.fornecedor ?? "—")}</td><td><span class="muted">Due date</span> ${vencimento(r)}</td>
        <td class="num"></td><td class="num">${fmtLotes(p.lotes_a_fixar)}</td>${celNum(p.a_fixar)}${celNum(r._aEnt)}</tr>`).join("");
      return `<tr class="pos-com-n0"><td><button type="button" class="pos-com-tog" data-mesfix="${esc(o.k)}" aria-expanded="${aberto}" title="${aberto ? "Collapse" : "Expand"}">${aberto ? "⊟" : "⊞"}</button>${esc(nomeBolsa(o.bolsa))}</td>
        <td>${esc(mesBolsa(o.mes))}</td>${fxCel(o.fx)}<td class="num">${fmtN(o.ctr)}</td><td class="num">${fmtLotes(o.lotes)}</td>${celNum(o.sacas)}${celNum(o.aRec)}</tr>${filhos}`;
    };
    const meses = [...porMesBolsa.values()].sort((a, b) => (a.fx?.data ?? "9999").localeCompare(b.fx?.data ?? "9999"));

    // dólar a fixar: só quando os dados do Digisul chegaram
    const dolarAFixar = !corretoresEm ? [] : linhasAb
      .filter((r) => !(r._ab.lotes_a_fixar > 0) && r._aEnt > 0 && ["NY", "LONDRES"].includes(norm(r.bolsa)) && !(r._dolar > 0))
      .sort((a, b) => (a._venc ?? "9999").localeCompare(b._venc ?? "9999") || b._aEnt - a._aEnt);

    const kpiNivel = (cls, titulo, xs, sub) => `<div class="pos-kpi pos-kpi-est${xs.length && cls ? ` pos-kpi-${cls}` : ""}"><span class="pos-kpi-t">${esc(titulo)}</span>
      <span class="pos-kpi-v">${fmtN(xs.length)}</span><span class="pos-kpi-s">${xs.length ? `${fmtLotes(soma(xs, (x) => x.p.lotes_a_fixar))} lots · ${esc(sub)}` : "none"}</span></div>`;
    const algumFiltro = FILTROS.some(([k]) => filtro[k].size);
    const vazio = (n, txt) => `<tr><td colspan="${n}" class="vazio-td">${esc(txt)}</td></tr>`;

    alvo.innerHTML = `
    ${abasNoPainel()}
    <div class="pos-com-cab"><h2>${esc(tr("Fixations"))}</h2>
      <span class="muted">${esc(tr("Open purchase contracts, any issue date"))}</span></div>
    <div class="pos-filtros">
      ${FILTROS.map(([k, rot, val, ordem]) => listaMulti({ k, rot, ops: opcoesAb(k, val, ordem), sel: filtro[k], aberta: estadoLista.aberta === k })).join("")}
      <label class="pos-mes"><span>Contract</span><span class="busca sm">${icon("search")}<input type="search" id="cpContrato" placeholder="${esc(tr("Search contract…"))}" value="${esc(busca)}" aria-label="${esc(tr("Search contract…"))}"></span></label>
      ${algumFiltro || busca ? `<button type="button" class="btn" id="cpLimpar">${icon("x")}<span>Clear filters</span></button>` : ""}
    </div>
    <p class="muted pos-nota">${icon("info")} <span>Fix by = First Notice Day (FND) of the exchange month: 7 business days before the month in NY, 4 in London (holidays not counted).</span></p>
    ${corretoresErro ? `<p class="muted pos-nota">${icon("alert")} <span>Digisul data could not be loaded:</span> <span>${esc(corretoresErro)}</span></p>` : ""}
    <div class="pos-kpis">
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Lots to fix</span><span class="pos-kpi-v">${fmtLotes(lotesDe("NY") + lotesDe("LONDRES"))}</span>
        <span class="pos-kpi-s">NY ${fmtLotes(lotesDe("NY"))} · London ${fmtLotes(lotesDe("LONDRES"))} · ${fmtN(soma(aFixar, (x) => x.p.a_fixar))} bags · ${fmtN(aFixar.length)} contracts</span></div>
      ${kpiNivel("critico", "Past the FND", vencidos, "fix now")}
      ${kpiNivel("alerta", `FND within ${ALERTA_DIAS} days`, urgentes, "contracts")}
      ${kpiNivel("", `FND in ${ALERTA_DIAS + 1}–${AVISO_DIAS} days`, breves, "contracts")}
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">To receive and to fix</span><span class="pos-kpi-v">${fmtN(soma(aFixar, (x) => x.r._aEnt))}</span>
        <span class="pos-kpi-s">bags still to receive in contracts with lots to fix</span></div>
      <div class="pos-kpi pos-kpi-est"><span class="pos-kpi-t">Dollar to fix</span><span class="pos-kpi-v">${corretoresEm ? fmtN(dolarAFixar.length) : corretoresErro ? "—" : "…"}</span>
        <span class="pos-kpi-s">${corretoresEm ? `${fmtN(soma(dolarAFixar, (r) => r._aEnt))} bags to receive · exchange fixed, no USD/BRL` : ""}</span></div>
    </div>

    <section class="pos-card">
      <div class="pos-card-h"><h2>Lots to fix by exchange month</h2><p class="muted">Ordered by the fixation deadline (FND). ⊞ opens the contracts of the month with their due date.</p></div>
      <div class="tabela-wrap pos-tabela"><table class="tabela tabela-num pos-com-arvore">
        <thead><tr><th>Exchange</th><th>Month</th><th>Fix by (FND)</th><th class="num">Contracts</th><th class="num">Lots to fix</th><th class="num">Bags to fix</th><th class="num">To receive</th></tr></thead>
        <tbody>${meses.length ? meses.map(linhaMes).join("") : vazio(7, "No lots to fix for these filters.")}</tbody>
        ${meses.length ? `<tfoot><tr class="total"><th scope="row" colspan="3">Total</th><td class="num forte">${fmtN(aFixar.length)}</td>
          <td class="num forte">${fmtLotes(soma(meses, (o) => o.lotes))}</td>${celNum(soma(meses, (o) => o.sacas), { forte: true })}${celNum(soma(meses, (o) => o.aRec), { forte: true })}</tr></tfoot>` : ""}
      </table></div>
    </section>

    <section class="pos-card">
      <div class="pos-card-h"><h2>Contracts to fix</h2><p class="muted">Every open purchase with lots still to fix on the exchange, nearest deadline first.</p></div>
      <div class="tabela-wrap pos-tabela pos-com-alto"><table class="tabela tabela-num">
        <thead><tr><th>Contract</th><th>Supplier</th><th>Quality</th><th>Exchange</th><th>Month</th><th>Fix by (FND)</th><th class="num">Lots</th><th class="num">Fixed</th>
          <th class="num">To fix</th><th class="num">Bags to fix</th><th class="num">To receive</th><th>Due date</th><th>Fixed by</th><th class="num">Diff</th><th>Broker</th></tr></thead>
        <tbody>${aFixar.length ? aFixar.map(({ r, p, fx }) => `<tr class="${fx?.nivel === "vencido" ? "linha-alerta" : ""}"><td>${esc(r.contrato)}<div class="muted">${esc(fmtData(r.emissao))}</div></td>
          <td>${esc(r.fornecedor ?? "—")}</td><td>${esc(r.padrao ?? "—")}</td><td>${esc(nomeBolsa(p.bolsa))}</td><td>${esc(mesBolsa(p.mes_bolsa))}</td>${fxCel(fx)}
          <td class="num">${fmtLotes(p.lotes)}</td><td class="num">${fmtLotes(p.lotes_fixados)}</td><td class="num forte">${fmtLotes(p.lotes_a_fixar)}</td>
          ${celNum(p.a_fixar)}${celNum(r._aEnt)}<td>${vencimento(r)}</td><td>${esc(QUEM_FIXA.purchases[norm(p.fixador)] ?? p.fixador ?? "—")}</td>
          <td class="num">${fmtDif(r._dif)}</td><td>${esc(nomeCorr(r))}</td></tr>`).join("") : vazio(15, "No lots to fix for these filters.")}</tbody>
      </table></div>
    </section>

    <section class="pos-card">
      <div class="pos-card-h"><h2>Dollar to fix</h2><p class="muted">Contracts with the exchange price already fixed, coffee still to receive and no USD/BRL rate in Digisul. Earliest due date first.</p></div>
      ${!corretoresEm ? `<p class="vazio-td">${corretoresErro ? "Digisul data unavailable." : "Loading from Digisul…"}</p>`
        : `<div class="tabela-wrap pos-tabela pos-com-alto"><table class="tabela tabela-num">
        <thead><tr><th>Contract</th><th>Supplier</th><th>Quality</th><th>Exchange</th><th>Month</th><th class="num">Fixed price</th><th class="num">To receive</th><th>Due date</th><th>Broker</th></tr></thead>
        <tbody>${dolarAFixar.length ? dolarAFixar.map((r) => `<tr><td>${esc(r.contrato)}<div class="muted">${esc(fmtData(r.emissao))}</div></td><td>${esc(r.fornecedor ?? "—")}</td>
          <td>${esc(r.padrao ?? "—")}</td><td>${esc(nomeBolsa(r.bolsa))}</td><td>${esc(mesBolsa(r._ab.mes_bolsa))}</td>
          <td class="num">${r._vfix ? fmtN(r._vfix, 2) : "—"}</td>${celNum(r._aEnt)}<td>${vencimento(r)}</td><td>${esc(nomeCorr(r))}</td></tr>`).join("") : vazio(9, "No dollar to fix for these filters.")}</tbody>
        ${dolarAFixar.length ? `<tfoot><tr class="total"><th scope="row" colspan="6">Total · ${esc(contratos(dolarAFixar.length))}</th>${celNum(soma(dolarAFixar, (r) => r._aEnt), { forte: true })}<td></td><td></td></tr></tfoot>` : ""}
      </table></div>`}
    </section>`;

    ligarAbasNoPainel();
    $$("[data-mesfix]", alvo).forEach((b) => b.addEventListener("click", () => { if (!abertosMesFix.delete(b.dataset.mesfix)) abertosMesFix.add(b.dataset.mesfix); desenhar(); }));
    ligarListasMulti(alvo, estadoLista, (k, valores) => { filtro[k] = new Set(valores); origem[k] = "lista"; return desenhar(); });
    $("#cpLimpar", alvo)?.addEventListener("click", () => { FILTROS.forEach(([k]) => filtro[k].clear()); mesSel.clear(); busca = ""; estadoLista.aberta = null; desenhar(); });
    $("#cpLimparMes", alvo)?.addEventListener("click", () => { mesSel.clear(); desenhar(); });
    const campo =$("#cpContrato", alvo);
    campo.addEventListener("input", () => {
      busca = campo.value;
      desenhar().then(() => { const n = $("#cpContrato", alvo); n?.focus(); n?.setSelectionRange(busca.length, busca.length); });
    });
  };

  // ------------------------------------------------------------- aba Purchases Overview
  const desenharGeral = async () => {
    limparGraficos();
    const dom = grupoDe(aba) === "dom";
    if (dom && !dadosDom.length) {
      alvo.innerHTML = `${abasNoPainel()}<p class="muted pos-nota pos-nota-bloco">${icon("info")} <span>The domestic sales history is not available yet: update the Position from Digisul (Update now) to build this tab.</span></p>`;
      ligarAbasNoPainel();
      return;
    }
    const L = dom ? ROT_DOM : ROT_CP;
    // corretores: na aba Domestic Sales também falham se a API não trouxe os das vendas
    const corrErro = dom ? corretoresErro || corrDomErro : corretoresErro;
    const corrOk = !!corretoresEm && !corrErro;
    // linhasPer: o período inteiro (o gráfico por mês mostra todos os meses); linhas: só os meses clicados nele
    const linhasPer = dados.filter((r) => noPeriodo(r) && passa(r));
    const linhas = linhasPer.filter(noMes);
    const m = medidasCompra(linhas);
    // sacas a receber: contratos em aberto com os filtros da página, de qualquer data de emissão
    // (o período De/Até não vale aqui; um mês clicado no gráfico vale); embaixo, de que vencimento a que vencimento eles vão
    const abertosRec = dados.filter((r) => r._aEnt > 0 && passa(r) && noMes(r));
    const mAb = medidasCompra(abertosRec);
    const vencsRec = abertosRec.map((r) => r._venc).filter(Boolean).sort();
    const periodoRec = !corretoresEm && !dom ? "Due dates: …"
      : vencsRec.length ? `Due ${fmtMes(vencsRec[0])} → ${fmtMes(vencsRec.at(-1))} · any issue date` : "any issue date";
    // cada visual ignora só o filtro que foi clicado nele (o das listas do topo vale sempre)
    const semFiltro = (k) => dados.filter((r) => noPeriodo(r) && noMes(r) && passa(r, exceto(k)));
    const opcoesLista = (k) => dados.filter((r) => noPeriodo(r) && noMes(r) && passa(r, k));
    const opcoes = (k, val, ordem) => [...new Set([...opcoesLista(k).flatMap(val).filter(Boolean), ...filtro[k]])].sort(ordem);

    // corretagem: uma linha por corretor do contrato (como no Espelho de Corretagem), só com os
    // contratos já entregues por inteiro (os a entregar ainda podem estar sem preço, a fixar)
    const porCorretor = new Map();
    let corrFora = 0; // sacas dos contratos a entregar, que ficam fora do Top brokers
    for (const r of semFiltro("corretor")) {
      if (r._aEnt > 0) { corrFora += r.sacas ?? 0; continue; }
      for (const c of r._corr ?? [{ nome: SEM_CORRETOR, pct: null }]) {
        const o = porCorretor.get(c.nome) ?? porCorretor.set(c.nome, { ctr: new Set(), sacas: 0, corretagem: 0, pctPeso: 0, base: 0 }).get(c.nome);
        o.ctr.add(r.contrato); o.sacas += r.sacas ?? 0;
        if (c.pct != null && temPrecoCompra(r)) { o.corretagem += (r.valor * c.pct) / 100; o.pctPeso += r.valor * c.pct; o.base += r.valor; }
      }
    }
    let corrValor = 0, corrBase = 0, corrPctPeso = 0, corrSacas = 0;
    for (const r of linhas) {
      if (!r._corr || r._aEnt > 0 || !temPrecoCompra(r)) continue;
      corrSacas += r.sacas ?? 0;
      for (const c of r._corr) { corrValor += (r.valor * c.pct) / 100; corrBase += r.valor; corrPctPeso += r.valor * c.pct; }
    }
    const rankCorretores = [...porCorretor].filter(([n]) => n !== SEM_CORRETOR).sort((a, b) => b[1].sacas - a[1].sacas);
    const semCorr = porCorretor.get(SEM_CORRETOR);
    const maxCorr = rankCorretores[0]?.[1].sacas ?? 0;

    // fornecedores
    const porForn = new Map();
    for (const r of semFiltro("fornecedor")) {
      const k = r.fornecedor ?? "—";
      (porForn.get(k) ?? porForn.set(k, []).get(k)).push(r);
    }
    const rankForn = [...porForn].map(([nome, rows]) => ({ nome, m: medidasCompra(rows) })).sort((a, b) => b.m.sacas - a.m.sacas);

    // Top suppliers: uma espécie por vez (as unidades do diferencial são diferentes),
    // fornecedor > qualidade > peneira, com o diferencial principal e os por componente
    const campoForn = espForn === "ARABICA" ? "_difA" : "_difC";
    const daEsp = semFiltro("fornecedor").filter((r) => r._esp === espForn);
    const compsVisiveis = COMPS_DIF.filter(([k]) => daEsp.some((r) => r._difs[k] != null));
    const compsContratos = COMPS_DIF.filter(([k]) => linhas.some((r) => r._difs[k] != null));
    const medDrill = (rows) => {
      const o = { sacas: 0, ctr: new Set(), aRec: 0, d: [0, 0], c: {} };
      for (const r of rows) {
        const s = r.sacas ?? 0;
        o.sacas += s; o.ctr.add(r.contrato); o.aRec += r._aEnt;
        if (r[campoForn] != null && s) { o.d[0] += r[campoForn] * s; o.d[1] += s; }
        for (const [k] of compsVisiveis) {
          const v = r._difs[k];
          if (v != null && s) { const a = (o.c[k] ??= [0, 0]); a[0] += v * s; a[1] += s; }
        }
      }
      return { sacas: o.sacas, ctr: o.ctr, aRec: o.aRec, dif: o.d[1] ? o.d[0] / o.d[1] : null,
        difs: Object.fromEntries(compsVisiveis.map(([k]) => [k, o.c[k]?.[1] ? o.c[k][0] / o.c[k][1] : null])) };
    };
    const totEsp = medDrill(daEsp);
    const sacasFornEsp = daEsp.reduce((mp, r) => mp.set(r.fornecedor ?? "—", (mp.get(r.fornecedor ?? "—") ?? 0) + (r.sacas ?? 0)), new Map());
    const maxFornEsp = Math.max(0, ...sacasFornEsp.values());
    const NIVEIS_FORN = [[(r) => r.fornecedor ?? "—", null], [(r) => r.padrao ?? "—", ordemPadrao], [(r) => r._pen ?? "—", null]]; // null = por sacas
    const arvoreForn = (rows, nivel, caminho) => {
      const [chave, ordem] = NIVEIS_FORN[nivel];
      const grupos = new Map();
      for (const r of rows) { const k = chave(r); (grupos.get(k) ?? grupos.set(k, []).get(k)).push(r); }
      const itens = [...grupos].map(([k, g]) => ({ k, g, x: medDrill(g) }))
        .sort(ordem ? (a, b) => ordem(a.k, b.k) : (a, b) => b.x.sacas - a.x.sacas);
      return itens.flatMap(({ k, g, x }) => {
        const id = `${caminho}\u0001${k}`, folha = nivel === NIVEIS_FORN.length - 1, aberto = !folha && abertosForn.has(id);
        const tog = folha ? `<span class="pos-com-folha"></span>`
          : `<button type="button" class="pos-com-tog" data-no="${esc(id)}" aria-expanded="${aberto}" title="${aberto ? "Collapse" : "Expand"}">${aberto ? "⊟" : "⊞"}</button>`;
        const attrs = nivel === 0 ? ` class="pos-com-n0 pos-clic${marca("fornecedor", k)}" data-forn="${esc(k)}"`
          : nivel === 1 ? ` class="pos-com-n1 pos-clic${marca("padrao", k)}" data-qual="${esc(k)}"` : ` class="pos-com-n2"`;
        const rot = nivel === 2 ? fmtPeneira(k === "—" ? null : k) : k;
        return [`<tr${attrs}><td style="padding-left:${10 + nivel * 18}px">${tog}${esc(rot)}</td>
          <td class="num">${nivel === 0 ? barra(x.sacas, maxFornEsp) : fmtN(x.sacas)}</td><td class="num">${pct(x.sacas, totEsp.sacas)}</td><td class="num">${fmtN(x.ctr.size)}</td>
          <td class="num">${fmtDif(x.dif)}</td>${compsVisiveis.map(([c]) => `<td class="num">${corretoresEm ? fmtDif(x.difs[c]) : "…"}</td>`).join("")}${celNum(x.aRec)}</tr>`,
          ...(aberto ? arvoreForn(g, nivel + 1, id) : [])];
      });
    };
    const linhasForn = arvoreForn(daEsp, 0, "");

    // maiores contratos e o último emitido no período
    const topContratos = [...linhas].sort((a, b) => (b.sacas ?? 0) - (a.sacas ?? 0)).slice(0, 15);
    const maior = topContratos[0];
    const ultimo = linhas.reduce((u, r) => (!u || (r.emissao ?? "") > (u.emissao ?? "") || (r.emissao === u.emissao && r.contrato > u.contrato) ? r : u), null);

    // por mês (emissão): o período inteiro, com os meses clicados em destaque
    const meses = mesesEntre(de, ate);
    const porMes = new Map(meses.map((mes) => [mes, medidasCompra(linhasPer.filter((r) => r._mes === mes))]));
    let acc = 0;
    const acumulado = meses.map((mes) => (acc += porMes.get(mes).sacas));

    // fornecedor × mês (mensal ou acumulado), só os meses escolhidos
    const mesesComDados = meses.filter((mes) => noMes({ _mes: mes }) && porMes.get(mes).sacas);
    const doFornMes = new Map();
    for (const r of linhas) {
      const k = `${r.fornecedor ?? "—"}\u0001${r._mes}`;
      doFornMes.set(k, (doFornMes.get(k) ?? 0) + (r.sacas ?? 0));
    }
    const matriz = rankForn.filter((f) => f.m.sacas && linhas.some((r) => (r.fornecedor ?? "—") === f.nome)).map((f) => {
      let s = 0;
      const cel = mesesComDados.map((mes) => { const v = doFornMes.get(`${f.nome}\u0001${mes}`) ?? 0; return visaoMatriz === "acc" ? (s += v) : v; });
      return { nome: f.nome, cel, total: cel.length ? (visaoMatriz === "acc" ? cel.at(-1) : cel.reduce((a, b) => a + b, 0)) : 0 };
    }).sort((a, b) => b.total - a.total);
    let sT = 0;
    const totMes = mesesComDados.map((mes) => (visaoMatriz === "acc" ? (sT += porMes.get(mes).sacas) : porMes.get(mes).sacas));

    // diferencial por qualidade da espécie escolhida
    const campoDif = espDif === "ARABICA" ? "_difA" : "_difC";
    const unDif = espDif === "ARABICA" ? "¢/lb" : "London";
    const porPadrao = new Map();
    for (const r of semFiltro("padrao")) {
      if (r[campoDif] == null || !r.padrao || !r.sacas) continue;
      const o = porPadrao.get(r.padrao) ?? porPadrao.set(r.padrao, { padrao: r.padrao, peso: 0, sacas: 0 }).get(r.padrao);
      o.peso += r[campoDif] * r.sacas; o.sacas += r.sacas;
    }
    const difQual = [...porPadrao.values()].map((o) => ({ ...o, dif: o.peso / o.sacas })).sort((a, b) => ordemPadrao(a.padrao, b.padrao));

    const algumFiltro = FILTROS.some(([k]) => filtro[k].size) || mesSel.size > 0;
    const nomesMeses = [...mesSel].sort().map(rotMes).join(", ");
    const corrNota = corrErro
      ? `<p class="muted pos-nota">${icon("alert")} <span>Brokers could not be loaded from Digisul:</span> <span>${esc(corrErro)}</span> <button type="button" class="link" id="cpCorrRetry">Try again</button></p>`
      : !corretoresEm ? `<p class="muted pos-nota">${icon("clock")} <span>Loading brokers from Digisul…</span></p>` : "";
    const titulo = filtro.fornecedor.size === 1 ? [...filtro.fornecedor][0] : filtro.corretor.size === 1 ? [...filtro.corretor][0] : tr(L.titulo);

    alvo.innerHTML = `
    ${abasNoPainel()}
    <div class="pos-com-cab">
      <h2>${esc(titulo)}</h2>
      ${ultimo ? `<span class="muted"><span>Last contract:</span> <strong>${esc(ultimo.contrato)}</strong> (${esc(fmtData(ultimo.emissao))})</span>` : ""}
    </div>
    <div class="pos-filtros">
      <label class="pos-mes"><span>From</span><input type="month" id="cpDe" value="${de}"></label>
      <label class="pos-mes"><span>To</span><input type="month" id="cpAte" value="${ate}"></label>
      ${FILTROS.map(([k, rot, val, ordem]) => listaMulti({ k, rot: k === "fornecedor" ? L.forn : rot, ops: opcoes(k, val, ordem), sel: filtro[k], aberta: estadoLista.aberta === k })).join("")}
      <label class="pos-mes"><span>Contract</span><span class="busca sm">${icon("search")}<input type="search" id="cpContrato" placeholder="${esc(tr("Search contract…"))}" value="${esc(busca)}" aria-label="${esc(tr("Search contract…"))}"></span></label>
      ${mesSel.size ? `<button type="button" class="btn pos-mes-sel" id="cpLimparMes" title="${esc(tr("Show the whole period"))}">${icon("x")}<span>${esc(tr("Month"))}: ${esc(nomesMeses)}</span></button>` : ""}
      ${algumFiltro || busca ? `<button type="button" class="btn" id="cpLimpar">${icon("x")}<span>Clear filters</span></button>` : ""}
    </div>
    <p class="muted pos-nota">${icon("info")} <span>${esc(tr(L.nota))}</span></p>
    ${corrNota}
    <div class="pos-kpis">
      ${kpi("Total contracts", fmtN(m.contratos))}
      ${kpi("Total bags", fmtN(m.sacas), `Arabica ${fmtN(m.sacasA)} · Conilon ${fmtN(m.sacasC)}`)}
      ${kpi("Avg diff Arabica", fmtDif(m.difA), "¢/lb · NY · weighted by bags")}
      ${kpi("Avg diff Conilon", fmtDif(m.difC), "London · weighted by bags")}
      ${kpi(L.kpiRec, fmtN(mAb.aEnt), `Arabica ${fmtN(mAb.aEntA)} · Conilon ${fmtN(mAb.aEntC)} · ${fmtN(mAb.contratos)} open contracts<br><strong>${esc(periodoRec)}</strong>`)}
      ${kpi("Avg price Arabica · R$/bag", m.precoA == null ? "—" : fmtN(m.precoA, 2), `Conilon R$ ${m.precoC == null ? "—" : fmtN(m.precoC, 2)}/bag`)}
      ${kpi("Avg brokerage", corrOk ? pctFmt(corrBase ? corrPctPeso / corrBase : null) : corrErro ? "—" : "…",
        corrOk ? `${fmtDin(corrValor, "R$")} est. · R$ ${corrSacas ? fmtN(corrValor / corrSacas, 2) : "—"}/bag` : "")}
      ${kpi("Top contract", maior ? esc(maior.contrato) : "—", maior ? `${fmtN(maior.sacas)} bags · ${esc(maior.fornecedor ?? "—")}` : "")}
    </div>

    <section class="pos-card">
      <div class="pos-card-h"><h2>${esc(L.porMes)}</h2><p class="muted">${esc(L.porMesSub)}</p></div>
      ${linhasPer.length ? `<div class="pos-grafico"><canvas id="gCpMes" role="img" aria-label="${esc(tr(L.porMes))}"></canvas></div>` : `<p class="vazio-td">${esc(L.semDados)}</p>`}
    </section>

    <div class="pos-duas">
      <section class="pos-card">
        <div class="pos-card-h pos-card-h-linha"><div><h2>Avg diff per quality</h2><p class="muted">${esc(unDif)} · weighted by bags.</p></div>
          ${segmentos("cpEspDif", [["ARABICA", "Arabica"], ["CONILON", "Conilon"]], espDif)}</div>
        ${difQual.length ? `<div class="pos-grafico"><canvas id="gCpQual" role="img" aria-label="Average diff per quality"></canvas></div>` : `<p class="vazio-td">No data for these filters.</p>`}
      </section>
      <section class="pos-card">
        <div class="pos-card-h"><h2>Top brokers</h2><p class="muted"><span>Only contracts already fully delivered. A contract with two brokers counts for both. Brokerage = final value × rate registered in Digisul (estimate).</span>
          ${corrFora ? ` <span>Not counted (still to be delivered):</span> <span>${fmtN(corrFora)}</span> <span>bags</span>` : ""}</p></div>
        ${corrOk ? `<div class="tabela-wrap pos-tabela pos-com-alto"><table class="tabela tabela-num">
          <thead><tr><th>Broker</th><th class="num">Bags</th><th class="num">Contracts</th><th class="num">Avg rate</th><th class="num">Brokerage R$</th></tr></thead>
          <tbody>${rankCorretores.length ? rankCorretores.map(([nome, o]) => `<tr class="pos-clic${marca("corretor", nome)}" data-corr="${esc(nome)}"><td>${esc(nome)}</td>
            <td class="num">${barra(o.sacas, maxCorr)}</td><td class="num">${fmtN(o.ctr.size)}</td><td class="num">${pctFmt(o.base ? o.pctPeso / o.base : null)}</td>
            <td class="num">${fmtDin(o.corretagem, "R$")}</td></tr>`).join("")
            : `<tr><td colspan="5" class="vazio-td">No brokers for these filters.</td></tr>`}</tbody>
          ${semCorr ? `<tfoot><tr class="pos-clic${marca("corretor", SEM_CORRETOR)}" data-corr="${esc(SEM_CORRETOR)}"><td>Direct (no broker)</td><td class="num">${fmtN(semCorr.sacas)}</td><td class="num">${fmtN(semCorr.ctr.size)}</td><td class="num">—</td><td class="num">—</td></tr></tfoot>` : ""}
        </table></div>` : `<p class="vazio-td">${corrErro ? "Brokers unavailable." : "Loading brokers…"}</p>`}
      </section>
    </div>

    <section class="pos-card">
      <div class="pos-card-h pos-card-h-linha"><div><h2>${esc(L.top)}</h2>
        <p class="muted">⊞ opens the qualities and, inside each one, the screens. Diffs weighted by bags (${espForn === "ARABICA" ? "¢/lb, NY" : "London"}).</p></div>
        ${segmentos("cpEspForn", [["ARABICA", "Arabica"], ["CONILON", "Conilon"]], espForn)}</div>
      ${difsAviso && !dom ? `<p class="muted pos-nota">${icon("info")} <span>${esc(difsAviso)}</span></p>` : ""}
      <div class="tabela-wrap pos-tabela pos-com-alto"><table class="tabela tabela-num pos-com-arvore">
        <thead><tr><th>${esc(L.fornQS)}</th><th class="num">Bags</th><th class="num">%</th><th class="num">Contracts</th><th class="num">${esc(L.dif)}</th>
          ${compsVisiveis.map(([, rot]) => `<th class="num">${esc(rot)}</th>`).join("")}<th class="num">${esc(L.aRec)}</th></tr></thead>
        <tbody>${linhasForn.join("") || `<tr><td colspan="${6 + compsVisiveis.length}" class="vazio-td">No data for these filters.</td></tr>`}</tbody>
        ${linhasForn.length ? `<tfoot><tr class="total"><th scope="row">Total</th>${celNum(totEsp.sacas, { forte: true })}<td class="num">100%</td><td class="num forte">${fmtN(totEsp.ctr.size)}</td>
          <td class="num forte">${fmtDif(totEsp.dif)}</td>${compsVisiveis.map(([c]) => `<td class="num forte">${corretoresEm ? fmtDif(totEsp.difs[c]) : "…"}</td>`).join("")}${celNum(totEsp.aRec, { forte: true })}</tr></tfoot>` : ""}
      </table></div>
    </section>

    <section class="pos-card">
      <div class="pos-card-h"><h2>Top contracts</h2><p class="muted">The largest contracts of the period.</p></div>
      <div class="tabela-wrap pos-tabela pos-com-alto"><table class="tabela tabela-num">
        <thead><tr><th>Contract</th><th>${esc(L.forn)}</th><th>Quality</th><th>Screen</th><th class="num">Bags</th><th class="num">${esc(L.dif)}</th>
          ${compsContratos.map(([, rot]) => `<th class="num">${esc(rot)}</th>`).join("")}<th class="num">${esc(L.aRec)}</th><th>Due date</th><th class="num">R$/bag</th><th>Broker</th></tr></thead>
        <tbody>${topContratos.length ? topContratos.map((r) => `<tr><td>${esc(r.contrato)}<div class="muted">${esc(fmtData(r.emissao))}</div></td><td>${esc(r.fornecedor ?? "—")}</td>
          <td>${esc(r.padrao ?? "—")}</td><td>${esc(fmtPeneira(r._pen))}</td>${celNum(r.sacas)}<td class="num">${fmtDif(r._dif)}</td>
          ${compsContratos.map(([c]) => `<td class="num">${corretoresEm ? fmtDif(r._difs[c]) : "…"}</td>`).join("")}${celNum(r._aEnt)}<td>${vencimento(r)}</td>
          <td class="num">${r.preco ? fmtN(r.preco, 2) : "—"}</td><td>${esc(nomeCorr(r))}</td></tr>`).join("")
          : `<tr><td colspan="${10 + compsContratos.length}" class="vazio-td">No data for these filters.</td></tr>`}</tbody>
      </table></div>
    </section>

    <section class="pos-card">
      <div class="pos-card-h pos-card-h-linha"><div><h2>${esc(L.matriz)}</h2>
        <p class="muted">${esc(visaoMatriz === "acc" ? "Running total since the first month of the period." : L.matrizMes)}</p></div>
        ${segmentos("cpMatriz", [["mes", "Monthly"], ["acc", "Accumulated"]], visaoMatriz)}</div>
      ${matriz.length ? `<div class="tabela-wrap pos-tabela pos-com-alto"><table class="tabela tabela-num">
        <thead><tr><th>${esc(L.forn)}</th>${mesesComDados.map((mes) => `<th class="num">${esc(rotMes(mes))}</th>`).join("")}<th class="num">Total</th></tr></thead>
        <tbody>${matriz.map((f) => `<tr class="pos-clic${marca("fornecedor", f.nome)}" data-forn="${esc(f.nome)}"><td>${esc(f.nome)}</td>${f.cel.map((v) => celNum(v)).join("")}${celNum(f.total, { forte: true })}</tr>`).join("")}</tbody>
        <tfoot><tr class="total"><th scope="row">Total</th>${totMes.map((v) => celNum(v, { forte: true })).join("")}${celNum(m.sacas, { forte: true })}</tr></tfoot>
      </table></div>` : `<p class="vazio-td">No data for these filters.</p>`}
    </section>`;

    ligarAbasNoPainel();
    ligarListasMulti(alvo, estadoLista, (k, valores) => { filtro[k] = new Set(valores); origem[k] = "lista"; return desenhar(); });
    $("#cpLimpar", alvo)?.addEventListener("click", () => { FILTROS.forEach(([k]) => filtro[k].clear()); mesSel.clear(); busca = ""; estadoLista.aberta = null; desenhar(); });
    $("#cpLimparMes", alvo)?.addEventListener("click", () => { mesSel.clear(); desenhar(); });
    const campoBusca = $("#cpContrato", alvo);
    campoBusca.addEventListener("input", () => {
      busca = campoBusca.value;
      desenhar().then(() => { const n = $("#cpContrato", alvo); n?.focus(); n?.setSelectionRange(busca.length, busca.length); });
    });
    ligarSegmentos(alvo, "cpEspForn", (k) => { espForn = k; desenhar(); });
    $$(".pos-com-tog", alvo).forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation(); // abrir não filtra
      if (!abertosForn.delete(b.dataset.no)) abertosForn.add(b.dataset.no);
      desenhar();
    }));
    $$("tr[data-qual]", alvo).forEach((l) => l.addEventListener("click", (e) => selecionar("padrao", l.dataset.qual, e.ctrlKey || e.metaKey)));
    $("#cpDe", alvo).addEventListener("change", (e) => { if (!e.target.value) return; de = e.target.value; if (de > ate) ate = de; ajustarMesSel(); desenhar(); });
    $("#cpAte", alvo).addEventListener("change", (e) => { if (!e.target.value) return; ate = e.target.value; if (ate < de) de = ate; ajustarMesSel(); desenhar(); });
    $("#cpCorrRetry", alvo)?.addEventListener("click", async () => { corretoresErro = null; await desenhar(); await carregarCorretores(); desenhar(); });
    ligarSegmentos(alvo, "cpEspDif", (k) => { espDif = k; desenhar(); });
    ligarSegmentos(alvo, "cpMatriz", (k) => { visaoMatriz = k; desenhar(); });
    $$("tr[data-forn]", alvo).forEach((l) => l.addEventListener("click", (e) => selecionar("fornecedor", l.dataset.forn, e.ctrlKey || e.metaKey)));
    $$("tr[data-corr]", alvo).forEach((l) => l.addEventListener("click", (e) => selecionar("corretor", l.dataset.corr, e.ctrlKey || e.metaKey)));

    if (linhasPer.length) {
      await semQuebrar(graficoComprasMes, $("#gCpMes", alvo), {
        rotulos: meses.map(rotMes), arabica: meses.map((mes) => arred(porMes.get(mes).sacasA)),
        conilon: meses.map((mes) => arred(porMes.get(mes).sacasC)), acumulado: acumulado.map(arred),
        meses, aoClicar: selecionarMes, selecao: mesSel,
      });
    }
    if (difQual.length) await semQuebrar(graficoDifQualidade, $("#gCpQual", alvo), difQual, unDif, (p, varios) => selecionar("padrao", p, varios), filtro.padrao);
  };

  // clique fora da lista aberta fecha (uma vez por página)
  const fechar = (e) => {
    if (!alvo.isConnected) { document.removeEventListener("click", fechar); return; }
    if (estadoLista.aberta && !e.target.closest?.("[data-multi]")) {
      estadoLista.aberta = null;
      $$("[data-multi]", alvo).forEach((c) => c.classList.remove("aberta"));
    }
  };
  document.addEventListener("click", fechar);
  await desenhar();
  // os corretores chegam depois (consulta ao Digisul): a página já fica utilizável antes
  await carregarCorretores();
  if (alvo.isConnected) await desenhar();
}
