// =====================================================================
// SHIPMENT — programação de embarque (a antiga planilha "Shipment")
// Exportações ainda não embarcadas, com os dados do Digisul (retrato diário do
// brascof-api, /api/qualidade?view=shipment) e três campos que o time preenche
// à mão, porque o Digisul não liga a guia de serviço ao contrato BRAS:
//   GUIA  "R-667", "BRC-0006/26", "OK", "SEM GUIA", "COMPRA BANCO"...
//   OBS   texto livre
//   LOCAL armazém onde o café está / vai ser preparado
// Gravados em bi_shipment (seção 27 do supabase/schema.sql), um por contrato.
//
// O que o Digisul tem serve para conferir o que foi digitado:
//   - guia R-xxx: aberta/fechada, padrão e armazém da guia; fechada, o lote que
//     ela gerou no estoque (Doc_Origem "Guia de Serviço R-xxx/2026")
//   - guia BRC: o contrato de compra (fornecedor, padrão, sacas)
//   - LOCAL: sugerido pelo armazém da guia ou pelo local de estufagem
//
// O que mudou no Digisul (data de carga, navio, booking…) vem de bi_shipment_mudancas
// (seção 44): a cada retrato novo, um gatilho guarda o valor de antes e o de agora.
// A tela marca a célula alterada no período escolhido, com o valor antigo no balão.
// =====================================================================
import { esc, $, $$, icon, toast, confirmar, tempoRelativo, storage } from "./ui.js";
import { fmtN, fmtData, fmtMes, carregarXlsx, vigiarNegativos } from "./position.js";
import { LOCALE, t } from "./i18n.js";
import { htmlSituacao } from "./entregas.js"; // o mesmo balão do Export & Domestic Sales

export const ehPainelShipment = (link) => /^portal:shipment$/.test(link ?? "");

const CHAVE_FILTROS = "portalbi_shipment_filtros";
const CHAVE_VISITA = "portalbi_shipment_visita";
// período das alterações do Digisul marcadas na tabela
const PERIODOS = { 1: "Last 24 hours", 7: "Last 7 days", 30: "Last 30 days", visit: "Since my last visit" };
const SEM_GUIA = ["SEM GUIA", "OK", "COMPRA BANCO"]; // o que já se usa na planilha quando não há guia R

// =====================================================================
// REGRAS (sem tela: dá para testar à parte)
// =====================================================================
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
const RUIDO_LOCAL = new Set(["ARMAZENS", "ARMAZEM", "ARM.", "ARM", "GERAIS", "LTDA", "LTDA.", "LT", "S.A.", "SA"]);

// "CAMPO VERDE ARMAZENS GERAIS LT" → "CAMPO VERDE"; "ACAUA ARM. GERAIS | ARAXA-MG" → "ACAUA";
// "EXPOCACCER - COOP. D | PATROCINIO-MG" → "EXPOCACCER"; "ARMAZENS GERAIS LESTE DE MINAS" → "LESTE DE MINAS"
export function localCurto(s) {
  if (!s) return null;
  const x = norm(s).split("|")[0].split(" - ")[0].replace(/COMERCIO EXTERIOR E/g, " ");
  return x.split(" ").filter((p) => p && !RUIDO_LOCAL.has(p)).join(" ") || null;
}
export function mesmoLocal(a, b) {
  const x = localCurto(a), y = localCurto(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
}

// "R-667", "r 667", "R-667/26", "R-667/2026" → { base: "R-667", ano: "26" | null }
export function lerGuiaR(txt) {
  const m = norm(txt).match(/^R\s*-?\s*0*(\d+)\s*(?:\/\s*(?:20)?(\d{2}))?$/);
  return m ? { base: `R-${m[1]}`, ano: m[2] ?? null } : null;
}
// "BRC-0006/26", "brc 6/26", "BRC-0497/26A" → "BRC-0006/26"
export function lerBRC(txt) {
  const m = norm(txt).match(/^BRC\s*-?\s*(\d+)\s*\/\s*(?:20)?(\d{2})\s*([A-Z])?$/);
  return m ? `BRC-${m[1].padStart(4, "0")}/${m[2]}${m[3] ?? ""}` : null;
}
// tipo do que foi digitado na GUIA
export function tipoGuia(txt) {
  const s = norm(txt);
  if (!s || s === "-") return "vazio";
  if (lerGuiaR(s)) return "guia";
  if (lerBRC(s)) return "compra";
  if (s === "SEM GUIA") return "sem";
  return "texto"; // OK, COMPRA BANCO e o que mais o time usar
}
// LOCAL vazio ou "-" (a planilha usa "-" para "ainda não sei")
const semLocal = (v) => { const s = String(v ?? "").trim(); return !s || s === "-"; };
const mesmoPadrao = (a, b) => !a || !b || norm(a) === norm(b);

export function indexar(d) {
  const guias = new Map(); // "R-667" -> guias com esse número, a mais nova primeiro
  for (const g of d.guias ?? []) {
    const r = lerGuiaR(g.guia);
    if (!r) continue;
    if (!guias.has(r.base)) guias.set(r.base, []);
    guias.get(r.base).push({ ...g, _ano: r.ano });
  }
  for (const l of guias.values()) l.sort((a, b) => String(b.abertura ?? "").localeCompare(String(a.abertura ?? "")));
  const lotes = new Map(); // "R-634/26" -> lotes gerados pela guia
  for (const l of d.lotes_guia ?? []) {
    if (!lotes.has(l.guia)) lotes.set(l.guia, []);
    lotes.get(l.guia).push(l);
  }
  const compras = new Map((d.compras ?? []).map((c) => [norm(c.contrato), c]));
  return { guias, lotes, compras };
}
export function acharGuia(ix, txt) {
  const r = lerGuiaR(txt);
  if (!r) return null;
  const l = ix.guias.get(r.base) ?? [];
  return (r.ano ? l.find((g) => g._ano === r.ano) : l[0]) ?? null;
}
export function acharCompra(ix, txt) {
  const k = lerBRC(txt);
  if (!k) return null;
  const semLetra = k.replace(/[A-Z]$/, "");
  return ix.compras.get(k) ?? ix.compras.get(semLetra)
    ?? [...ix.compras.entries()].find(([c]) => c.startsWith(semLetra))?.[1] ?? null;
}

// Confere uma linha. `ed` = { guia, obs, local } digitados; `uso` = sacas de todos os
// contratos que apontam para cada guia (uma guia pode servir vários contratos).
// Devolve { tipo, guia, compra, lotes, sugestao, avisos: [{ nivel: 'critico'|'alerta'|'info', txt }] }
export function analisar(r, ed, ix, { hoje, uso }) {
  const avisos = [];
  const tipo = tipoGuia(ed?.guia);
  const guia = tipo === "guia" ? acharGuia(ix, ed.guia) : null;
  const compra = tipo === "compra" ? acharCompra(ix, ed.guia) : null;
  const lotes = guia ? ix.lotes.get(guia.guia) ?? [] : [];

  if (tipo === "guia" && !guia) avisos.push({ nivel: "critico", txt: t("Order {g} not found in Digisul", { g: ed.guia }) });
  if (guia) {
    if (!mesmoPadrao(guia.padrao, r.padrao)) avisos.push({ nivel: "alerta", txt: t("Order is {a}, contract is {b}", { a: guia.padrao, b: r.padrao }) });
    for (const l of lotes) if (!mesmoPadrao(l.padrao, r.padrao)) avisos.push({ nivel: "alerta", txt: t("Lot {l} is {a}, contract is {b}", { l: l.lote, a: l.padrao, b: r.padrao }) });
    const total = uso?.get(guia.guia);
    if (guia.fechamento && guia.saida != null && total && guia.saida < total * 0.99 - 1)
      avisos.push({ nivel: "alerta", txt: t("Order gave {a} bags; contracts on it need {b}", { a: fmtN(guia.saida), b: fmtN(total) }) });
  }
  if (tipo === "compra") {
    if (!compra) avisos.push({ nivel: "info", txt: t("Purchase {c} not found in Digisul", { c: ed.guia }) });
    else if (!mesmoPadrao(compra.padrao, r.padrao)) avisos.push({ nivel: "alerta", txt: t("Purchase is {a}, contract is {b}", { a: compra.padrao, b: r.padrao }) });
  }

  // LOCAL: o armazém da guia ou o local de estufagem do contrato
  const fontes = [guia?.armazem, r.local].filter(Boolean);
  const sugestao = localCurto(fontes[0]);
  const local = norm(ed?.local);
  if (local && local !== "-" && fontes.length && !fontes.some((f) => mesmoLocal(local, f)))
    avisos.push({ nivel: "alerta", txt: t("Warehouse differs from Digisul ({x})", { x: fontes.map(localCurto).filter(Boolean).join(" / ") }) });

  // carrega logo e ainda não tem guia
  if ((tipo === "vazio" || tipo === "sem") && r.prev_carga) {
    const dias = Math.round((Date.parse(r.prev_carga) - Date.parse(hoje)) / 864e5);
    if (dias < 0) avisos.push({ nivel: "critico", txt: t("Loading date passed and no order") });
    else if (dias <= 7) avisos.push({ nivel: "alerta", txt: dias === 0 ? t("Loads today and no order") : t("Loads in {n} days and no order", { n: dias }) });
  }
  return { tipo, guia, compra, lotes, sugestao, avisos };
}

// O que mudou por contrato no período: { campos: Map(campo -> { de, para, em, n }), novo, saiu }.
// `de` é o valor do começo do período e `para` o de agora; campo que mudou e voltou ao que
// era não conta. `lista` vem em ordem de gravação. '_novo' = entrou na lista a embarcar,
// '_saiu' = sumiu do Digisul (renomeado, dividido ou cancelado).
export function resumirMudancas(lista, desde) {
  const por = new Map();
  for (const m of lista ?? []) {
    if (m.detectado_em < desde) continue;
    if (!por.has(m.contrato)) por.set(m.contrato, { campos: new Map(), novo: false, saiu: false });
    const c = por.get(m.contrato);
    if (m.campo === "_novo") { if (c.saiu) c.saiu = false; else c.novo = true; continue; } // voltou
    if (m.campo === "_saiu") { c.novo = false; c.saiu = true; continue; }
    const x = c.campos.get(m.campo);
    if (x) Object.assign(x, { para: m.para, em: m.detectado_em, n: x.n + 1 });
    else c.campos.set(m.campo, { de: m.de, para: m.para, em: m.detectado_em, n: 1 });
  }
  for (const [k, c] of por) {
    for (const [f, x] of c.campos) if ((x.de ?? "") === (x.para ?? "")) c.campos.delete(f);
    if (!c.campos.size && !c.novo && !c.saiu) por.delete(k);
  }
  return por;
}

// sacas de todos os contratos que apontam para cada guia
export function usoDasGuias(rows, edicoes, ix) {
  const uso = new Map();
  for (const r of rows) {
    const g = acharGuia(ix, edicoes.get(r.contrato)?.guia);
    if (g) uso.set(g.guia, (uso.get(g.guia) ?? 0) + (r.sacas ?? 0));
  }
  return uso;
}

// =====================================================================
// COLUNAS (a ordem da planilha)
// =====================================================================
// [chave, rótulo, tipo] — tipo: t texto, n número, n2, d data, m mês, ed campo editável
const COLS = [
  ["cliente", "Client", "t"], ["contrato", "Contract", "t"], ["referencia", "Client ref.", "t"], ["sacas", "Bags", "n"], ["peso", "Weight (kg)", "n"],
  ["padrao", "Quality", "t"], ["peneira", "Screen", "t"],
  ["guia", "Service order", "ed"], ["obs", "Notes", "ed"], ["local_ed", "Warehouse", "ed"], ["_check", "Check", "check"],
  ["prev_carga", "Exp. loading", "d"], ["embarque", "Shipment", "m"], ["safras", "Crop", "t"], ["local", "Stuffing place", "t"],
  ["certificador", "Certificate", "t"], ["diferencial", "Differential", "n2"], ["status_amostra", "Sample", "t"], ["envio_amostra", "Sample sent", "d"],
  ["qualidade", "Description", "t"], ["oic", "ICO", "t"], ["dead_cafe", "Coffee deadline", "d"], ["destino", "Destination", "t"],
  ["booking", "Booking", "t"], ["armador", "Carrier", "t"], ["navio", "Vessel", "t"], ["emissao", "Issued", "d"], ["containers", "Containers", "n"],
];
// Balão do cabeçalho: o que é cada coluna (frases inteiras, para o dicionário PT achar)
const DICAS = {
  cliente: "Client of the export contract, from Digisul.",
  contrato: "Export contract (BRAS) in Digisul. The number next to it counts the fields that changed in Digisul in the chosen period (New: it entered the list); hover it to see what changed. Changed cells are highlighted.",
  referencia: "The client's own reference for the contract.",
  sacas: "Bags in the contract.",
  peso: "Contract weight in kg.",
  padrao: "Quality standard of the contract (BC3, BC5…). The Check column compares it with the service order.",
  peneira: "Screen size of the contract.",
  guia: "Editable. Service order (R-xxx) that prepares the coffee, or the purchase contract (BRC) when it comes straight from a purchase. SEM GUIA, OK and COMPRA BANCO are also accepted.",
  obs: "Editable. Free notes for the team, such as the supplier when the order is a BRC.",
  local_ed: "Editable. Warehouse where the coffee is. When Digisul knows it (order warehouse or stuffing place), the Use button fills it in.",
  prev_carga: "Expected loading date in Digisul. Rows whose date has passed are highlighted. Orange: the date changed in Digisul (the comment says from what to what).",
  embarque: "Shipment month of the contract. Orange: the date changed in Digisul (the comment says from what to what).",
  safras: "Crop year of the coffee.",
  local: "Stuffing place registered in Digisul.",
  certificador: "Certification of the contract.",
  diferencial: "Price differential of the contract.",
  status_amostra: "Sample status in Digisul.",
  envio_amostra: "Date the sample was sent.",
  qualidade: "Quality description of the contract.",
  oic: "ICO mark of the contract.",
  dead_cafe: "Coffee deadline registered in Digisul.",
  destino: "Destination port.",
  booking: "Booking number.",
  armador: "Shipping line.",
  navio: "Vessel. Click it to see why the contract is late or on schedule and where the shipment stands: booking, stuffing, containers, export invoice, DU-E and BL.",
  emissao: "Date the contract was issued.",
  containers: "Number of containers.",
};
// [classe da etiqueta, rótulo, explicação]
const DICA_CHECK = [
  ["shp-ok", "OK", "The order or BRC purchase exists in Digisul and nothing differs."],
  ["tag-critico", "Not found", "The order typed does not exist in Digisul. Usually a typo."],
  ["tag-alerta", "Different quality", "The quality of the order, of the lot it produced or of the BRC purchase differs from the contract."],
  ["tag-alerta", "Short of bags", "The order is closed and produced fewer bags than the contracts using it need."],
  ["tag-alerta", "Different warehouse", "The warehouse typed matches neither the order's warehouse nor the stuffing place in Digisul."],
  ["tag-alerta", "No order near loading", "Loading is within 7 days and there is still no order. Red when the date has already passed."],
  ["tag-info", "Info only", "For example, a BRC contract not found among purchases. Not counted as a problem."],
];
function htmlDica(k) {
  const rot = COLS.find(([c]) => c === k)?.[1] ?? "";
  if (k === "_check") {
    return `<div class="shp-dica-t">${esc(rot)}</div>
      <p>Compares the service order typed with Digisul.</p>
      <ul>${DICA_CHECK.map(([cls, nome, txt]) => `<li><span class="tag ${cls}">${esc(nome)}</span><span>${esc(txt)}</span></li>`).join("")}</ul>
      <p class="shp-dica-p">Hover a tag in the table to read the full message.</p>`;
  }
  return DICAS[k] ? `<div class="shp-dica-t">${esc(rot)}</div><p>${esc(DICAS[k])}</p>` : "";
}

const CAMPO = { guia: "guia", obs: "obs", local_ed: "local" };
const NUM = new Set(["n", "n2"]);
const TIPO_COL = Object.fromEntries(COLS.map(([k, , tipo]) => [k, tipo]));
const ROT_COL = Object.fromEntries(COLS.map(([k, rot]) => [k, rot]));
const ehData = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ""));

// campos do Digisul que mudam mas não são coluna da tabela: [rótulo, tipo]
const OUTROS_CAMPOS = {
  importador: ["Importer", "t"], filial: ["Branch", "t"], especie: ["Species", "t"], data_bl: ["BL date", "d"],
  data_saida: ["Departure", "d"], chegada_destino: ["Arrival", "d"], lotes_entregues: ["Lots shipped", "t"],
  padrao_lotes: ["Lot quality", "t"], origem_lote: ["Lot origin", "t"], status_embarque: ["Status", "t"],
};
const infoCampo = (k) => { const c = COLS.find(([x]) => x === k); return c ? [c[1], c[2]] : OUTROS_CAMPOS[k] ?? [k, "t"]; };
// dia (no fuso de quem vê) no mesmo formato das datas da tabela
const diaMes = (iso) => fmtData(new Date(iso).toLocaleDateString("sv"));
// "Exp. loading: 07/12/2026 → 17/12/2026" (um por linha), para o balão e o Excel
function textoMudancas(mc) {
  if (!mc) return "";
  const l = [];
  if (mc.novo) l.push(t("New contract in the list to ship"));
  for (const [k, x] of mc.campos) {
    const [rot, tipo] = infoCampo(k);
    const v = (s) => (k === "qualidade" ? cortarTxt(s, 60) : fmtCel(s, tipo)) || t("(empty)");
    l.push(`${t(rot)}: ${v(x.de)} → ${v(x.para)}`);
  }
  return l.join("\n");
}
const cortarTxt = (s, n) => (String(s ?? "").length > n ? String(s).slice(0, n - 1) + "…" : String(s ?? ""));

function fmtCel(v, tipo) {
  if (v == null || v === "") return "";
  if (tipo === "n") return fmtN(Number(v));
  if (tipo === "n2") return fmtN(Number(v), 2);
  if (tipo === "d") return ehData(v) ? fmtData(v) : String(v);
  if (tipo === "m") return ehData(v) ? fmtMes(v) : String(v);
  return String(v);
}

// ---------------------------------------------------------------------
// Balão da logística (clique no navio): por que o contrato está na situação
// que está e em que ponto está o embarque — o mesmo balão do Export & Domestic
// Sales (htmlSituacao). A situação segue a mesma regra de lá (bi_sales_delivery):
// com BL = já embarcado; mês de embarque passado = atrasado; na logística =
// programado; senão, a embarcar.
// O balão fica no body (não é cortado pela rolagem) e não guarda estado em
// variável: o contrato aberto fica em data-c, então serve para qualquer desenho.
// ---------------------------------------------------------------------
export function situacaoLogistica(r, log, hoje) {
  const mes = (r.embarque || "").slice(0, 7);
  const sit = log.some((l) => l.bl || l.data_bl) ? "Shipped (not closed yet)"
    : mes && mes < hoje.slice(0, 7) ? "Late"
    : log.length ? "Scheduled (logistics)" : "To ship";
  // "Bags" é o total do contrato: o saldo desconta os embarques da logística que já têm BL
  const tot = Number(r.sacas) || 0;
  const embarcado = log.reduce((s, l) => s + (l.bl || l.data_bl ? Number(l.sacas) || 0 : 0), 0);
  const sc = Math.max(0, Math.round(tot - embarcado));
  return { c: r.contrato, mk: "Export", mes, sit, sc, tot: embarcado ? tot : null, pc: r.prev_carga || null, log };
}
function popLogistica() {
  let p = document.getElementById("shpPop");
  if (!p) {
    p = document.createElement("div");
    p.id = "shpPop";
    p.className = "shp-pop";
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-label", "Logística do embarque");
    p.addEventListener("click", (e) => { if (e.target.closest(".pop-x")) fecharLogistica(); });
    document.body.appendChild(p);
    // fecha clicando fora, no Esc, rolando a tela ou a tabela, mudando o tamanho ou de página
    document.addEventListener("click", (e) => { if (!e.target.closest?.("#shpPop, .shp-nav")) fecharLogistica(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") fecharLogistica(); });
    window.addEventListener("scroll", (e) => { if (!(e.target instanceof Element && e.target.closest("#shpPop"))) fecharLogistica(); }, true);
    window.addEventListener("resize", fecharLogistica);
    window.addEventListener("hashchange", fecharLogistica);
  }
  return p;
}
function fecharLogistica() {
  const p = document.getElementById("shpPop");
  if (!p?.classList.contains("on")) return;
  p.classList.remove("on");
  p.dataset.c = "";
  document.querySelectorAll(".shp-nav.aberto").forEach((b) => { b.classList.remove("aberto"); b.setAttribute("aria-expanded", "false"); });
}
// abre embaixo do navio; se não couber, em cima; se nem assim, no lado com mais espaço, com rolagem
function posicionarPop(p, alvoEl) {
  p.style.maxHeight = "";
  const t = alvoEl.getBoundingClientRect(), w = p.offsetWidth;
  let h = p.offsetHeight, y;
  const x = Math.min(Math.max(8, t.left), innerWidth - w - 8);
  const embaixo = innerHeight - t.bottom - 16, emcima = t.top - 16;
  if (h <= embaixo) y = t.bottom + 8;
  else if (h <= emcima) y = t.top - h - 8;
  else { h = Math.max(embaixo, emcima); p.style.maxHeight = `${h}px`; y = embaixo >= emcima ? t.bottom + 8 : 8; }
  p.style.left = `${x}px`;
  p.style.top = `${y}px`;
}

// ---------------------------------------------------------------------
// Estilo Excel: formatação (cor de fundo, cor da letra, negrito), comentário
// por célula e AutoFiltro por coluna. Formato guardado por contrato e coluna
// (coluna "" = a linha inteira) na bi_shipment_formato (seção 46), para todos.
// Esta parte da tela é escrita em português (a tela Shipment é só em português).
// ---------------------------------------------------------------------
const CH = (contrato, coluna = "") => `${contrato}\u0001${coluna}`;
// cores do Excel (preenchimento claro e forte) e da letra
const PALETA_FUNDO = [
  ["#ffff00", "Amarelo"], ["#fff2cc", "Amarelo claro"], ["#c6efce", "Verde claro"], ["#92d050", "Verde"],
  ["#ddebf7", "Azul claro"], ["#9bc2e6", "Azul"], ["#fce4d6", "Laranja claro"], ["#f4b084", "Laranja"],
  ["#ffc7ce", "Vermelho claro"], ["#ff7c80", "Vermelho"], ["#e4dfec", "Roxo claro"], ["#d9d9d9", "Cinza"],
];
const PALETA_LETRA = [
  ["#c00000", "Vermelho"], ["#0070c0", "Azul"], ["#00b050", "Verde"], ["#ed7d31", "Laranja"], ["#7030a0", "Roxo"], ["#000000", "Preto"],
];
const NOME_COR = new Map([...PALETA_FUNDO, ...PALETA_LETRA]);
// estilo da célula: só background-color (o realce da seleção vem por background-image);
// com fundo e sem cor de letra, letra escura (o tema escuro usa letra clara)
function estiloFmt(f) {
  const s = [];
  if (f.fundo) s.push(`background-color:${f.fundo}`);
  if (f.cor) s.push(`color:${f.cor}`); else if (f.fundo) s.push("color:#1b2e22");
  if (f.negrito) s.push("font-weight:700");
  return s.join(";");
}
const fmtVazio = (f) => !f || (!f.fundo && !f.cor && !f.negrito && !f.comentario);

// =====================================================================
// TELA
// =====================================================================
export async function renderShipment(link, alvo, ctx) {
  vigiarNegativos(alvo);
  const api = ctx.api;
  let dados, ix, edicoes = new Map(), erroEdicao = null;
  let mud = null;           // { lista, inicio } do histórico; null = não instalado ou sem acesso
  let logi = null;          // { carga, contratos } da logística (balão do navio); null = sem acesso
  let resumo = new Map();   // resumirMudancas() do período escolhido
  // estilo Excel (seção 46): formatos "contrato\u0001coluna" → { fundo, cor, negrito, comentario }; null = não instalado
  let fmts = null;
  const sel = { cel: new Set(), linhas: new Set(), ancora: null, ativa: null }; // seleção da tabela
  const colFiltro = new Map(); // coluna → { valores: Set | null, cor?: string | null } (AutoFiltro)
  let ordem = null;            // { k, dir: 1 | -1 }: classificação escolhida no filtro da coluna
  let salvos = {};
  try { salvos = JSON.parse(storage.get(CHAVE_FILTROS) ?? "{}") ?? {}; } catch { /* filtro salvo inválido */ }
  const filtros = { filial: null, ate: "next", situacao: "", cliente: "", busca: "", mudou: "7", ...salvos };
  if (!PERIODOS[filtros.mudou]) filtros.mudou = "7";
  const guardarFiltros = () => storage.set(CHAVE_FILTROS, JSON.stringify({ filial: filtros.filial, ate: filtros.ate, situacao: filtros.situacao, mudou: filtros.mudou }));

  // "desde a minha última visita": aberturas com menos de 2 h entre si contam como a mesma visita
  const visita = (() => {
    let v = {};
    try { v = JSON.parse(storage.get(CHAVE_VISITA) ?? "{}") ?? {}; } catch { /* inválido: começa de novo */ }
    const agora = new Date().toISOString();
    v = !v.ultima || Date.now() - Date.parse(v.ultima) > 2 * 3600e3 ? { anterior: v.ultima ?? null, ultima: agora } : { ...v, ultima: agora };
    storage.set(CHAVE_VISITA, JSON.stringify(v));
    return v;
  })();
  const atras = (dias) => new Date(Date.now() - dias * 864e5).toISOString();
  const desdeMud = () => (filtros.mudou === "visit" ? visita.anterior ?? atras(7) : atras(Number(filtros.mudou)));
  const janelaMud = () => [atras(45), visita.anterior].filter(Boolean).sort()[0];

  const carregar = async (fresco = false) => {
    alvo.innerHTML = `<div class="pos-carregando"><span class="spinner"></span> ${fresco ? "Fetching the latest data from Digisul…" : "Loading the shipment schedule…"}</div>`;
    erroEdicao = null;
    try {
      // o histórico depois do Refresh: o gatilho grava junto com o retrato novo
      const [d, ed] = await Promise.all([
        api.qualidade("shipment", fresco),
        api.shipmentEdicoes().catch((e) => { erroEdicao = e.message; return []; }),
      ]);
      let fl;
      [mud, logi, fl] = await Promise.all([
        api.shipmentMudancas(janelaMud()).catch(() => null),
        api.shipmentLogistica().catch(() => null),
        api.shipmentFormatos().catch(() => null),
      ]);
      fmts = fl ? new Map(fl.map((f) => [CH(f.contrato, f.coluna), f])) : null;
      dados = d;
      ix = indexar(d);
      edicoes = new Map(ed.map((e) => [e.contrato, e]));
    } catch (e) {
      alvo.innerHTML = `<div class="vazio">${icon("alert")}<h3>Digisul data is not available</h3><p>${esc(e.message)}</p>
        <button class="btn" id="shpTentar">${icon("refresh")}<span>Try again</span></button></div>`;
      $("#shpTentar", alvo)?.addEventListener("click", () => carregar(true));
      return;
    }
    // filial padrão: a de MG (a planilha é a de Minas); fica a última escolhida
    const filiais = [...new Set(dados.exportacao.map((r) => r.filial).filter(Boolean))].sort();
    if (filtros.filial == null || (filtros.filial && !filiais.includes(filtros.filial))) filtros.filial = filiais.find((f) => /MG/.test(f)) ?? "";
    desenhar();
  };

  // ---------------------------------------------------------------- filtro
  const mesLimite = () => {
    if (filtros.ate === "all") return null;
    const [a, m] = dados.hoje.split("-").map(Number);
    const tot = a * 12 + m - 1 + (filtros.ate === "3" ? 3 : 1);
    return `${Math.floor(tot / 12)}-${String((tot % 12) + 1).padStart(2, "0")}`;
  };
  // excetoK: a lista do filtro da coluna K mostra os valores sem o próprio filtro dela (como no Excel)
  function linhasFiltradas(excetoK = null) {
    const lim = mesLimite();
    const q = norm(filtros.busca);
    const uso = usoDasGuias(dados.exportacao, edicoes, ix);
    const lista = dados.exportacao
      .filter((r) => !filtros.filial || r.filial === filtros.filial)
      .filter((r) => !lim || !r.embarque || r.embarque.slice(0, 7) <= lim)
      .filter((r) => !filtros.cliente || r.cliente === filtros.cliente)
      .map((r) => ({ r, a: analisar(r, edicoes.get(r.contrato), ix, { hoje: dados.hoje, uso }) }))
      .filter(({ r }) => {
        if (!q) return true;
        const e = edicoes.get(r.contrato) ?? {};
        return [r.contrato, r.cliente, r.importador, r.referencia, r.booking, e.guia, e.obs, e.local].some((x) => norm(x).includes(q));
      })
      .filter((x) => [...colFiltro].every(([k, f]) => k === excetoK || passaFiltro(x, k, f)));
    // como na planilha: pela previsão de carga (sem data no fim), depois o contrato
    const padrao = (x, y) => (x.r.prev_carga ?? "9999").localeCompare(y.r.prev_carga ?? "9999") || x.r.contrato.localeCompare(y.r.contrato, LOCALE, { numeric: true });
    if (!ordem) return lista.sort(padrao);
    // classificação do filtro da coluna; vazias sempre no fim
    return lista.sort((x, y) => {
      const a = brutoCol(x, ordem.k), b = brutoCol(y, ordem.k);
      const va = a == null || a === "", vb = b == null || b === "";
      if (va || vb) return va && vb ? padrao(x, y) : va ? 1 : -1;
      const c = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), LOCALE, { numeric: true, sensitivity: "base" });
      return c * ordem.dir || padrao(x, y);
    });
  }
  // texto da célula como aparece na tela (é o que a lista do filtro mostra)
  function textoCol({ r, a }, k) {
    const tipo = TIPO_COL[k];
    if (tipo === "ed") return edicoes.get(r.contrato)?.[CAMPO[k]] ?? "";
    if (tipo === "check") return a.avisos.length ? a.avisos.map((v) => v.txt).join("; ") : (a.guia || a.compra) ? "OK" : "";
    return fmtCel(r[k], tipo);
  }
  // valor para classificar: número nos números, data ISO nas datas, texto no resto
  function brutoCol(x, k) {
    const tipo = TIPO_COL[k];
    if (tipo === "n" || tipo === "n2") return x.r[k] == null || x.r[k] === "" ? null : Number(x.r[k]);
    if (tipo === "d" || tipo === "m") return x.r[k] ?? null;
    return textoCol(x, k);
  }
  function passaFiltro(x, k, f) {
    if (f.valores && !f.valores.has(textoCol(x, k))) return false;
    if (f.cor !== undefined && (fmtEf(x.r.contrato, k).fundo ?? null) !== f.cor) return false;
    return true;
  }
  // situação de cada linha: é o que o filtro "Service order" e os cards de cima escolhem
  const SITUACOES = {
    none: ({ a }) => a.tipo === "vazio" || a.tipo === "sem",
    week: (x) => SITUACOES.none(x) && !!x.r.prev_carga && x.r.prev_carga <= somarDias(dados.hoje, 7),
    alert: ({ a }) => a.avisos.some((v) => v.nivel !== "info"),
    changed: ({ r }) => resumo.has(r.contrato),
  };

  // ---------------------------------------------------------------- desenho
  function desenhar() {
    const filiais = [...new Set(dados.exportacao.map((r) => r.filial).filter(Boolean))].sort();
    const clientes = [...new Set(dados.exportacao.filter((r) => !filtros.filial || r.filial === filtros.filial).map((r) => r.cliente).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, LOCALE));
    const em = new Date(dados.consultado_em ?? dados.gerado_em).toLocaleString(LOCALE, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const opt = (v, rot, atual) => `<option value="${esc(v)}" ${atual === v ? "selected" : ""}>${esc(rot)}</option>`;
    alvo.innerHTML = `<div class="pos shp">
      <div class="pos-topo">
        <div class="pos-data">${icon("clock")}<span>Digisul data as of <strong>${esc(em)}</strong></span><span class="muted">· updated daily at 6:00, or now with Refresh · Order, Notes and Warehouse are saved for everyone as you type</span>${
          mud?.inicio ? `<span class="muted"> · ${esc(t("Digisul changes recorded since {d}", { d: diaMes(mud.inicio) }))}</span>` : ""}</div>
        <div class="pos-acoes">
          <button class="btn" id="shpImportar" title="Bring Order, Notes, Warehouse, colours and comments from the Shipment spreadsheet (.xlsx)">${icon("upload")}<span>Import spreadsheet</span></button>
          <button class="btn" id="shpExportar" title="Download what is on screen as an Excel file">${icon("download")}<span>Excel</span></button>
          <button class="btn" id="shpAtualizar" title="Fetch the latest data from Digisul now (updates it for everyone)">${icon("refresh")}<span>Refresh</span></button>
          <input type="file" id="shpArquivo" accept=".xlsx,.xlsm,.xls" hidden>
        </div>
      </div>
      ${erroEdicao ? `<div class="aviso-inline nota nota-alerta">${icon("alert")}<span>${esc(erroEdicao)}</span></div>` : ""}
      <div class="pos-filtros qa-filtros">
        <label class="busca sm">${icon("search")}<input type="search" id="shpBusca" placeholder="Contract, client, order or notes" value="${esc(filtros.busca)}" aria-label="Search"></label>
        <label class="qa-fil"><span>Branch</span><select id="shpFilial">${opt("", "All", filtros.filial)}${filiais.map((f) => opt(f, f, filtros.filial)).join("")}</select></label>
        <label class="qa-fil"><span>Shipment</span><select id="shpAte">${opt("next", "Up to next month", filtros.ate)}${opt("3", "Next 3 months", filtros.ate)}${opt("all", "All to ship", filtros.ate)}</select></label>
        <label class="qa-fil"><span>Service order</span><select id="shpSit">${opt("", "All", filtros.situacao)}${opt("none", "No order yet", filtros.situacao)}${opt("week", "Loading within 7 days, no order", filtros.situacao)}${opt("alert", "With alerts", filtros.situacao)}${mud ? opt("changed", "Changed in Digisul", filtros.situacao) : ""}</select></label>
        <label class="qa-fil"><span>Client</span><select id="shpCli">${opt("", "All", filtros.cliente)}${clientes.map((c) => opt(c, c, filtros.cliente)).join("")}</select></label>
        ${mud ? `<label class="qa-fil" title="${esc(t("Cells that changed in Digisul in this period are highlighted; hover one to see the previous value"))}"><span>Changes</span><select id="shpMud">${
          Object.entries(PERIODOS).map(([v, rot]) => opt(v, rot, filtros.mudou)).join("")}</select></label>` : ""}
      </div>
      <div id="shpSaiu"></div>
      <div class="pos-kpis" id="shpKpis"></div>
      <section class="pos-card shp-card">
        <div class="shp-barra" id="shpBarra" data-sem-traducao>${barraHtml()}</div>
        <div class="shp-rolagem" id="shpTabela"></div>
      </section>
      <datalist id="shpGuiasL"></datalist><datalist id="shpLocaisL"></datalist>
    </div>`;
    preencherListas();
    desenharTabela();
    ligarEdicao(); // uma vez por desenho: a tabela troca, o contêiner fica
    ligarPlanilha(); // seleção, formatação, comentários e filtros (estilo Excel)

    $("#shpAtualizar", alvo).addEventListener("click", () => carregar(true));
    $("#shpExportar", alvo).addEventListener("click", exportar);
    $("#shpImportar", alvo).addEventListener("click", () => $("#shpArquivo", alvo).click());
    $("#shpArquivo", alvo).addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) importar(f); });
    const ao = (id, k, guardar = true) => $(id, alvo).addEventListener("change", (e) => { filtros[k] = e.target.value; if (guardar) guardarFiltros(); if (k === "filial") filtros.cliente = ""; k === "filial" ? desenhar() : desenharTabela(); });
    ao("#shpFilial", "filial"); ao("#shpAte", "ate"); ao("#shpSit", "situacao"); ao("#shpCli", "cliente", false);
    if (mud) ao("#shpMud", "mudou");
    ligarDicas();
    if (logi) $("#shpTabela", alvo).addEventListener("click", (e) => { const b = e.target.closest(".shp-nav"); if (b) abrirLogistica(b); });
    // card clicado = mesmo filtro do "Service order"; clicar de novo (ou no total) mostra tudo
    $("#shpKpis", alvo).addEventListener("click", (e) => {
      const b = e.target.closest("[data-sit]");
      if (!b) return;
      filtros.situacao = b.dataset.sit === filtros.situacao ? "" : b.dataset.sit;
      $("#shpSit", alvo).value = filtros.situacao;
      guardarFiltros();
      desenharTabela();
    });
    let tmp;
    $("#shpBusca", alvo).addEventListener("input", (e) => { clearTimeout(tmp); tmp = setTimeout(() => { filtros.busca = e.target.value; desenharTabela(); }, 250); });
  }

  // clique no navio: balão com o motivo da situação e as etapas da logística do contrato
  function abrirLogistica(b) {
    const p = popLogistica();
    if (p.classList.contains("on") && p.dataset.c === b.dataset.c) { fecharLogistica(); return; }
    const r = dados.exportacao.find((x) => x.contrato === b.dataset.c);
    if (!r) return;
    fecharLogistica();
    const quando = logi.carga ? new Date(logi.carga).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
    p.innerHTML = htmlSituacao(situacaoLogistica(r, logi.contratos?.[r.contrato] ?? [], dados.hoje), dados.hoje)
      + `<p class="shp-pop-fonte">Logística do Digisul${quando ? ` (sincronizada em ${esc(quando)})` : ""}.</p>`;
    p.dataset.c = r.contrato;
    p.classList.add("on");
    b.classList.add("aberto");
    b.setAttribute("aria-expanded", "true");
    posicionarPop(p, b);
  }

  // balão ao passar o mouse (ou focar) no nome da coluna; fica no body para não ser cortado pela rolagem
  function ligarDicas() {
    const caixa = $("#shpTabela", alvo);
    let balao = document.getElementById("shpDica");
    if (!balao) {
      balao = document.createElement("div");
      balao.id = "shpDica";
      balao.className = "shp-dica";
      balao.setAttribute("role", "tooltip");
      document.body.appendChild(balao);
    }
    const esconder = () => { balao.classList.remove("on"); };
    const mostrar = (th) => {
      const html = htmlDica(th.dataset.dica);
      if (!html || !th.isConnected) return esconder();
      balao.innerHTML = html;
      balao.classList.toggle("larga", th.dataset.dica === "_check");
      balao.classList.add("on");
      const r = th.getBoundingClientRect(), b = balao.getBoundingClientRect();
      const meio = r.left + r.width / 2;
      const x = Math.max(8, Math.min(meio - b.width / 2, innerWidth - b.width - 8));
      // embaixo do nome; se não couber, em cima; se nem assim, do lado com mais espaço, sem sair da tela
      const livreBaixo = innerHeight - r.bottom - 18, livreCima = r.top - 18;
      const embaixo = b.height <= livreBaixo || (b.height > livreCima && livreBaixo >= livreCima);
      let y = embaixo ? r.bottom + 10 : r.top - 10 - b.height;
      const cabe = y >= 8 && y + b.height <= innerHeight - 8;
      if (!cabe) y = Math.max(8, Math.min(y, innerHeight - b.height - 8));
      balao.style.left = `${x}px`;
      balao.style.top = `${y}px`;
      balao.style.setProperty("--seta", `${Math.max(14, Math.min(meio - x, b.width - 14))}px`);
      balao.classList.toggle("acima", !embaixo);
      balao.classList.toggle("sem-seta", !cabe);
    };
    caixa.addEventListener("mouseover", (e) => { const th = e.target.closest("th[data-dica]"); if (th) mostrar(th); });
    caixa.addEventListener("mouseout", (e) => { const th = e.target.closest("th[data-dica]"); if (th && !th.contains(e.relatedTarget)) esconder(); });
    caixa.addEventListener("focusin", (e) => { const th = e.target.closest("th[data-dica]"); if (th) mostrar(th); });
    caixa.addEventListener("focusout", esconder);
    caixa.addEventListener("scroll", esconder);
    caixa.addEventListener("keydown", (e) => { if (e.key === "Escape") esconder(); });
    esconder();
  }

  // sugestões ao digitar: guias abertas (e as recentes) e os armazéns conhecidos
  function preencherListas() {
    const guias = [...ix.guias.values()].map((l) => l[0]).filter(Boolean)
      .sort((a, b) => (!a.fechamento === !b.fechamento ? String(b.abertura).localeCompare(String(a.abertura)) : a.fechamento ? 1 : -1)).slice(0, 150);
    $("#shpGuiasL", alvo).innerHTML = guias.map((g) => `<option value="${esc(lerGuiaR(g.guia).base)}">${esc([g.fechamento ? t("closed") : t("open"), g.padrao, localCurto(g.armazem), g.servicos].filter(Boolean).join(" · "))}</option>`).join("")
      + SEM_GUIA.map((s) => `<option value="${esc(s)}"></option>`).join("");
    const locais = new Set([...dados.guias.map((g) => localCurto(g.armazem)), ...dados.exportacao.map((r) => localCurto(r.local)), ...[...edicoes.values()].map((e) => e.local?.trim())].filter((x) => x && x !== "-"));
    $("#shpLocaisL", alvo).innerHTML = [...locais].sort().map((l) => `<option value="${esc(l)}"></option>`).join("");
  }

  // informação da guia digitada (embaixo do campo)
  function infoGuia(a) {
    if (a.guia) {
      const g = a.guia;
      const lote = a.lotes[0];
      return `<span class="shp-gi">${g.fechamento ? `<span>Closed</span> ${esc(fmtData(g.fechamento))}` : `<span>Open</span>`} · ${esc(g.padrao ?? "")} · ${esc(localCurto(g.armazem) ?? "")}${
        lote ? ` · <span>lot</span> ${esc(lote.lote)} ${esc(fmtN(lote.sacas))} <span>bags</span> ${esc(lote.padrao ?? "")}${a.lotes.length > 1 ? ` +${a.lotes.length - 1}` : ""}` : ""}</span>`;
    }
    if (a.compra) {
      const c = a.compra;
      return `<span class="shp-gi" title="${esc(c.fornecedor ?? "")}">${esc(cortar(c.fornecedor ?? "", 28))} · ${esc(c.padrao ?? "")} · ${esc(fmtN(c.sacas))} <span>bags</span></span>`;
    }
    return "";
  }
  const cortar = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + "…" : String(s));
  const celCheck = (a) => a.avisos.length
    ? a.avisos.map((x) => `<span class="tag tag-${x.nivel === "info" ? "info" : x.nivel}" title="${esc(x.txt)}">${icon(x.nivel === "info" ? "info" : "alert")}${esc(cortar(x.txt, 46))}</span>`).join("")
    : (a.guia || a.compra) ? `<span class="tag shp-ok">${icon("check")}OK</span>` : "";

  let visiveis = [];
  function desenharTabela() {
    resumo = resumirMudancas(mud?.lista, desdeMud());
    desenharSaidas();
    // os cards contam sobre os demais filtros; o card escolhido só recorta a tabela
    const base = linhasFiltradas();
    const sit = SITUACOES[filtros.situacao];
    visiveis = sit ? base.filter(sit) : base;
    const sacasDe = (l) => l.reduce((s, x) => s + (x.r.sacas ?? 0), 0);
    const semGuia = base.filter(SITUACOES.none);
    const semana = base.filter(SITUACOES.week);
    const comAviso = base.filter(SITUACOES.alert);
    const mudaram = base.filter(SITUACOES.changed);
    const kpi = (chave, tit, v, s, tom = "") => {
      const on = (filtros.situacao || "") === chave;
      return `<button type="button" class="pos-kpi ${tom ? `pos-kpi-${tom}` : ""} ${on ? "on" : ""}" data-sit="${chave}" aria-pressed="${on}"
        title="${esc(chave ? (on ? t("Click again to show all") : t("Click to show only these")) : t("Show all"))}">
        <span class="pos-kpi-t">${tom ? icon("alert") : ""}${esc(tit)}</span><span class="pos-kpi-v">${v}</span><span class="pos-kpi-s">${s}</span></button>`;
    };
    $("#shpKpis", alvo).innerHTML = `
      ${kpi("", "Contracts to ship", fmtN(base.length), `${fmtN(sacasDe(base))} ${t("bags")}`)}
      ${kpi("none", "No order yet", fmtN(semGuia.length), `${fmtN(sacasDe(semGuia))} ${t("bags")}`)}
      ${kpi("week", "Loading within 7 days, no order", fmtN(semana.length), t("contracts"), semana.length ? "alerta" : "")}
      ${kpi("alert", "Checks to look at", fmtN(comAviso.length), t("contracts"), comAviso.length ? "alerta" : "")}
      ${mud ? kpi("changed", "Changed in Digisul", fmtN(mudaram.length), esc(t(PERIODOS[filtros.mudou]))) : ""}`;

    atualizarBarra();
    const rol = $("#shpTabela", alvo), topo = rol.scrollTop, esq = rol.scrollLeft;
    if (!visiveis.length) {
      rol.innerHTML = `<p class="muted qa-vazio">Nothing for this selection.</p>${colFiltro.size ? `<p class="qa-vazio" data-sem-traducao><button type="button" class="btn sm" data-acao="limpar-filtros">Limpar filtros das colunas</button></p>` : ""}`;
      return;
    }
    // botão de filtro em cada coluna (AutoFiltro): funil quando filtrada, seta quando classificada
    const fbtn = (k, rot) => {
      const f = colFiltro.has(k), o = ordem?.k === k ? (ordem.dir > 0 ? "▲" : "▼") : "";
      return `<button type="button" class="shp-fbtn ${f || o ? "on" : ""}" data-filtro="${k}" data-sem-traducao aria-haspopup="dialog"
        title="${esc(f ? "Coluna filtrada: clique para mudar o filtro" : "Filtrar ou classificar esta coluna")}" aria-label="Filtro: ${esc(t(rot))}">${f ? "⧩" : ""}${o || (f ? "" : "▾")}</button>`;
    };
    rol.innerHTML = `<table class="shp-tab"><thead><tr><th class="shp-c-_n" title="Clique no número da linha para selecionar a linha inteira" data-sem-traducao></th>${COLS.map(([k, rot, tipo]) =>
      `<th class="${NUM.has(tipo) ? "num" : ""} ${tipo === "ed" ? "shp-ed-h" : ""} shp-c-${k}" data-dica="${k}" tabindex="0"><span class="shp-th-w"><span class="shp-th">${esc(rot)}</span>${fbtn(k, rot)}</span></th>`).join("")}</tr></thead>
      <tbody>${visiveis.map(linhaHtml).join("")}</tbody>
      <tfoot><tr><td class="shp-c-_n"></td>${COLS.map(([k], i) => `<td class="${k === "sacas" || k === "peso" || k === "containers" ? "num" : ""} shp-c-${k}">${i === 0 ? "Total" : ["sacas", "peso", "containers"].includes(k) ? esc(fmtN(visiveis.reduce((s, x) => s + (x.r[k] ?? 0), 0))) : ""}</td>`).join("")}</tr></tfoot></table>`;
    rol.scrollTop = topo; rol.scrollLeft = esq;
  }

  // contratos a embarcar que sumiram do Digisul no período (renomeados, divididos ou cancelados):
  // o que foi digitado neles não aparece mais na tabela, então fica avisado aqui
  function desenharSaidas() {
    const caixa = $("#shpSaiu", alvo);
    if (!caixa) return;
    const sairam = [...resumo].filter(([, c]) => c.saiu).map(([k]) => k).sort();
    if (!sairam.length) { caixa.innerHTML = ""; return; }
    const item = (k) => { const e = edicoes.get(k); const d = [e?.guia, e?.obs].filter(Boolean).join(" · "); return `<strong>${esc(k)}</strong>${d ? ` <span class="muted">(${esc(cortar(d, 50))})</span>` : ""}`; };
    caixa.innerHTML = `<div class="aviso-inline alerta shp-saiu">${icon("info")}<span>${esc(t("Left the Digisul list in this period (renamed, split or cancelled):"))} ${sairam.map(item).join(", ")}</span></div>`;
  }

  function linhaHtml({ r, a }, i) {
    const e = edicoes.get(r.contrato) ?? {};
    const quem = e.atualizado_em ? t("Changed by {p} {q}", { p: e.atualizado_por ?? "?", q: tempoRelativo(e.atualizado_em) }) : "";
    const atras = r.prev_carga && r.prev_carga < dados.hoje;
    const mc = resumo.get(r.contrato);
    const linhaSel = sel.linhas.has(r.contrato);
    // formato, seleção e comentário de cada célula (estilo Excel)
    const extra = (k) => {
      const f = fmtEf(r.contrato, k);
      const cls = [f.fundo || f.cor || f.negrito ? "shp-fmt" : "", f.comentario ? "shp-com" : "", linhaSel || sel.cel.has(CH(r.contrato, k)) ? "shp-sel" : ""].join(" ");
      const st = estiloFmt(f);
      return { cls, atr: ` data-k="${k}"${st ? ` style="${st}"` : ""}` };
    };
    return `<tr data-c="${esc(r.contrato)}" class="${atras ? "shp-atras" : ""}"><td class="shp-c-_n shp-n ${linhaSel ? "shp-sel" : ""}" data-k="_n" data-sem-traducao>${i + 1}</td>${COLS.map(([k, , tipo]) => {
      const x_ = extra(k);
      if (tipo === "ed") {
        const campo = CAMPO[k];
        const lista = campo === "guia" ? "shpGuiasL" : campo === "local" ? "shpLocaisL" : "";
        const ph = campo === "local" && a.sugestao ? a.sugestao : "";
        return `<td class="shp-ed shp-c-${k} ${x_.cls}"${x_.atr}><input class="shp-in" data-f="${campo}" value="${esc(e[campo] ?? "")}" ${lista ? `list="${lista}"` : ""}
          ${ph ? `placeholder="${esc(ph)}"` : ""} title="${esc(quem)}" aria-label="${esc(campo)} ${esc(r.contrato)}" autocomplete="off" spellcheck="false">
          ${campo === "guia" ? `<div class="shp-sub">${infoGuia(a)}</div>` : ""}
          ${campo === "local" && ph && semLocal(e.local) ? `<div class="shp-sub"><button type="button" class="link shp-usar" title="Use the warehouse from Digisul">${icon("check")}<span>Use</span> ${esc(ph)}</button></div>` : ""}</td>`;
      }
      if (tipo === "check") return `<td class="shp-check shp-c-${k} ${x_.cls}"${x_.atr}>${celCheck(a)}</td>`;
      const v = fmtCel(r[k], tipo);
      const longo = k === "qualidade" || k === "cliente";
      const x = mc?.campos.get(k);
      const antes = x ? t("Before: {v} (changed {d})", { v: (k === "qualidade" ? cortar(x.de ?? "", 80) : fmtCel(x.de, tipo)) || t("(empty)"), d: diaMes(x.em) }) : "";
      const titulo = [antes, longo ? v : ""].filter(Boolean).join("\n");
      const selo = k === "contrato" ? seloMudancas(mc) : "";
      // navio: botão que abre o balão da logística (em que ponto está o embarque)
      const conteudo = k === "navio" && logi
        ? `<button type="button" class="shp-nav" data-c="${esc(r.contrato)}" aria-haspopup="dialog" aria-expanded="false">${esc(v || "—")}</button>`
        : esc(longo ? cortar(v, k === "cliente" ? 30 : 60) : v);
      return `<td class="${NUM.has(tipo) ? "num" : ""} shp-c-${k} ${x ? "shp-mudou" : ""} ${x_.cls}"${x_.atr} ${titulo ? `title="${esc(titulo)}"` : ""}>${conteudo}${selo}</td>`;
    }).join("")}</tr>`;
  }
  // ao lado do contrato: "New" se entrou na lista no período; senão quantos campos mudaram
  function seloMudancas(mc) {
    if (!mc) return "";
    const txt = esc(textoMudancas(mc));
    if (mc.novo) return ` <span class="shp-selo shp-selo-novo" title="${txt}">${esc(t("New"))}</span>`;
    return mc.campos.size ? ` <span class="shp-selo" title="${txt}">${mc.campos.size}</span>` : "";
  }

  // atualiza só as células calculadas (os campos não perdem o foco)
  function reconferir() {
    const uso = usoDasGuias(dados.exportacao, edicoes, ix);
    for (const tr of $$("tbody tr[data-c]", alvo)) {
      const r = dados.exportacao.find((x) => x.contrato === tr.dataset.c);
      if (!r) continue;
      const a = analisar(r, edicoes.get(r.contrato), ix, { hoje: dados.hoje, uso });
      $(".shp-check", tr).innerHTML = celCheck(a);
      $(".shp-c-guia .shp-sub", tr).innerHTML = infoGuia(a);
      const loc = $('.shp-in[data-f="local"]', tr);
      loc.placeholder = a.sugestao ?? "";
      const tdLoc = loc.closest("td");
      $(".shp-sub", tdLoc)?.remove();
      if (a.sugestao && semLocal(loc.value))
        tdLoc.insertAdjacentHTML("beforeend", `<div class="shp-sub"><button type="button" class="link shp-usar" title="Use the warehouse from Digisul">${icon("check")}<span>Use</span> ${esc(a.sugestao)}</button></div>`);
    }
  }
  function usarSugestao(td) {
    const inp = $(".shp-in", td);
    inp.value = inp.placeholder;
    salvarLinha(inp.closest("tr"));
  }

  // ---------------------------------------------------------------- edição
  const limpo = (f, v) => { const s = String(v ?? "").trim().replace(/\s+/g, " "); return s ? (f === "guia" ? s.toUpperCase() : s) : null; };
  async function salvarLinha(tr) {
    const contrato = tr.dataset.c;
    const atual = edicoes.get(contrato) ?? {};
    // só vai o campo que a pessoa mudou: os outros podem ter sido salvos por um colega
    // depois que a tela abriu, e o valor (antigo) da tela não pode passar por cima
    const novo = { contrato };
    for (const inp of $$(".shp-in", tr)) {
      const f = inp.dataset.f, v = limpo(f, inp.value);
      if (v !== (atual[f] ?? null)) novo[f] = v;
    }
    if (Object.keys(novo).length === 1) return;
    const ins = $$(".shp-in", tr);
    ins.forEach((i) => i.classList.add("shp-salvando"));
    try {
      const [salvo] = await api.salvarShipment(novo);
      edicoes.set(contrato, salvo ?? { ...atual, ...novo });
      for (const inp of ins) {
        if (document.activeElement !== inp) inp.value = edicoes.get(contrato)[inp.dataset.f] ?? "";
        inp.title = t("Changed by {p} {q}", { p: edicoes.get(contrato).atualizado_por ?? "?", q: tempoRelativo(edicoes.get(contrato).atualizado_em) });
        inp.classList.remove("shp-erro");
        inp.classList.add("shp-salvo");
        setTimeout(() => inp.classList.remove("shp-salvo"), 1400);
      }
      reconferir();
    } catch (e) {
      ins.forEach((i) => { i.classList.add("shp-erro"); i.title = e.message; });
      toast(e.message, "erro");
    } finally {
      ins.forEach((i) => i.classList.remove("shp-salvando"));
    }
  }
  function ligarEdicao() {
    const tab = $("#shpTabela", alvo);
    tab.addEventListener("change", (e) => { if (e.target.matches(".shp-in")) salvarLinha(e.target.closest("tr")); });
    tab.addEventListener("keydown", (e) => {
      const inp = e.target;
      if (!inp.matches?.(".shp-in")) return;
      if (e.key === "Escape") { inp.value = edicoes.get(inp.closest("tr").dataset.c)?.[inp.dataset.f] ?? ""; inp.blur(); }
      // Enter (e as setas nas Notas, que não têm lista de sugestões): mesmo campo na linha
      // de baixo ou de cima; o "change" do campo que perde o foco salva
      const seta = (e.key === "ArrowDown" || e.key === "ArrowUp") && !inp.hasAttribute("list");
      if (e.key === "Enter" || seta) {
        e.preventDefault();
        const tr = e.key === "ArrowUp" ? inp.closest("tr").previousElementSibling : inp.closest("tr").nextElementSibling;
        const prox = tr && $(`.shp-in[data-f="${inp.dataset.f}"]`, tr);
        if (prox) { prox.focus(); prox.select(); } else inp.blur();
      }
    });
    tab.addEventListener("click", (e) => { const b = e.target.closest(".shp-usar"); if (b) usarSugestao(b.closest("td")); });
  }

  // ================================================================ estilo Excel
  // Seleção (clique, Shift, Ctrl, arrastar; número da linha = linha inteira), formatação
  // (preenchimento, cor da letra, negrito), comentário na célula, menu do botão direito,
  // Ctrl+C e AutoFiltro por coluna. Os formatos valem para todos (seção 46).
  const COLK = COLS.map(([k]) => k);
  let ultFundo = "#ffff00", ultLetra = "#c00000";
  let ctrlDoc = null; // ouvintes no document/window desta tela (saem quando a tela fecha)

  function fmtEf(contrato, k) {
    const l = fmts?.get(CH(contrato)) ?? {}, c = fmts?.get(CH(contrato, k)) ?? {};
    return { fundo: c.fundo || l.fundo || null, cor: c.cor || l.cor || null, negrito: !!(c.negrito || l.negrito),
      comentario: c.comentario || null, por: c.atualizado_por, em: c.atualizado_em };
  }
  const visivel = () => new Set(visiveis.map((x) => x.r.contrato));
  const temSel = () => sel.cel.size > 0 || sel.linhas.size > 0;

  function barraHtml() {
    const sw = (cor, nome, acao) => `<button type="button" class="shp-sw" data-acao="${acao}" data-cor="${cor}" title="${esc(nome)}" aria-label="${esc(nome)}" style="background-color:${cor}"></button>`;
    const fmt = fmts ? `<span class="shp-barra-g">
        <span class="shp-split">
          <button type="button" class="btn sm shp-bb" data-acao="fundo" title="Cor de preenchimento: pinta as células ou as linhas selecionadas"><span class="shp-ico">Preencher</span><i class="shp-tira" id="shpTiraFundo" style="background-color:${ultFundo}"></i></button><button type="button" class="btn sm shp-bb shp-seta" data-menu="fundo" aria-haspopup="true" title="Escolher a cor de preenchimento">▾</button>
          <div class="shp-menu" data-menu-de="fundo" hidden><div class="shp-cores">${PALETA_FUNDO.map(([c, n]) => sw(c, n, "fundo")).join("")}</div><button type="button" class="shp-menu-item" data-acao="sem-fundo">Sem preenchimento</button></div>
        </span>
        <span class="shp-split">
          <button type="button" class="btn sm shp-bb" data-acao="letra" title="Cor da letra"><span class="shp-ico shp-ico-a">A</span><i class="shp-tira" id="shpTiraLetra" style="background-color:${ultLetra}"></i></button><button type="button" class="btn sm shp-bb shp-seta" data-menu="letra" aria-haspopup="true" title="Escolher a cor da letra">▾</button>
          <div class="shp-menu" data-menu-de="letra" hidden><div class="shp-cores">${PALETA_LETRA.map(([c, n]) => sw(c, n, "letra")).join("")}</div><button type="button" class="shp-menu-item" data-acao="letra-auto">Automática</button></div>
        </span>
        <button type="button" class="btn sm shp-bb shp-neg" data-acao="negrito" title="Negrito (Ctrl+B)">N</button>
        <button type="button" class="btn sm shp-bb" data-acao="comentario" title="Inserir ou editar o comentário da célula (Shift+F2)">Comentário</button>
        <button type="button" class="btn sm shp-bb" data-acao="limpar" title="Tira as cores e o negrito da seleção (os comentários ficam)">Limpar formatação</button>
      </span>` : "";
    return `${fmt}<span class="shp-barra-info" id="shpSelInfo"></span>
      <button type="button" class="btn sm" data-acao="limpar-filtros" id="shpLimparFiltros" hidden>Limpar filtros das colunas</button>`;
  }
  function atualizarBarra() {
    const barra = $("#shpBarra", alvo);
    if (!barra) return;
    const vis = visivel();
    const nl = [...sel.linhas].filter((c) => vis.has(c)).length;
    const nc = [...sel.cel].filter((k) => vis.has(k.split("\u0001")[0]) && !sel.linhas.has(k.split("\u0001")[0])).length;
    const partes = [nl && `${nl} ${nl === 1 ? "linha selecionada" : "linhas selecionadas"}`, nc && `${nc} ${nc === 1 ? "célula selecionada" : "células selecionadas"}`].filter(Boolean);
    $("#shpSelInfo", barra).textContent = partes.length ? partes.join(" · ")
      : "Clique numa célula para selecionar (Shift ou Ctrl para várias) ou no número da linha para a linha inteira.";
    $$(".shp-bb", barra).forEach((b) => { b.disabled = !nl && !nc; });
    const com = $('[data-acao="comentario"]', barra);
    if (com) com.disabled = !celulaAtiva();
    $("#shpLimparFiltros", barra).hidden = !colFiltro.size && !ordem;
  }
  // célula para comentar: a última clicada, se ainda estiver na tela
  function celulaAtiva() {
    if (!sel.ativa) return null;
    const [c, k] = sel.ativa.split("\u0001");
    return visivel().has(c) && k && k !== "_n" ? { contrato: c, coluna: k } : null;
  }

  // ---------------------------------------------------------------- seleção
  const posLinha = (tr) => [...tr.parentElement.children].indexOf(tr);
  const retangulo = (i1, j1, i2, j2) => {
    const s = new Set();
    for (let i = Math.min(i1, i2); i <= Math.max(i1, i2); i++)
      for (let j = Math.min(j1, j2); j <= Math.max(j1, j2); j++) if (visiveis[i]) s.add(CH(visiveis[i].r.contrato, COLK[j]));
    return s;
  };
  function selecionarCelula(i, k, e) {
    const c = visiveis[i]?.r.contrato;
    if (!c) return;
    const j = COLK.indexOf(k), soma = e.ctrlKey || e.metaKey;
    if (e.shiftKey && sel.ancora?.tipo === "c") return estenderCelulas(i, k);
    if (!soma) { sel.cel.clear(); sel.linhas.clear(); }
    const key = CH(c, k);
    const tirar = soma && sel.cel.has(key);
    sel.fixas = new Set(sel.cel);
    if (tirar) { sel.fixas.delete(key); sel.cel.delete(key); } else sel.cel.add(key);
    sel.ancora = tirar ? null : { tipo: "c", i, j };
    sel.ativa = tirar ? null : key;
  }
  function estenderCelulas(i, k) {
    if (sel.ancora?.tipo !== "c") return;
    sel.cel = new Set([...(sel.fixas ?? []), ...retangulo(sel.ancora.i, sel.ancora.j, i, COLK.indexOf(k))]);
  }
  function selecionarLinhas(i, e) {
    const c = visiveis[i]?.r.contrato;
    if (!c) return;
    const soma = e.ctrlKey || e.metaKey;
    if (e.shiftKey && sel.ancora?.tipo === "l") return estenderLinhas(i);
    if (!soma) { sel.cel.clear(); sel.linhas.clear(); }
    const tirar = soma && sel.linhas.has(c);
    sel.fixasL = new Set(sel.linhas);
    if (tirar) { sel.fixasL.delete(c); sel.linhas.delete(c); } else sel.linhas.add(c);
    sel.ancora = tirar ? null : { tipo: "l", i };
    sel.ativa = null;
  }
  function estenderLinhas(i) {
    if (sel.ancora?.tipo !== "l") return;
    const s = new Set(sel.fixasL ?? []);
    for (let x = Math.min(sel.ancora.i, i); x <= Math.max(sel.ancora.i, i); x++) if (visiveis[x]) s.add(visiveis[x].r.contrato);
    sel.linhas = s;
  }
  function limparSelecao() {
    sel.cel.clear(); sel.linhas.clear(); sel.ancora = null; sel.ativa = null;
    pintarSelecao();
  }
  function pintarSelecao() {
    for (const tr of $$("#shpTabela tbody tr[data-c]", alvo)) {
      const c = tr.dataset.c, linha = sel.linhas.has(c);
      for (const td of tr.children) {
        const k = td.dataset.k;
        if (!k) continue;
        const key = CH(c, k);
        td.classList.toggle("shp-sel", linha || (k !== "_n" && sel.cel.has(key)));
        td.classList.toggle("shp-ativa", key === sel.ativa);
      }
    }
    atualizarBarra();
  }
  // formato das linhas mexidas (sem redesenhar a tabela: os campos não perdem o foco)
  function repintar(contratos) {
    for (const c of contratos) {
      const tr = $(`#shpTabela tbody tr[data-c="${CSS.escape(c)}"]`, alvo);
      if (!tr) continue;
      for (const td of tr.children) {
        const k = td.dataset.k;
        if (!k || k === "_n") continue;
        const f = fmtEf(c, k);
        td.style.cssText = estiloFmt(f);
        td.classList.toggle("shp-fmt", !!(f.fundo || f.cor || f.negrito));
        td.classList.toggle("shp-com", !!f.comentario);
      }
    }
  }

  // ---------------------------------------------------------------- formatação
  // alvos: as linhas inteiras selecionadas (coluna "") e as células fora delas, só as da tela
  function alvosSel() {
    const vis = visivel(), l = [];
    for (const c of sel.linhas) if (vis.has(c)) l.push({ contrato: c, coluna: "" });
    for (const key of sel.cel) {
      const [c, k] = key.split("\u0001");
      if (vis.has(c) && !sel.linhas.has(c) && k !== "_n") l.push({ contrato: c, coluna: k });
    }
    return l;
  }
  const semFormatacao = () => { toast("A formatação ainda não está instalada no banco (seção 46 do schema.sql).", "erro"); };
  async function aplicarFmt(props) {
    if (!fmts) return semFormatacao();
    const alvos = alvosSel();
    if (!alvos.length) { toast("Selecione as células ou as linhas primeiro."); return; }
    const antes = new Map(), mudados = new Map();
    const mexer = (contrato, coluna, p) => {
      const key = CH(contrato, coluna);
      if (!antes.has(key)) antes.set(key, fmts.get(key) ?? null);
      const atual = mudados.get(key) ?? fmts.get(key) ?? {};
      mudados.set(key, { contrato, coluna, fundo: atual.fundo ?? null, cor: atual.cor ?? null, negrito: !!atual.negrito, comentario: atual.comentario ?? null, ...p });
    };
    for (const a of alvos) {
      mexer(a.contrato, a.coluna, props);
      // linha inteira: a cor da linha passa por cima da das células (como pintar a linha no Excel)
      if (a.coluna === "") {
        const tirar = Object.fromEntries(Object.keys(props).map((p) => [p, p === "negrito" ? false : null]));
        for (const f of fmts.values()) if (f.contrato === a.contrato && f.coluna !== "" && Object.keys(props).some((p) => f[p])) mexer(a.contrato, f.coluna, tirar);
      }
    }
    await gravarFmts(mudados, antes);
  }
  async function gravarFmts(mudados, antes) {
    const contratos = [...new Set([...mudados.values()].map((r) => r.contrato))];
    for (const [key, rec] of mudados) { if (fmtVazio(rec)) fmts.delete(key); else fmts.set(key, rec); }
    repintar(contratos);
    try {
      const salvos = await api.salvarFormatos([...mudados.values()]);
      for (const s of salvos) fmts.set(CH(s.contrato, s.coluna), s);
    } catch (e) {
      for (const [key, v] of antes) { if (v) fmts.set(key, v); else fmts.delete(key); }
      repintar(contratos);
      toast(`Não foi possível salvar a formatação: ${e.message}`, "erro");
    }
  }
  function alternarNegrito() {
    const alvos = alvosSel();
    const todos = alvos.length && alvos.every((a) => (a.coluna === "" ? !!fmts?.get(CH(a.contrato))?.negrito : fmtEf(a.contrato, a.coluna).negrito));
    return aplicarFmt({ negrito: !todos });
  }

  // ---------------------------------------------------------------- comentários
  let comEd, comBox, menuCtx, filtroPop;
  function popCorpo(id, cls) {
    document.getElementById(id)?.remove();
    const el = document.createElement("div");
    el.id = id;
    el.className = cls;
    el.hidden = true;
    el.setAttribute("data-sem-traducao", "");
    document.body.appendChild(el);
    return el;
  }
  const quando = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
  function posicionarJunto(el, ref, { largura } = {}) {
    el.hidden = false;
    el.style.maxHeight = "";
    const r = ref.getBoundingClientRect(), w = largura ?? el.offsetWidth;
    let h = el.offsetHeight;
    const x = Math.min(Math.max(8, r.left), innerWidth - w - 8);
    const baixo = innerHeight - r.bottom - 12, cima = r.top - 12;
    let y;
    if (h <= baixo) y = r.bottom + 4;
    else if (h <= cima) y = r.top - h - 4;
    else { h = Math.max(baixo, cima); el.style.maxHeight = `${h}px`; y = baixo >= cima ? r.bottom + 4 : 8; }
    el.style.left = `${x}px`;
    el.style.top = `${Math.max(8, y)}px`;
  }
  function tdDe(contrato, coluna) {
    return $(`#shpTabela tbody tr[data-c="${CSS.escape(contrato)}"] td[data-k="${coluna}"]`, alvo);
  }
  function editarComentario() {
    if (!fmts) return semFormatacao();
    const a = celulaAtiva();
    if (!a) { toast("Clique numa célula para comentar."); return; }
    const td = tdDe(a.contrato, a.coluna);
    if (!td) return;
    const f = fmts.get(CH(a.contrato, a.coluna));
    esconderComentario();
    comEd.innerHTML = `<div class="shp-ce-tit"><b>${esc(a.contrato)}</b> · ${esc(t(ROT_COL[a.coluna]))}</div>
      <textarea maxlength="2000" rows="4" placeholder="Escreva o comentário…">${esc(f?.comentario ?? "")}</textarea>
      ${f?.comentario ? `<div class="shp-ce-quem">Por ${esc(f.atualizado_por ?? "?")} em ${esc(quando(f.atualizado_em))}</div>` : ""}
      <div class="shp-ce-acoes">${f?.comentario ? `<button type="button" class="btn sm" data-ce="excluir">Excluir</button>` : ""}<span></span>
        <button type="button" class="btn sm" data-ce="cancelar">Cancelar</button><button type="button" class="btn sm btn-pri" data-ce="salvar">Salvar</button></div>`;
    comEd.dataset.alvo = CH(a.contrato, a.coluna);
    posicionarJunto(comEd, td, { largura: 300 });
    const ta = $("textarea", comEd);
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }
  async function salvarComentario(texto) {
    const [contrato, coluna] = comEd.dataset.alvo.split("\u0001");
    comEd.hidden = true;
    const key = CH(contrato, coluna), atual = fmts.get(key) ?? {};
    const novo = String(texto ?? "").trim().slice(0, 2000) || null;
    if ((atual.comentario ?? null) === novo) return;
    await gravarFmts(new Map([[key, { contrato, coluna, fundo: atual.fundo ?? null, cor: atual.cor ?? null, negrito: !!atual.negrito, comentario: novo }]]),
      new Map([[key, fmts.get(key) ?? null]]));
  }
  function mostrarComentario(td) {
    const c = td.parentElement.dataset.c, k = td.dataset.k;
    const f = fmts?.get(CH(c, k));
    if (!f?.comentario || !comEd.hidden) return;
    comBox.innerHTML = `<b>${esc(f.atualizado_por ?? "")}</b>${f.atualizado_em ? ` <small>${esc(quando(f.atualizado_em))}</small>` : ""}<p>${esc(f.comentario)}</p>`;
    posicionarJunto(comBox, td, { largura: 280 });
  }
  const esconderComentario = () => { if (comBox) comBox.hidden = true; };

  // ---------------------------------------------------------------- copiar (Ctrl+C)
  async function copiarSel() {
    const vis = visiveis.filter((x) => sel.linhas.has(x.r.contrato) || COLK.some((k) => sel.cel.has(CH(x.r.contrato, k))));
    if (!vis.length) return;
    const cols = sel.linhas.size ? COLK : COLK.filter((k) => vis.some((x) => sel.cel.has(CH(x.r.contrato, k))));
    const tsv = vis.map((x) => cols.map((k) => String(textoCol(x, k)).replace(/[\t\n\r]+/g, " ")).join("\t")).join("\n");
    try {
      await navigator.clipboard.writeText(tsv);
      toast(`Copiado: ${vis.length} ${vis.length === 1 ? "linha" : "linhas"} × ${cols.length} ${cols.length === 1 ? "coluna" : "colunas"}. Pode colar no Excel.`);
    } catch { toast("O navegador não deixou copiar.", "erro"); }
  }

  // ---------------------------------------------------------------- menu do botão direito
  function abrirMenuCtx(ev, td) {
    const c = td.parentElement.dataset.c, k = td.dataset.k;
    const temCom = !!fmts?.get(CH(c, k))?.comentario;
    const sw = (cor, nome) => `<button type="button" class="shp-sw" data-acao="fundo" data-cor="${cor}" title="${esc(nome)}" aria-label="${esc(nome)}" style="background-color:${cor}"></button>`;
    menuCtx.innerHTML = `<button type="button" class="shp-menu-item" data-acao="copiar">Copiar <kbd>Ctrl+C</kbd></button>
      ${fmts ? `${k !== "_n" ? `<button type="button" class="shp-menu-item" data-acao="comentario">${temCom ? "Editar comentário" : "Inserir comentário"} <kbd>Shift+F2</kbd></button>` : ""}
      ${temCom ? `<button type="button" class="shp-menu-item" data-acao="excluir-comentario">Excluir comentário</button>` : ""}
      <div class="shp-menu-sep"></div>
      <div class="shp-menu-rot">Preencher</div><div class="shp-cores">${PALETA_FUNDO.slice(0, 12).map(([cor, n]) => sw(cor, n)).join("")}</div>
      <button type="button" class="shp-menu-item" data-acao="sem-fundo">Sem preenchimento</button>
      <button type="button" class="shp-menu-item" data-acao="negrito">Negrito <kbd>Ctrl+B</kbd></button>
      <button type="button" class="shp-menu-item" data-acao="limpar">Limpar formatação</button>` : ""}`;
    menuCtx.hidden = false;
    const w = menuCtx.offsetWidth, h = menuCtx.offsetHeight;
    menuCtx.style.left = `${Math.min(ev.clientX, innerWidth - w - 8)}px`;
    menuCtx.style.top = `${Math.max(8, Math.min(ev.clientY, innerHeight - h - 8))}px`;
  }
  function fecharMenus(exceto) {
    $$(".shp-menu", alvo).forEach((m) => { if (m !== exceto) m.hidden = true; });
    if (menuCtx && menuCtx !== exceto) menuCtx.hidden = true;
    if (filtroPop && filtroPop !== exceto) filtroPop.hidden = true;
  }

  // ---------------------------------------------------------------- ações (barra e menu)
  function executar(acao, cor) {
    fecharMenus();
    if (acao === "copiar") return copiarSel();
    if (acao === "limpar-filtros") { colFiltro.clear(); ordem = null; return desenharTabela(); }
    if (!fmts) return semFormatacao();
    if (acao === "fundo") { if (cor) ultFundo = cor; $("#shpTiraFundo", alvo)?.style.setProperty("background-color", ultFundo); return aplicarFmt({ fundo: ultFundo }); }
    if (acao === "sem-fundo") return aplicarFmt({ fundo: null });
    if (acao === "letra") { if (cor) ultLetra = cor; $("#shpTiraLetra", alvo)?.style.setProperty("background-color", ultLetra); return aplicarFmt({ cor: ultLetra }); }
    if (acao === "letra-auto") return aplicarFmt({ cor: null });
    if (acao === "negrito") return alternarNegrito();
    if (acao === "limpar") return aplicarFmt({ fundo: null, cor: null, negrito: false });
    if (acao === "comentario") return editarComentario();
    if (acao === "excluir-comentario") {
      const a = celulaAtiva();
      if (!a) return;
      comEd.dataset.alvo = CH(a.contrato, a.coluna);
      return salvarComentario(null);
    }
  }

  // ---------------------------------------------------------------- AutoFiltro
  function abrirFiltro(btn) {
    const k = btn.dataset.filtro;
    if (!filtroPop.hidden && filtroPop.dataset.k === k) { filtroPop.hidden = true; return; }
    fecharMenus();
    const base = linhasFiltradas(k);
    const cont = new Map(), bruto = new Map();
    for (const x of base) {
      const v = String(textoCol(x, k) ?? "");
      cont.set(v, (cont.get(v) ?? 0) + 1);
      if (!bruto.has(v)) bruto.set(v, brutoCol(x, k));
    }
    const valores = [...cont.keys()].sort((a, b) => {
      if (a === "" || b === "") return a === "" ? 1 : b === "" ? -1 : 0;
      const x = bruto.get(a), y = bruto.get(b);
      return typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "pt-BR", { numeric: true, sensitivity: "base" });
    });
    const tipo = TIPO_COL[k];
    const [az, za] = tipo === "n" || tipo === "n2" ? ["do menor para o maior", "do maior para o menor"]
      : tipo === "d" || tipo === "m" ? ["do mais antigo para o mais novo", "do mais novo para o mais antigo"] : ["de A a Z", "de Z a A"];
    const f = colFiltro.get(k);
    const cores = [...new Set(base.map((x) => fmtEf(x.r.contrato, k).fundo).filter(Boolean))];
    const semCor = base.some((x) => !fmtEf(x.r.contrato, k).fundo);
    filtroPop.dataset.k = k;
    filtroPop.innerHTML = `<div class="shp-fp-tit">${esc(t(ROT_COL[k]))}</div>
      <button type="button" class="shp-menu-item ${ordem?.k === k && ordem.dir > 0 ? "on" : ""}" data-ord="1">↑ Classificar ${az}</button>
      <button type="button" class="shp-menu-item ${ordem?.k === k && ordem.dir < 0 ? "on" : ""}" data-ord="-1">↓ Classificar ${za}</button>
      ${cores.length ? `<div class="shp-menu-sep"></div><div class="shp-menu-rot">Filtrar por cor de preenchimento</div>
        <div class="shp-cores">${cores.map((c) => `<button type="button" class="shp-sw ${f?.cor === c ? "on" : ""}" data-fcor="${c}" title="${esc(NOME_COR.get(c) ?? c)}" style="background-color:${c}"></button>`).join("")}
        ${semCor ? `<button type="button" class="shp-fp-mini ${f?.cor === null ? "on" : ""}" data-fcor="">Sem preenchimento</button>` : ""}</div>` : ""}
      <div class="shp-menu-sep"></div>
      <input type="search" class="shp-fp-busca" placeholder="Pesquisar" aria-label="Pesquisar valores">
      <div class="shp-fp-lista">
        <label class="shp-fp-todos"><input type="checkbox" data-todos><span>(Selecionar tudo)</span></label>
        ${valores.map((v, i) => `<label data-i="${i}"><input type="checkbox" data-i="${i}" ${!f?.valores || f.valores.has(v) ? "checked" : ""}><span>${esc(v === "" ? "(Vazias)" : v)}</span><b>${cont.get(v)}</b></label>`).join("")}
      </div>
      <div class="shp-fp-msg" hidden>Marque pelo menos um valor.</div>
      <div class="shp-fp-acoes"><button type="button" class="btn sm" data-fp="limpar" ${f || ordem?.k === k ? "" : "disabled"}>Limpar filtro</button><span></span>
        <button type="button" class="btn sm" data-fp="cancelar">Cancelar</button><button type="button" class="btn sm btn-pri" data-fp="ok">OK</button></div>`;
    filtroPop._valores = valores;
    marcarTodos();
    posicionarJunto(filtroPop, btn.closest("th"), { largura: 300 });
    $(".shp-fp-busca", filtroPop).focus();
  }
  // "(Selecionar tudo)": marcado, desmarcado ou meio-termo, olhando só os valores à mostra
  function marcarTodos() {
    const cx = $$(".shp-fp-lista label[data-i]:not([hidden]) input", filtroPop);
    const todos = $("[data-todos]", filtroPop);
    const n = cx.filter((c) => c.checked).length;
    todos.checked = cx.length > 0 && n === cx.length;
    todos.indeterminate = n > 0 && n < cx.length;
  }
  function confirmarFiltro() {
    const k = filtroPop.dataset.k, valores = filtroPop._valores;
    const busca = $(".shp-fp-busca", filtroPop).value.trim();
    // com pesquisa, vale o que está marcado entre os valores à mostra (como no Excel)
    const marcados = $$(`.shp-fp-lista label[data-i]${busca ? ":not([hidden])" : ""} input`, filtroPop).filter((c) => c.checked).map((c) => valores[+c.dataset.i]);
    if (!marcados.length) { $(".shp-fp-msg", filtroPop).hidden = false; return; }
    const f = { ...(colFiltro.get(k) ?? {}) };
    f.valores = !busca && marcados.length === valores.length ? null : new Set(marcados);
    if (!f.valores && f.cor === undefined) colFiltro.delete(k); else colFiltro.set(k, f);
    filtroPop.hidden = true;
    desenharTabela();
  }
  function ligarFiltroPop() {
    filtroPop.addEventListener("click", (e) => {
      const k = filtroPop.dataset.k;
      const o = e.target.closest("[data-ord]");
      if (o) { const dir = +o.dataset.ord; ordem = ordem?.k === k && ordem.dir === dir ? null : { k, dir }; filtroPop.hidden = true; return desenharTabela(); }
      const c = e.target.closest("[data-fcor]");
      if (c) {
        const cor = c.dataset.fcor || null, f = { ...(colFiltro.get(k) ?? { valores: null }) };
        if (f.cor === cor) delete f.cor; else f.cor = cor;
        if (!f.valores && f.cor === undefined) colFiltro.delete(k); else colFiltro.set(k, f);
        filtroPop.hidden = true;
        return desenharTabela();
      }
      const b = e.target.closest("[data-fp]");
      if (!b) return;
      if (b.dataset.fp === "cancelar") filtroPop.hidden = true;
      else if (b.dataset.fp === "ok") confirmarFiltro();
      else if (b.dataset.fp === "limpar") { colFiltro.delete(k); if (ordem?.k === k) ordem = null; filtroPop.hidden = true; desenharTabela(); }
    });
    filtroPop.addEventListener("change", (e) => {
      if (e.target.matches("[data-todos]")) $$(".shp-fp-lista label[data-i]:not([hidden]) input", filtroPop).forEach((c) => { c.checked = e.target.checked; });
      $(".shp-fp-msg", filtroPop).hidden = true;
      marcarTodos();
    });
    filtroPop.addEventListener("input", (e) => {
      if (!e.target.matches(".shp-fp-busca")) return;
      const q = norm(e.target.value);
      $$(".shp-fp-lista label[data-i]", filtroPop).forEach((l) => { l.hidden = !!q && !norm(l.textContent).includes(q); });
      marcarTodos();
    });
    filtroPop.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); confirmarFiltro(); } });
  }

  // ---------------------------------------------------------------- ligação dos eventos
  function ligarPlanilha() {
    ctrlDoc?.abort();
    ctrlDoc = new AbortController();
    const { signal } = ctrlDoc;
    comEd = popCorpo("shpComEd", "shp-flut shp-com-ed");
    comBox = popCorpo("shpComBox", "shp-flut shp-com-box");
    menuCtx = popCorpo("shpMenuCtx", "shp-flut shp-menu-ctx");
    filtroPop = popCorpo("shpFiltroPop", "shp-flut shp-filtro-pop");
    ligarFiltroPop();
    // tela fechada (outra página): tira os ouvintes e os balões do body
    const vivo = () => {
      if (alvo.isConnected) return true;
      ctrlDoc.abort();
      [comEd, comBox, menuCtx, filtroPop].forEach((el) => el.remove());
      return false;
    };
    const tab = $("#shpTabela", alvo), barra = $("#shpBarra", alvo);
    let arrastando = null;

    tab.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || e.target.closest(".shp-fbtn")) return;
      const td = e.target.closest("tbody td[data-k]");
      if (!td) return;
      const i = posLinha(td.parentElement), k = td.dataset.k;
      const controle = e.target.closest("input, button, a, select, .shp-sub");
      if (k === "_n") selecionarLinhas(i, e);
      else selecionarCelula(i, k, e);
      if (!controle) {
        // sem selecionar texto ao arrastar; o campo que estava sendo digitado sai e salva
        e.preventDefault();
        if (document.activeElement?.matches?.(".shp-in")) document.activeElement.blur();
        arrastando = k === "_n" ? "l" : "c";
      }
      pintarSelecao();
    });
    tab.addEventListener("mouseover", (e) => {
      const td = e.target.closest("tbody td[data-k]");
      if (arrastando && td) {
        const i = posLinha(td.parentElement);
        if (arrastando === "l") estenderLinhas(i); else if (td.dataset.k !== "_n") estenderCelulas(i, td.dataset.k);
        pintarSelecao();
        return;
      }
      if (td?.classList.contains("shp-com")) mostrarComentario(td); else esconderComentario();
    });
    tab.addEventListener("mouseleave", esconderComentario);
    tab.addEventListener("click", (e) => {
      const b = e.target.closest(".shp-fbtn");
      if (b) { e.stopPropagation(); abrirFiltro(b); return; }
      if (e.target.closest('[data-acao="limpar-filtros"]')) executar("limpar-filtros");
    });
    tab.addEventListener("contextmenu", (e) => {
      const td = e.target.closest("tbody td[data-k]");
      if (!td || e.target.closest("input")) return; // no campo de digitar fica o menu do navegador (colar)
      e.preventDefault();
      const c = td.parentElement.dataset.c, k = td.dataset.k;
      const dentro = sel.linhas.has(c) || sel.cel.has(CH(c, k));
      if (!dentro) { if (k === "_n") selecionarLinhas(posLinha(td.parentElement), {}); else selecionarCelula(posLinha(td.parentElement), k, {}); }
      else if (k !== "_n") sel.ativa = CH(c, k);
      pintarSelecao();
      fecharMenus();
      abrirMenuCtx(e, td);
    });
    tab.addEventListener("scroll", () => { fecharMenus(); esconderComentario(); });

    barra.addEventListener("click", (e) => {
      const m = e.target.closest("[data-menu]");
      if (m) {
        const menu = $(`[data-menu-de="${m.dataset.menu}"]`, barra);
        const abrir = menu.hidden;
        fecharMenus();
        menu.hidden = !abrir;
        return;
      }
      const b = e.target.closest("[data-acao]");
      if (b && !b.disabled) executar(b.dataset.acao, b.dataset.cor);
    });
    // os botões da barra e do menu não tiram o foco do campo nem a seleção
    barra.addEventListener("mousedown", (e) => { if (e.target.closest("button") && !document.activeElement?.matches?.(".shp-in")) e.preventDefault(); });
    menuCtx.addEventListener("click", (e) => { const b = e.target.closest("[data-acao]"); if (b) executar(b.dataset.acao, b.dataset.cor); });

    comEd.addEventListener("click", (e) => {
      const b = e.target.closest("[data-ce]");
      if (!b) return;
      if (b.dataset.ce === "cancelar") comEd.hidden = true;
      else salvarComentario(b.dataset.ce === "excluir" ? null : $("textarea", comEd).value);
    });
    comEd.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); salvarComentario($("textarea", comEd).value); }
      if (e.key === "Escape") { e.stopPropagation(); comEd.hidden = true; }
    });

    document.addEventListener("mouseup", () => { arrastando = null; }, { signal });
    document.addEventListener("mousedown", (e) => {
      if (!vivo()) return;
      const t_ = e.target;
      if (!t_.closest?.(".shp-menu, [data-menu], #shpMenuCtx, #shpFiltroPop, .shp-fbtn")) fecharMenus();
      if (!comEd.hidden && !t_.closest?.("#shpComEd")) comEd.hidden = true;
    }, { signal });
    document.addEventListener("keydown", (e) => {
      if (!vivo()) return;
      const emCampo = e.target.closest?.("input, textarea, select, [contenteditable]");
      if (e.key === "Escape") {
        const aberto = [menuCtx, filtroPop, comEd].some((el) => !el.hidden) || $$(".shp-menu", alvo).some((m) => !m.hidden);
        if (aberto) { fecharMenus(); comEd.hidden = true; } else if (!emCampo && temSel()) limparSelecao();
        return;
      }
      if (emCampo || !temSel()) return;
      const mod = e.ctrlKey || e.metaKey, tecla = e.key.toLowerCase();
      if (mod && tecla === "b") { e.preventDefault(); executar("negrito"); }
      else if (mod && tecla === "c" && !String(getSelection?.() ?? "")) { e.preventDefault(); copiarSel(); }
      else if (e.key === "F2" && e.shiftKey) { e.preventDefault(); executar("comentario"); }
    }, { signal });
    window.addEventListener("resize", () => { if (vivo()) { fecharMenus(); esconderComentario(); comEd.hidden = true; } }, { signal });
    window.addEventListener("hashchange", () => { fecharMenus(); esconderComentario(); comEd.hidden = true; }, { signal });
    atualizarBarra();
  }

  // ---------------------------------------------------------------- Excel
  async function exportar() {
    try {
      const XLSX = await carregarXlsx();
      const uso = usoDasGuias(dados.exportacao, edicoes, ix);
      const comMud = !!mud;
      const cab = [...COLS.map(([, rot]) => t(rot)), ...(comMud ? [`${t("Changes in Digisul")} (${t(PERIODOS[filtros.mudou])})`] : [])];
      const linhas = visiveis.map(({ r }) => {
        const e = edicoes.get(r.contrato) ?? {};
        const a = analisar(r, e, ix, { hoje: dados.hoje, uso });
        const cel = COLS.map(([k, , tipo]) => {
          if (tipo === "ed") return e[CAMPO[k]] ?? "";
          if (tipo === "check") return a.avisos.map((x) => x.txt).join("; ");
          const v = r[k];
          if (v == null) return "";
          if ((tipo === "d" || tipo === "m") && ehData(v)) return new Date(v + "T12:00:00");
          return v;
        });
        return comMud ? [...cel, textoMudancas(resumo.get(r.contrato)).replace(/\n/g, "; ")] : cel;
      });
      const ws = XLSX.utils.aoa_to_sheet([cab, ...linhas], { cellDates: true, dateNF: "dd/mm/yyyy" });
      // comentários das células vão junto (como comentário do Excel); as cores não (a biblioteca não grava estilo)
      if (fmts) visiveis.forEach(({ r }, i) => COLS.forEach(([k], j) => {
        const f = fmts.get(CH(r.contrato, k));
        if (!f?.comentario) return;
        const ref = XLSX.utils.encode_cell({ r: i + 1, c: j });
        ws[ref] ??= { t: "s", v: "" };
        ws[ref].c = [{ a: f.atualizado_por ?? "Portal", t: f.comentario }];
        ws[ref].c.hidden = true;
      }));
      ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: linhas.length, c: cab.length - 1 } }) };
      ws["!cols"] = [...COLS.map(([k]) => ({ wch: { cliente: 30, qualidade: 50, obs: 30, _check: 40 }[k] ?? 14 })), ...(comMud ? [{ wch: 60 }] : [])];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Shipment");
      XLSX.writeFile(wb, `Shipment ${dados.hoje}.xlsx`);
    } catch (e) { toast(e.message, "erro"); }
  }

  // Importa GUIA / OBS / LOCAL da planilha antiga (procura a linha com "Contrato" e "GUIA")
  async function importar(file) {
    let lida;
    try {
      const XLSX = await carregarXlsx();
      // cellStyles: as cores de preenchimento vêm junto (a cor do tema já sai em RGB)
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellFormula: false, cellHTML: false, cellStyles: true });
      lida = lerPlanilha(XLSX, wb);
    } catch (e) { toast(e.message, "erro"); return; }
    const lidas = lida.linhas;
    // só os campos que a planilha tem (sem a coluna OBS ou LOCAL, o salvo fica como está)
    const mudam = lidas.filter((l) => ["guia", "obs", "local"].some((f) => f in l && (l[f] ?? null) !== (edicoes.get(l.contrato)?.[f] ?? null)));
    // cores e comentários: a planilha manda no que ela tem; o resto do formato salvo fica
    const fmtMudam = !fmts ? [] : lida.formatos.map((f) => {
      const atual = fmts.get(CH(f.contrato, f.coluna)) ?? {};
      return { contrato: f.contrato, coluna: f.coluna, fundo: f.fundo ?? atual.fundo ?? null, cor: atual.cor ?? null, negrito: !!atual.negrito, comentario: f.comentario ?? atual.comentario ?? null };
    }).filter((f) => { const a = fmts.get(CH(f.contrato, f.coluna)) ?? {}; return (a.fundo ?? null) !== f.fundo || (a.comentario ?? null) !== f.comentario; });
    if (!mudam.length && !fmtMudam.length) { toast(t("Nothing to import: the spreadsheet matches what is saved.")); return; }
    const naTela = new Set(dados.exportacao.map((r) => r.contrato));
    const fora = mudam.filter((l) => !naTela.has(l.contrato)).length;
    const temObs = "obs" in lidas[0], temLocal = "local" in lidas[0];
    const aviso = temObs && temLocal ? "{n} contracts will get the Order, Notes and Warehouse from the spreadsheet, replacing what is saved for them."
      : temObs ? "{n} contracts will get the Order and Notes from the spreadsheet, replacing what is saved for them. The spreadsheet has no Warehouse column: it stays as saved."
        : temLocal ? "{n} contracts will get the Order and Warehouse from the spreadsheet, replacing what is saved for them. The spreadsheet has no Notes column: they stay as saved."
          : "{n} contracts will get the Order from the spreadsheet, replacing what is saved for them. The spreadsheet has no Notes or Warehouse column: they stay as saved.";
    const nLinhas = fmtMudam.filter((f) => f.coluna === "" && f.fundo).length, nCel = fmtMudam.filter((f) => f.coluna !== "" && f.fundo).length;
    const nCom = fmtMudam.filter((f) => f.comentario).length;
    const cores = [nLinhas && `${fmtN(nLinhas)} ${nLinhas === 1 ? "linha pintada" : "linhas pintadas"}`, nCel && `${fmtN(nCel)} ${nCel === 1 ? "célula pintada" : "células pintadas"}`,
      nCom && `${fmtN(nCom)} ${nCom === 1 ? "comentário" : "comentários"}`].filter(Boolean).join(", ");
    const ok = await confirmar(t("Import spreadsheet"),
      `<span data-sem-traducao>Aba <b>${esc(lida.aba)}</b>.</span><br>`
        + (mudam.length ? esc(t(aviso, { n: fmtN(mudam.length) })) : "")
        + (fora ? `<br><span class="muted">${esc(t("{n} of them are not in the list to ship (already shipped or renamed in Digisul).", { n: fmtN(fora) }))}</span>` : "")
        + (cores ? `<br><span data-sem-traducao>Cores e comentários da planilha: ${esc(cores)}.</span>` : ""),
      t("Import"));
    if (!ok) return;
    try {
      for (let i = 0; i < mudam.length; i += 200) {
        const salvos = await api.salvarShipment(mudam.slice(i, i + 200));
        for (const s of salvos ?? []) edicoes.set(s.contrato, s);
      }
      for (let i = 0; i < fmtMudam.length; i += 200) {
        const salvos = await api.salvarFormatos(fmtMudam.slice(i, i + 200));
        for (const s of salvos ?? []) fmts.set(CH(s.contrato, s.coluna), s);
      }
      toast(mudam.length ? t("{n} contracts imported.", { n: fmtN(mudam.length) }) : `Cores e comentários importados: ${cores}.`);
      erroEdicao = null;
      desenhar();
    } catch (e) { toast(e.message, "erro"); }
  }

  await carregar();
}

const somarDias = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// cabeçalhos aceitos (já passados por norm: sem acento, maiúsculos)
const COL_OBS = ["OBS", "OBSERVACAO", "OBSERVACOES", "NOTES"];
const COL_LOCAL = ["LOCAL", "ARMAZEM", "WAREHOUSE"];

// cabeçalho da planilha → coluna da tela (para as cores e os comentários de cada célula)
const COL_PLANILHA = {
  CLIENTE: "cliente", CONTRATO: "contrato", REFERENCIA: "referencia", SACAS: "sacas", PESO: "peso", PADRAO: "padrao", PENEIRA: "peneira",
  GUIA: "guia", OBS: "obs", OBSERVACAO: "obs", OBSERVACOES: "obs", LOCAL: "local_ed", ARMAZEM: "local_ed",
  "PREV CARGA": "prev_carga", EMBARQUE: "embarque", SAFRAS: "safras", "LOCAL DE ESTUFAGEM": "local", CERTIFICADO: "certificador",
  DIFERENCIAL: "diferencial", "STATUS AMOSTRA": "status_amostra", "ENVIO AMOSTRA": "envio_amostra", QUALIDADE: "qualidade", OIC: "oic",
  "DEAD CAFE": "dead_cafe", DESTINO: "destino", BOOKING: "booking", ARMADOR: "armador", NAVIO: "navio", EMISSAO: "emissao", CONTAINERS: "containers",
};
// colunas do "bloco" da linha: pintadas da mesma cor = a linha inteira está pintada
const BLOCO_LINHA = ["cliente", "contrato", "referencia", "sacas", "peso", "padrao", "peneira", "guia", "obs", "local_ed"];

// cor de preenchimento da célula (#rrggbb), sem branco e sem padrão que não seja sólido
function corCelula(cel) {
  const s = cel?.s;
  if (!s || s.patternType !== "solid") return null;
  const rgb = String(s.fgColor?.rgb ?? "").slice(-6).toLowerCase();
  return /^[0-9a-f]{6}$/.test(rgb) && rgb !== "ffffff" ? `#${rgb}` : null;
}
const textoComentario = (cel) => (cel?.c ?? []).map((x) => String(x.t ?? "").trim()).filter(Boolean).join("\n").slice(0, 2000) || null;

// Aba a importar: a que estava aberta quando a planilha foi salva; senão a última aba
// visível "EXP…"; senão qualquer aba visível (as escondidas são as cópias antigas)
function abasCandidatas(wb) {
  const info = wb.Workbook?.Sheets ?? [];
  const visivel = (nome) => !(info.find((s) => s.name === nome)?.Hidden);
  const ativa = wb.SheetNames[wb.Workbook?.WBView?.[0]?.activeTab ?? wb.Workbook?.Views?.[0]?.activeTab ?? -1];
  const vis = wb.SheetNames.filter(visivel);
  return [...new Set([ativa, ...vis.filter((n) => /^EXP/i.test(n.trim())).reverse(), ...vis.reverse(), ...wb.SheetNames].filter(Boolean))];
}

// { aba, linhas: [{ contrato, guia, obs?, local? }], formatos: [{ contrato, coluna, fundo, comentario }] }
// obs e local só entram se a planilha tiver a coluna (sem ela, o que está salvo não muda).
// formatos: cor de preenchimento (linha inteira ou célula) e comentários das células.
export function lerPlanilha(XLSX, wb) {
  for (const nome of abasCandidatas(wb)) {
    const ws = wb.Sheets[nome];
    if (!ws?.["!ref"]) continue;
    const ini = XLSX.utils.decode_range(ws["!ref"]).s;
    const g = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });
    for (let i = 0; i < Math.min(g.length, 15); i++) {
      const cab = (g[i] ?? []).map(norm);
      const coluna = (nomes) => nomes.map((n) => cab.indexOf(n)).find((x) => x >= 0) ?? -1;
      const c = { contrato: cab.indexOf("CONTRATO"), guia: cab.indexOf("GUIA"), obs: coluna(COL_OBS), local: coluna(COL_LOCAL) };
      if (c.contrato < 0 || c.guia < 0) continue;
      const mapa = []; // [índice da coluna na planilha, coluna da tela]
      cab.forEach((h, j) => { const k = COL_PLANILHA[h]; if (k && !mapa.some(([, x]) => x === k)) mapa.push([j, k]); });
      const txt = (v) => { const s = v == null ? "" : String(v).trim().replace(/\s+/g, " "); return s || null; };
      const out = new Map(), formatos = new Map();
      g.slice(i + 1).forEach((l, n) => {
        const contrato = txt(l?.[c.contrato])?.toUpperCase();
        if (!contrato || !/^[A-Z]{2,5}-\d/i.test(contrato)) return;
        const linha = { contrato, guia: txt(l[c.guia])?.toUpperCase() ?? null };
        if (c.obs >= 0) linha.obs = txt(l[c.obs]);
        if (c.local >= 0) linha.local = txt(l[c.local]);
        out.set(contrato, linha);
        // cores e comentários da linha
        const r = ini.r + i + 1 + n;
        const celula = (j) => ws[XLSX.utils.encode_cell({ r, c: ini.c + j })];
        const cores = new Map(mapa.map(([j, k]) => [k, corCelula(celula(j))]));
        const bloco = BLOCO_LINHA.filter((k) => cores.has(k));
        const conta = new Map();
        for (const k of bloco) if (cores.get(k)) conta.set(cores.get(k), (conta.get(cores.get(k)) ?? 0) + 1);
        const [corLinha, qtd] = [...conta].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
        const daLinha = corLinha && qtd >= Math.ceil(bloco.length * 0.7) ? corLinha : null;
        if (daLinha) formatos.set(CH(contrato), { contrato, coluna: "", fundo: daLinha, comentario: null });
        for (const [j, k] of mapa) {
          const fundo = cores.get(k) && cores.get(k) !== daLinha ? cores.get(k) : null;
          const comentario = textoComentario(celula(j));
          if (fundo || comentario) formatos.set(CH(contrato, k), { contrato, coluna: k, fundo, comentario });
        }
      });
      if (out.size) return { aba: nome, linhas: [...out.values()], formatos: [...formatos.values()] };
    }
  }
  throw new Error(t("No sheet with the Contrato and GUIA columns was found in this file."));
}
