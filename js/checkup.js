// MTM check-up: página nativa do portal (card portal:checkup-mtm, categoria Utilities).
//
// Antes de montar a MTM, aponta os possíveis erros de lançamento no Digisul dos contratos
// em aberto (e dos embarcados nos últimos 120 dias) de compra (BRC), venda interna (BRV) e
// exportação (BRAS/CON). Lê ao vivo pelo brascof-api (/api/checkup-mtm): corrigiu no Digisul,
// clicou em "Update now", o alerta some. Só alerta — nada é gravado no Digisul.
//
// Regras (combinadas com a área / reuniões com o Rodrigo, dez/2026):
//  - Quebra: consumo/grinders na peneira → % Quebra = soma deles; não é bica e é consumo → 100%.
//  - Bica: Bica Corrida = Não → uma peneira só a 100%; Sim → mais de uma peneira.
//  - Diff FOB (compra arábica): um diferencial FOB por classe da peneira (GTLB, MTGB, MOKA, GRINDER, LG).
//  - Fixação: tudo amarrado à Qtd. Fixada (com sacas fixadas → valor fixado/HEDGE, final, lotes e data;
//    sem → em branco), status coerente, contrato a fixar com diferencial e mês.
//  - Divisão: filho (A/B, -1/-2, \A) comparado com o contrato-pai (que o Digisul mantém) ou com os irmãos.
//  - Valores: cálculo inverso nas compras a preço fixo (R$/saca ÷ dólar ÷ 1,3228 − hedge = diferencial),
//    Londres em US$/t (tem que ser c/lb: ÷ 22,0462), hedge/dólar com vírgula no lugar errado.
import { esc, $, $$, icon, toast, tempoRelativo, dataBR, cabecalho as cabecalhoPagina } from "./ui.js";
import { fmtN, fmtData, ligarSegmentos } from "./position.js";
import { serialIso, hojeSP } from "./position-calc.js";

export const ehPainelCheckup = (link) => link === "portal:checkup-mtm";

const TIPOS = {
  BRC: { rot: "Purchases (BRC)", parceiro: "Fornecedor", rotParceiro: "Seller", sacas: "Sacas Total", aberto: "A Entregar BC",
    valor: "Valor Fixado", final: "Valor Final", data: "Data Fixação", afixar: "Qtd, a Fixar", lotesAFixar: "Lotes a Fixar",
    mes: "Mês Bolsa", qfix: "Qtd. Fixada", lotesFix: "Lotes Fixado" },
  BRV: { rot: "Domestic sales (BRV)", parceiro: "Cliente", rotParceiro: "Customer", sacas: "Sacas Total", aberto: "A Entregar(Sc)",
    valor: "Valor Fixado", final: "Valor Final", data: "Data Fixação", afixar: "Qtd, a Fixar", lotesAFixar: "Lotes a Fixar",
    mes: "Fixar Mês", qfix: "Qtd. Fixada", lotesFix: "Lotes Fixado" },
  BRAS: { rot: "Exports (BRAS)", parceiro: "Importador", rotParceiro: "Importer", sacas: "Sacas", aberto: "Saldo (sc)",
    valor: "Vlr. Fixado", final: "Vlr. Final", data: "Fixação", afixar: "Qtd. a Fixar (sc)", lotesAFixar: "Lotes a Fixar",
    mes: "Fixar Mês", qfix: "Qtd. Fixada (sc)", lotesFix: "Lotes Fixado" },
};
const CAMPOS = {
  BRC: { fix: ["Fixação", "Status Fixação", "Data Fixação", "Valor Fixado", "Dólar", "Diferencial", "Mês Bolsa"],
    outros: ["Peneira", "% Quebra", "Bica Corrida", "Padrão", "Dif. Bica", "Dif. Fob GTLB", "Dif. Fob MTGB", "Dif. Fob MOKA", "Dif. Fob GRINDER", "Dif. Fob LG", "Certificador"] },
  BRV: { fix: ["Fixação", "Status Fixação", "Data Fixação", "Valor Fixado", "Valor Final", "Dólar", "Diferencial", "Fixar Mês"],
    outros: ["Padrão", "Peneira", "% Quebra"] },
  BRAS: { fix: ["Status Fixação", "Fixação", "Vlr. Fixado", "Vlr. Final", "Diferencial", "Fixar Mês", "Comissão US$Cts/Lb"],
    outros: ["Padrão", "Peneira", "Certificação", "Incoterm"] },
};
const ZERO_VAZIO = new Set(["Valor Fixado", "Vlr. Fixado", "Valor Final", "Vlr. Final", "Dólar", "Data Fixação", "Fixação"]);
const DATAS = new Set(["Data Fixação", "Mês Bolsa", "Fixar Mês"]);
const COL_FOB = { GTLB: "Dif. Fob GTLB", MTGB: "Dif. Fob MTGB", MOKA: "Dif. Fob MOKA", GRINDER: "Dif. Fob GRINDER", LG: "Dif. Fob LG" };
const FATOR = 1.3228, LIBRA_TON = 22.0462;
// hoje (São Paulo) como data serial do Excel, como as datas do Position
const HOJE = (Date.parse(`${hojeSP()}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 864e5;

// duas visões: erro de lançamento (quem lança confere) x operação do dia a dia (baixa de entrega, vencimento)
const VISOES = {
  lanc: { rot: "Data entry", dica: "Typing errors to check right after the contract is entered" },
  ops: { rot: "Deliveries & due dates", dica: "Day-to-day follow-up: deliveries not recorded, due dates passed (quality / logistics)" },
};
const CATS_OPS = new Set(["Delivery", "Due date"]);
// data do lançamento: inclusão (exportação) ou emissão do contrato
const dataLanc = (r) => Math.floor(N(r["Data de Inclusão"]) || N(r["Emissão"]) || 0);

// Arábica x Conilon (robusta) pelo campo Espécie do Digisul
const especie = (r) => { const e = chaveCampo(r["Espécie"] ?? ""); return /CONIL|ROBUST/.test(e) ? "CON" : /ARAB/.test(e) ? "AR" : null; };

const estado = { tipo: "BRC", visao: "lanc", hoje: false, especie: null, verOk: false, busca: "", cat: null, soProblema: true, ord: null, desc: false };

// ---------------------------------------------------------------- utilidades
const N = (v) => { if (v == null || v === "") return null; const n = typeof v === "number" ? v : Number(String(v).replace(",", ".")); return Number.isFinite(n) ? n : null; };
const vazio = (v) => { const n = N(v); return n == null || n === 0; };
const nome = (k) => String(k ?? "").replace(/\\\\/g, "\\");
const familia = (k) => String(k ?? "").trim().toUpperCase().replace(/\\+/g, "").replace(/^(.+\/\d{2})(?:-\d{1,3}|-?[A-Z]{1,2}\d{0,2})$/, "$1");
const dt = (v) => { const n = N(v); return n && n > 20000 ? fmtData(serialIso(n)) : "—"; };
const f2 = (v, d = 2) => (N(v) == null ? "—" : N(v).toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d }));
const chaveCampo = (k) => String(k).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
// campo bruto do Digisul (em r._x) pelo nome normalizado: o primeiro teste que achar
function bruto(r, ...testes) {
  const x = r._x || {};
  for (const t of testes) for (const k of Object.keys(x)) if (t(chaveCampo(k))) return x[k];
  return null;
}

// pai de um filho: tira o último pedaço do sufixo (BRC-0008/25B2 → BRC-0008/25B → BRC-0008/25)
function pais(k) {
  const m = /^(.+\/\d{2})(.+)$/.exec(String(k ?? "").trim());
  if (!m) return [];
  let [, base, suf] = m;
  if (/^-\d+$/.test(suf) || /^\\+[A-Z]\d*$/.test(suf) || /^\\+-\d+$/.test(suf)) return [base];
  const l = [];
  while (suf.length > 1) { suf = suf.slice(0, -1); if (!/\\$/.test(suf)) l.push(base + suf); }
  return [...l, base];
}

// "17/18-15.00%,13/16-70.00%,CONSUMO 800DEF-3.00%" → [{nome, pct}]
function peneiras(txt) {
  return String(txt ?? "").split(",").map((p) => p.trim()).filter(Boolean).map((p) => {
    const m = /^(.*?)-\s*(\d+(?:[.,]\d+)?)\s*%$/.exec(p);
    return m ? { nome: m[1].trim(), pct: Number(m[2].replace(",", ".")) } : { nome: p, pct: null };
  });
}
function classeFob(n) {
  n = String(n).toUpperCase();
  if (/CONSUMO|DEF|CATADO|ESCOLHA|FUNDO|BROCA|PVA|RESIDUO/.test(n)) return "LG";
  if (/GRINDER/.test(n)) return "GRINDER";
  if (/MOKA|MOCA/.test(n)) return "MOKA";
  if (/^1[78](\/1[89])?\b|^17 ?UP|^18/.test(n)) return "GTLB";
  if (/^1[2-6]/.test(n)) return "MTGB";
  return null;
}

// Completa a linha com o que o Position não mapeia (vem bruto do Digisul em _x)
function completar(tipo, r) {
  if (tipo === "BRC") {
    r["Valor Fixado"] ??= N(bruto(r, (k) => k === "VALORFIXADO", (k) => k === "VLRFIXADO"));
    r["Dólar"] ??= N(bruto(r, (k) => k === "DOLAR"));
    r["Valor Final"] ??= N(bruto(r, (k) => k === "VALORFINAL", (k) => k === "VLRFINAL", (k) => k === "VALORFINALCTSLB"));
    r["Dif. Bica"] ??= N(bruto(r, (k) => k === "DIFBICA", (k) => k === "DIFERENCIALBICA"));
    // o Position zera o A Entregar quando a entrega foi por lote; aqui vale o que o Digisul mostra
    if (N(r._x?.A_Entregar_BC) != null) r["A Entregar BC"] = N(r._x.A_Entregar_BC);
    r["Média (R$)"] ??= N(bruto(r, (k) => k === "MEDIAREAIS", (k) => k === "MEDIAFINALREAIS"));
    const fob = r._difFob || {};
    for (const [c, col] of Object.entries(COL_FOB)) {
      if (r[col] != null) continue;
      const v = fob[c] ?? bruto(r, (k) => k === `DIFFOB${c}`, (k) => k === `DIF${c}`, (k) => k === `DIFERENCIAL${c}`,
        ...(c === "GTLB" ? [(k) => k === "DIFFOBLTGB", (k) => k === "DIFLTGB", (k) => k === "DIFERENCIALLTGB"] : []));
      r[col] = N(v);
    }
  } else if (tipo === "BRV") {
    // a consulta de vendas internas traz os valores de bolsa divididos por 100 (o Position mostra ×100)
    if (r["Valor Final"] == null) { const v = N(bruto(r, (k) => k === "VALORFINAL", (k) => k === "VLRFINAL")); r["Valor Final"] = v == null ? null : v * 100; }
    r["Dólar"] ??= N(bruto(r, (k) => k === "DOLAR"));
  }
  return r;
}

// ---------------------------------------------------------------- regras
function igual(x, y) {
  const nx = N(x), ny = N(y);
  if (nx != null && ny != null) return Math.abs(nx - ny) < 0.005;
  return String(x ?? "").trim().toUpperCase() === String(y ?? "").trim().toUpperCase();
}
const vazioCampo = (c, v) => v == null || v === "" || (ZERO_VAZIO.has(c) && N(v) === 0);
const mostra = (c, v) => (v == null || v === "" ? "(blank)" : DATAS.has(c) || (c === "Fixação" && N(v) > 20000) ? dt(v) : N(v) != null ? f2(v) : String(v));
const ehFixado = (tipo, r) => r["Status Fixação"] === "Totalmente Fixado" || (tipo !== "BRAS" && r["Fixação"] === "Fixado")
  || (tipo === "BRAS" && !vazio(r["Vlr. Fixado"]) && !(N(r["Qtd. a Fixar (sc)"]) > 0.5));

function compararComPai(tipo, r, porContrato) {
  for (const pai of pais(r.Contrato)) {
    const pv = porContrato.get(pai);
    if (!pv) continue;
    const paiFix = ehFixado(tipo, pv), filhoFix = ehFixado(tipo, r);
    const sumiu = [], mudou = []; let grave = false;
    for (const grupo of ["fix", "outros"]) {
      for (const c of CAMPOS[tipo][grupo]) {
        if (!paiFix && filhoFix && ["Status Fixação", "Fixação", "Data Fixação", "Valor Fixado", "Vlr. Fixado", "Valor Final", "Vlr. Final", "Dólar"].includes(c)) continue;
        const vp = pv[c], vf = r[c];
        if (vazioCampo(c, vp)) continue;
        if (vazioCampo(c, vf)) { sumiu.push(`${c} (parent: ${mostra(c, vp)})`); if (grupo === "fix") grave = true; }
        else if (!igual(vp, vf)) { mudou.push(`${c} (${mostra(c, vp)} → ${mostra(c, vf)})`); if (grupo === "fix" && paiFix) grave = true; }
      }
    }
    if (!sumiu.length && !mudou.length) return { pai };
    const partes = [sumiu.length ? "missing " + sumiu.join("; ") : "", mudou.length ? "changed " + mudou.join("; ") : ""].filter(Boolean);
    return { pai, s: grave ? "erro" : "aviso", m: `Split from ${nome(pai)}${paiFix ? ", which was FIXED" : ""}: ${partes.join(" · ")}` };
  }
  // sem o pai: compara a fixação com os irmãos
  const f = familia(r.Contrato);
  const irmaos = [...porContrato.values()].filter((x) => x.Contrato !== r.Contrato && familia(x.Contrato) === f && !pais(r.Contrato).includes(x.Contrato));
  if (!irmaos.length) return {};
  const sumiu = [], mudou = []; let grave = false;
  for (const c of CAMPOS[tipo].fix) {
    if (["Status Fixação", "Fixação", "Data Fixação"].includes(c)) continue;
    for (const i of irmaos) {
      const vi = i[c];
      if (vazioCampo(c, vi)) continue;
      if (vazioCampo(c, r[c])) { sumiu.push(`${c} (${nome(i.Contrato)}: ${mostra(c, vi)})`); if (ehFixado(tipo, i)) grave = true; break; }
      if (!igual(vi, r[c]) && ["Diferencial", "Comissão US$Cts/Lb"].includes(c)) { mudou.push(`${c} (${nome(i.Contrato)} has ${mostra(c, vi)}, this one ${mostra(c, r[c])})`); break; }
    }
  }
  if (!sumiu.length && !mudou.length) return {};
  const partes = [sumiu.length ? "blank " + sumiu.join("; ") : "", mudou.length ? "different " + mudou.join("; ") : ""].filter(Boolean);
  return { s: grave ? "erro" : "aviso", m: `Split contract (compared with its siblings): ${partes.join(" · ")}` };
}

function verificar(tipo, r, porContrato, statusFam) {
  const d = TIPOS[tipo], p = [];
  const add = (s, c, m) => p.push({ s, c, m });
  const status = String(r["Status Fixação"] ?? ""), tipoPreco = String(r["Fixação"] ?? "");
  const fixado = status === "Totalmente Fixado" || (tipo !== "BRAS" && tipoPreco === "Fixado");
  const pendente = /Pendente/.test(status);
  const vlr = r[d.valor], fin = r[d.final];
  const nVlr = tipo === "BRAS" ? "Vlr. Fixado (HEDGE)" : "Valor Fixado", nFin = tipo === "BRAS" ? "Vlr. Final (Final Price)" : "Valor Final";
  const qf = N(r[d.qfix]) ?? 0, qa = N(r[d.afixar]) ?? 0, sac = N(r[d.sacas]), lf = N(r[d.lotesFix]);

  // ---- fixação, amarrada à Qtd. Fixada
  if (qf > 0.5) {
    if (vazio(vlr)) {
      if (tipo !== "BRAS" && tipoPreco === "Fixado" && !status) add("aviso", "Fixation", `Fixed price (${fmtN(qf)} bags) without the exchange Valor Fixado — check if it was needed`);
      else add("erro", "Fixation", `Qtd. Fixada = ${fmtN(qf)} bags, but ${nVlr} is blank`);
    }
    if (r._temFinal && vazio(fin)) add("erro", "Fixation", `Qtd. Fixada = ${fmtN(qf)} bags, but ${nFin} is blank`);
    if ((lf == null || lf < 0.01) && N(r["Qtd. Lotes"]) > 0.01) add("erro", "Fixation", `Qtd. Fixada = ${fmtN(qf)} bags, but Lotes Fixado is zero`);
    if (/Pendente/.test(status) && qa < 0.5) add("erro", "Fixation", `Qtd. Fixada is the whole contract (${fmtN(qf)} bags), but the status is Pendente de Fixação`);
    else if (pendente && qa >= 0.5) add("aviso", "Fixation", `Partly fixed (${fmtN(qf)} bags fixed, ${fmtN(qa)} to fix) — check the fixed value and the status`);
    if (tipo === "BRAS" && !vazio(vlr) && !vazio(fin) && qa < 0.5) {
      // o Digisul calcula o final como HEDGE + Diferencial (a comissão fica fora); aceita também com Dif. + Comis.
      const esperado = N(vlr) + (N(r.Diferencial) ?? 0), comComis = N(vlr) + (N(r["Dif. + Comis."]) ?? 0);
      if (Math.abs(esperado - N(fin)) > 0.011 && Math.abs(comComis - N(fin)) > 0.011) add("aviso", "Fixation", `${nFin} = ${f2(fin)}, but ${nVlr} + Diferencial gives ${f2(esperado)}`);
    }
  } else {
    if (!vazio(vlr)) add("erro", "Fixation", `Qtd. Fixada is blank, but ${nVlr} is filled (${f2(vlr)})`);
    if (tipo === "BRAS" && !vazio(fin)) add("erro", "Fixation", `Qtd. Fixada is blank, but ${nFin} is filled (${f2(fin)})`);
    if (status === "Totalmente Fixado" || (tipo !== "BRAS" && tipoPreco === "Fixado")) add("erro", "Fixation", `Marked as ${status || "fixed price"}, but Qtd. Fixada is blank`);
    if (lf > 0.01) add("erro", "Fixation", `Lotes Fixado = ${f2(lf)} without Qtd. Fixada`);
  }
  if (sac != null && Math.abs(qf + qa - sac) > 1) add("aviso", "Fixation", `Qtd. Fixada (${fmtN(qf)}) + Qtd. a Fixar (${fmtN(qa)}) does not match the contract bags (${fmtN(sac)})`);
  if (status === "Totalmente Fixado" && qa > 0.5) add("erro", "Fixation", `Totalmente Fixado, but ${fmtN(qa)} bags are still to fix`);
  if (fixado && vazio(r[d.data])) add("aviso", "Fixation", "Fixed without a fixation date");
  if (pendente && !vazio(r[d.data]) && tipo !== "BRAS") add("aviso", "Fixation", `Pending fixation, but it has a fixation date (${dt(r[d.data])})`);
  if (status === "Totalmente Fixado" && N(r[d.lotesAFixar]) > 0.01) add("erro", "Fixation", `Totalmente Fixado, but ${f2(r[d.lotesAFixar])} lots are still to fix`);
  if (pendente && vazio(r[d.lotesAFixar]) && vazio(r[d.afixar])) add("erro", "Fixation", "Pending fixation, but lots/bags to fix are zero");
  if ((pendente || tipoPreco === "A Fixar") && N(r.Diferencial) == null) add("erro", "Fixation", "Contract to fix without a Diferencial");
  else if ((pendente || tipoPreco === "A Fixar") && N(r.Diferencial) === 0) add("aviso", "Fixation", "Contract to fix with Diferencial zero — check it was not left out");
  if (pendente && vazio(r[d.mes])) add("aviso", "Fixation", "Pending fixation without the exchange month");
  // irmão fixado e este não
  const fam = statusFam.get(familia(r.Contrato)) ?? [];
  if (pendente && fam.length > 1) {
    const fx = fam.filter((x) => x.Contrato !== r.Contrato && x["Status Fixação"] === "Totalmente Fixado").map((x) => nome(x.Contrato));
    if (fx.length) add("aviso", "Split", `Split contract: ${fx.join(", ")} is fixed and this one is not — check the fixation was carried over`);
  }
  const div = compararComPai(tipo, r, porContrato);
  if (div.s) add(div.s, "Split", div.m);

  // ---- peneira / quebra / bica / diffs FOB (compras)
  if (tipo === "BRC") {
    const pen = peneiras(r.Peneira), bica = String(r["Bica Corrida"] ?? ""), q = N(r["% Quebra"]) ?? 0;
    const semPct = pen.filter((x) => x.pct == null), comPct = pen.filter((x) => x.pct != null && x.pct > 0);
    const soma = comPct.reduce((s, x) => s + x.pct, 0);
    if (!r.Peneira) add("erro", "Screen", "Peneira is blank");
    else if (semPct.length) add("aviso", "Screen", `Screen without a percentage: ${semPct.map((x) => x.nome).join(", ")}`);
    if (comPct.length && Math.abs(soma - 100) > 0.01) add("erro", "Screen", `Screen percentages add up to ${f2(soma)}% (should be 100%)`);
    const consumo = comPct.filter((x) => ["LG", "GRINDER"].includes(classeFob(x.nome))).reduce((s, x) => s + x.pct, 0);
    if (bica === "Não") {
      if (comPct.length > 1) add("erro", "Bica", `Bica Corrida = Não, but it has ${comPct.length} screens (${r.Peneira}) — should be one screen at 100% (or it is a bica)`);
      else if (comPct.length === 1 && Math.abs(comPct[0].pct - 100) > 0.01) add("erro", "Bica", `Bica Corrida = Não, but the screen is at ${f2(comPct[0].pct)}% (should be 100%)`);
    } else if (bica === "Sim") {
      if (comPct.length <= 1) add("erro", "Bica", `Bica Corrida = Sim, but it has only one screen (${r.Peneira})`);
    } else add("erro", "Bica", "Bica Corrida is blank");
    if (consumo > 0 && q === 0) add("erro", "Breakage", `Low grade in the screen (${fmtN(consumo)}%), but % Quebra is blank`);
    else if (consumo > 0 && Math.abs(q - consumo) > 0.01) add("erro", "Breakage", `% Quebra = ${fmtN(q)}%, but the low grade in the screen is ${fmtN(consumo)}%`);
    else if (consumo === 0 && q > 0 && comPct.length) add("erro", "Breakage", `% Quebra = ${fmtN(q)}%, but the screen has no low grade`);
    if (bica === "Não" && consumo > 0 && q !== 100 && comPct.length === 1) add("erro", "Breakage", `Not a bica and it is low grade: % Quebra must be 100% (it is ${fmtN(q)}%)`);
    const p1718 = comPct.filter((x) => /^17\/18/.test(x.nome)).reduce((s, x) => s + x.pct, 0), c1718 = N(r["% 17/18"]) ?? 0;
    if (Math.abs(p1718 - c1718) > 0.01) add("aviso", "Screen", `% 17/18 = ${fmtN(c1718)}%, but the screen has ${fmtN(p1718)}% of 17/18`);
    if (/CATAD/i.test(r.Peneira ?? "")) add("aviso", "Screen", "Low grade entered as CATADO — the agreed standard is CONSUMO 800 DEFEITOS");

    if (/AR/i.test(r["Espécie"] ?? "") && r._temFob) {
      const dif = N(r.Diferencial), classes = {};
      for (const x of comPct) { const c = classeFob(x.nome); if (c) classes[c] = (classes[c] ?? 0) + x.pct; }
      for (const c of Object.keys(classes)) if (N(r[COL_FOB[c]]) == null) add("erro", "Diff FOB", `${COL_FOB[c]} is blank (the screen has ${fmtN(classes[c])}% of ${c})`);
      for (const [c, col] of Object.entries(COL_FOB)) if (!classes[c] && N(r[col]) != null) add("aviso", "Diff FOB", `${col} is filled (${f2(r[col])}), but the screen has no ${c}`);
      const ks = Object.keys(classes);
      if (comPct.length === 1 && ks.length === 1 && dif != null) {
        const v = N(r[COL_FOB[ks[0]]]);
        if (v != null && Math.abs(v + dif) < 0.005 && Math.abs(dif) > 0.005) add("erro", "Diff FOB", `${COL_FOB[ks[0]]} = ${f2(v)} with the sign flipped (contract diferencial ${f2(dif)})`);
        else if (v != null && Math.abs(v - dif) > 0.005) add("aviso", "Diff FOB", `${COL_FOB[ks[0]]} = ${f2(v)} differs from the contract diferencial (${f2(dif)}) — typo?`);
      }
      const db = N(r["Dif. Bica"]);
      if (db != null && dif != null && Math.abs(db - dif) > 0.005) add("aviso", "Diff FOB", `Dif. Bica = ${f2(db)} differs from the contract diferencial (${f2(dif)})`);
    }
  }

  // ---- valores: unidade, vírgula, cálculo inverso
  const bolsa = String(r.Bolsa ?? "").trim().toUpperCase(), vf = N(vlr);
  if (vf != null && vf > 0) {
    if (bolsa === "LONDRES" && vf >= 600 && vf < 10000) add("erro", "Values", `${nVlr} for London = ${f2(vf)} looks like US$/t — in c/lb it would be ${f2(vf / LIBRA_TON)} (÷ 22.0462)`);
    else if (bolsa === "NY" && vf >= 10000) add("aviso", "Values", `${nVlr} for NY = ${f2(vf)} looks ×100 (would be ${f2(vf / 100)}) — check the Digisul report or a typo`);
    else if (bolsa === "NY" && (vf < 100 || vf > 600)) add("aviso", "Values", `${nVlr} for NY = ${f2(vf)} is out of range (100–600 c/lb) — decimal point in the wrong place?`);
  }
  if (tipo !== "BRAS") {
    const dol = N(r["Dólar"]);
    if (dol != null && dol > 0 && (dol < 3.5 || dol > 8)) add("erro", "Values", `Dólar = ${f2(dol, 4)} is out of range — decimal point in the wrong place?`);
  }
  if (tipo === "BRC" && tipoPreco === "Fixado" && bolsa === "NY") {
    const base = N(r["Média (R$)"]) || N(r["Média Final (R$)"]), dol = N(r["Dólar"]), dif = N(r.Diferencial);
    if (base > 0 && dol >= 3.5 && dol <= 8 && vf >= 100 && vf <= 600 && dif != null) {
      // o R$/saca do Digisul ora já vem com o 1% (c/ICMS do Position), ora sem: vale o mais próximo
      const [preco, calc] = [base, base * 1.01].map((p) => [p, p / dol / FATOR - vf])
        .sort((a, b) => Math.abs(a[1] - dif) - Math.abs(b[1] - dif))[0];
      const gap = Math.abs(calc - dif);
      const txt = `Inverse calculation: R$ ${f2(preco)} ÷ dollar ${f2(dol, 4)} ÷ 1.3228 − hedge ${f2(vf)} = ${f2(calc)}, but the Diferencial entered is ${f2(dif)}`;
      if (gap > 5) add("erro", "Values", txt); else if (gap > 1) add("aviso", "Values", txt);
    }
  }

  // ---- entregas e vencimento (operação do dia a dia: baixa de entrega pela qualidade/logística)
  if (tipo === "BRC") {
    const x = r._x || {};
    const tot = N(x.Sacas_Total_BC) ?? N(r["Sacas Total"]);
    const aEnt = N(x.A_Entregar_BC) ?? N(r["A Entregar BC"]) ?? 0;
    const entSc = Math.max(N(x.Entregue_sc) ?? 0, N(x.Entregue_BC_sc) ?? 0);
    // entrega lançada como lote na filial: o Digisul não soma no "Entregue" do contrato
    const porLote = x.Filial_do_Lote ? (N(x.Entrega_no_Periodo_sc) ?? 0) : 0;
    const entregue = Math.max(entSc, porLote), dev = N(x.Devoluoes_sc) ?? 0;
    if (tot > 0 && aEnt >= 1 && entregue >= 1 && entregue + aEnt - dev > tot + 1) {
      add("erro", "Delivery", `Contract of ${fmtN(tot)} bags: ${fmtN(entregue)} already delivered${porLote > entSc ? ` by lot${x.Entrega ? ` (${x.Entrega})` : ""}` : ""}, but Digisul still shows ${fmtN(aEnt)} to deliver — delivery not recorded on the contract?`);
    }
    const venc = N(r.Vencimento), lib = String(x.Data_Liberacao_do_Pagamento ?? "").slice(0, 10);
    if (venc && venc < HOJE && aEnt >= 5) {
      add(lib ? "erro" : "aviso", "Due date", `Payment due ${dt(venc)} has passed${lib ? ` (payment released ${fmtData(lib)})` : ""}, but ${fmtN(aEnt)} bags are still to deliver`);
    }
  }

  // ---- cadastro
  if (!(N(r[d.sacas]) > 0)) add("erro", "Register", "Bags zero or negative");
  if (!r["Padrão"]) add("erro", "Register", "Padrão is blank");
  if (tipo !== "BRC" && !r.Peneira) add("aviso", "Register", "Peneira is blank");
  if (!r["Espécie"]) add("aviso", "Register", "Espécie is blank");
  return { p, pai: div.pai ?? null };
}

function analisar(dados) {
  const out = {};
  for (const tipo of Object.keys(TIPOS)) {
    const linhas = (dados[tipo] ?? []).map((r) => completar(tipo, { ...r }));
    if (tipo === "BRC") {
      // as colunas de Diff FOB só são conferidas se o Digisul as trouxer para algum contrato
      const temFob = linhas.some((r) => Object.values(COL_FOB).some((c) => r[c] != null));
      linhas.forEach((r) => { r._temFob = temFob; });
    }
    // Valor Final só é cobrado se o Digisul o trouxer preenchido em algum contrato deste tipo
    const temFinal = linhas.some((r) => !vazio(r[TIPOS[tipo].final]));
    linhas.forEach((r) => { r._temFinal = temFinal; });
    const porContrato = new Map(linhas.map((r) => [r.Contrato, r]));
    const statusFam = new Map();
    for (const r of linhas) if (r._aberto) { const f = familia(r.Contrato); statusFam.set(f, [...(statusFam.get(f) ?? []), r]); }
    out[tipo] = linhas.filter((r) => r._aberto).map((r) => {
      const { p, pai } = verificar(tipo, r, porContrato, statusFam);
      const embarcado = tipo !== "BRC" && !(N(r[TIPOS[tipo].aberto]) > (tipo === "BRV" ? 1 : 0.5)) && N(r["Data Saída"]) ? r["Data Saída"] : null;
      return { r, p, pai, embarcado, nivel: p.some((x) => x.s === "erro") ? 2 : p.length ? 1 : 0 };
    });
  }
  return out;
}

// ---------------------------------------------------------------- tela
export async function renderCheckup(link, alvo, ctx) {
  alvo.innerHTML = `<div class="pos-carregando"><span class="spinner"></span> Reading open contracts from Digisul…</div>`;
  let dados, res, oks = null;
  const carregar = async (fresco = false) => {
    [dados, oks] = await Promise.all([ctx.api.checkupMtm(fresco), ctx.api.checkupOks?.().catch(() => null) ?? null]);
    res = analisar(dados);
  };
  // apontamento aceito ("OK, ciente"): a chave leva o texto, então se o valor mudar volta a aparecer
  const chaveOk = (tipo, contrato, y) => `${tipo}|${contrato}|${y.c}|${y.m}`;
  let botoesOk = [];
  try { await carregar(); } catch (e) {
    alvo.innerHTML = `<div class="vazio">${icon("alert")}<h3>The MTM check-up is not available</h3><p>${esc(e.message)}</p>
      <button class="btn" id="ckTentar">${icon("refresh")}<span>Try again</span></button></div>`;
    $("#ckTentar", alvo)?.addEventListener("click", () => renderCheckup(link, alvo, ctx));
    return;
  }

  const desenhar = () => {
    const d = TIPOS[estado.tipo];
    // só os apontamentos da visão escolhida (e, se marcado, só os contratos lançados hoje)
    const filtrar = (lst, visao = estado.visao, tipo = estado.tipo) => lst.map((x) => {
      const daVisao = x.p.filter((y) => (visao === "ops") === CATS_OPS.has(y.c));
      const aceito = (y) => oks?.has(chaveOk(tipo, x.r.Contrato, y));
      const p = daVisao.filter((y) => !aceito(y)), ok = daVisao.filter(aceito);
      return { ...x, p, ok, nivel: p.some((y) => y.s === "erro") ? 2 : p.length ? 1 : 0 };
    }).filter((x) => (!estado.hoje || dataLanc(x.r) === HOJE) && (!estado.especie || especie(x.r) === estado.especie));
    const todos = filtrar(res[estado.tipo]);
    const nAceitos = todos.reduce((s, x) => s + x.ok.length, 0);
    const erros = todos.filter((x) => x.nivel === 2).length, avisos = todos.filter((x) => x.nivel === 1).length;
    const emb = todos.filter((x) => x.embarcado).length;
    const cats = {};
    for (const x of todos) for (const c of new Set(x.p.map((y) => y.c))) cats[c] = (cats[c] ?? 0) + 1;
    const t = estado.busca.trim().toLowerCase();
    let lista = todos.filter((x) => (!estado.soProblema || x.p.length || (estado.verOk && x.ok.length))
      && (!estado.cat || x.p.some((y) => y.c === estado.cat))
      && (!t || [x.r.Contrato, x.r[d.parceiro], x.r["Padrão"], x.r.Peneira, ...x.p.map((y) => y.m)].some((v) => String(v ?? "").toLowerCase().includes(t))));
    const col = (k) => ({ contrato: (x) => nome(x.r.Contrato), parceiro: (x) => x.r[d.parceiro] ?? "", sacas: (x) => N(x.r[d.sacas]) ?? 0,
      aberto: (x) => N(x.r[d.aberto]) ?? 0, nivel: (x) => x.nivel * 1000 + x.p.length })[k];
    if (estado.ord) { const f = col(estado.ord); lista = [...lista].sort((a, b) => (f(a) > f(b) ? 1 : f(a) < f(b) ? -1 : 0) * (estado.desc ? -1 : 1)); }
    else lista = [...lista].sort((a, b) => b.nivel - a.nivel || nome(a.r.Contrato).localeCompare(nome(b.r.Contrato)));
    const contTipo = (k) => filtrar(res[k], estado.visao, k).filter((x) => x.p.length).length;
    const visoes = `<div class="ck-visoes" id="ckVisao">${Object.entries(VISOES).map(([k, v]) =>
      `<button type="button" data-k="${k}" class="${k === estado.visao ? "on" : ""}" title="${esc(v.dica)}">${esc(v.rot)} <b>${fmtN(filtrar(res[estado.tipo], k).filter((x) => x.p.length).length)}</b></button>`).join("")}</div>`;
    const abas = `<nav class="cab-abas" role="tablist" id="ckAba">${Object.entries(TIPOS).map(([k, v]) =>
      `<button type="button" role="tab" data-k="${k}" class="${k === estado.tipo ? "on" : ""}" aria-selected="${k === estado.tipo}">${esc(v.rot)} (${fmtN(contTipo(k))})</button>`).join("")}</nav>`;
    const th = (k, rot, cls = "") => `<th class="${cls} ck-ord" data-ord="${k}">${esc(rot)}${estado.ord === k ? (estado.desc ? " ▾" : " ▴") : ""}</th>`;

    alvo.innerHTML = `<div class="pos ck">
      ${cabecalhoPagina({
        titulo: ctx.titulo || "MTM check-up",
        sub: `Digisul data <strong>${esc(tempoRelativo(dados.consultadoEm))}</strong> · open contracts${estado.tipo !== "BRC" ? ` and shipped in the last ${dados.diasEmbarcado ?? 120} days` : ""} · alerts only, fixes are made in Digisul`,
        acoes: `<button class="btn" id="ckSync" title="Read Digisul again">${icon("refresh")}<span>Update now</span></button>
          <button class="btn" id="ckCsv">${icon("download")}<span>Export CSV</span></button>`,
        abas,
      })}
      ${dados.erroDifPeneira && estado.tipo === "BRC" ? `<div class="nota nota-info">${icon("info")}<span>The FOB differentials by screen category are not available from Digisul yet, so the Diff FOB rules are skipped.</span></div>` : ""}
      ${visoes}
      <div class="pos-kpis">
        <div class="pos-kpi"><span class="pos-kpi-t">Contracts</span><span class="pos-kpi-v">${fmtN(todos.length)}</span><span class="pos-kpi-s">${estado.hoje ? "entered today" : emb ? `${fmtN(emb)} already shipped` : "open"}</span></div>
        <div class="pos-kpi ck-erro"><span class="pos-kpi-t">With errors</span><span class="pos-kpi-v">${fmtN(erros)}</span><span class="pos-kpi-s">to fix in Digisul</span></div>
        <div class="pos-kpi ck-aviso"><span class="pos-kpi-t">Warnings only</span><span class="pos-kpi-v">${fmtN(avisos)}</span><span class="pos-kpi-s">to check</span></div>
        <div class="pos-kpi ck-ok"><span class="pos-kpi-t">No issues</span><span class="pos-kpi-v">${fmtN(todos.length - erros - avisos)}</span><span class="pos-kpi-s">${nAceitos ? `${fmtN(nAceitos)} marked OK` : "contracts"}</span></div>
      </div>
      <div class="pos-filtros">
        <label class="busca sm">${icon("search")}<input type="search" id="ckBusca" placeholder="Search contract, ${esc(d.rotParceiro.toLowerCase())}, issue…" value="${esc(estado.busca)}"></label>
        <div class="ck-esp" id="ckEsp">${[["", "All coffees"], ["AR", "Arabica"], ["CON", "Conilon"]].map(([k, rot]) =>
          `<button type="button" data-k="${k}" class="${(estado.especie || "") === k ? "on" : ""}">${rot}</button>`).join("")}</div>
        <div class="ck-chips">${Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([c, n]) =>
          `<button type="button" class="ck-chip ${estado.cat === c ? "on" : ""}" data-cat="${esc(c)}">${esc(c)} <b>${fmtN(n)}</b></button>`).join("")}</div>
        <label class="ck-so ck-hoje" title="Contracts entered (issued) today — for whoever just entered them to check"><input type="checkbox" id="ckHoje" ${estado.hoje ? "checked" : ""}> Only entered today</label>
        <label class="ck-so"><input type="checkbox" id="ckSo" ${estado.soProblema ? "checked" : ""}> Only contracts with issues</label>
        ${oks ? `<label class="ck-so" title="Show the issues marked as OK (acknowledged)"><input type="checkbox" id="ckVerOk" ${estado.verOk ? "checked" : ""}> Show marked OK (${fmtN(nAceitos)})</label>` : ""}
      </div>
      <div class="tabela-wrap pos-tabela"><table class="tabela ck-tabela">
        <thead><tr>${th("contrato", "Contract")}${th("parceiro", d.rotParceiro)}<th>Standard</th><th>Screen</th>
          ${estado.tipo === "BRC" ? "<th>Bica</th><th class=\"num\">% Quebra</th>" : ""}${th("sacas", "Bags", "num")}${th("aberto", estado.tipo === "BRAS" ? "Balance" : "To deliver", "num")}
          <th>Fixation</th><th class="num">${estado.tipo === "BRAS" ? "HEDGE" : "Fixed value"}</th><th class="num">Diferencial</th>${th("nivel", "Issues")}</tr></thead>
        <tbody>${(botoesOk = [], lista.length) ? lista.map((x) => linhaHtml(x, d)).join("") : `<tr><td colspan="12" class="vazio-td">No contracts here.</td></tr>`}</tbody>
      </table></div>
      <p class="muted ck-regras">Rules: Breakage (low grade in the screen = % Quebra; not a bica and low grade = 100%) · Bica (Não = one screen at 100%, Sim = more than one) ·
        Diff FOB (one FOB differential for each screen class) · Fixation (everything tied to Qtd. Fixada) · Split (each part compared with the parent contract, or its siblings) ·
        Values (inverse calculation R$/bag ÷ dollar ÷ 1.3228 − hedge = diferencial; London in c/lb, not US$/t; decimal point in hedge and dollar).
        Deliveries &amp; due dates: delivered + to deliver larger than the contract (delivery by lot not recorded on the contract) · due date passed with bags still to deliver.</p>
    </div>`;

    ligarSegmentos(alvo, "ckAba", (k) => { estado.tipo = k; estado.cat = null; estado.ord = null; desenhar(); });
    const fb = $("#ckBusca", alvo);
    fb.addEventListener("input", () => { estado.busca = fb.value; desenhar(); const n = $("#ckBusca", alvo); n.focus(); n.setSelectionRange(estado.busca.length, estado.busca.length); });
    $$("[data-cat]", alvo).forEach((b) => b.addEventListener("click", () => { estado.cat = estado.cat === b.dataset.cat ? null : b.dataset.cat; desenhar(); }));
    $("#ckSo", alvo).addEventListener("change", (e) => { estado.soProblema = e.target.checked; desenhar(); });
    $("#ckHoje", alvo).addEventListener("change", (e) => { estado.hoje = e.target.checked; desenhar(); });
    ligarSegmentos(alvo, "ckVisao", (k) => { estado.visao = k; estado.cat = null; desenhar(); });
    ligarSegmentos(alvo, "ckEsp", (k) => { estado.especie = k || null; desenhar(); });
    $("#ckVerOk", alvo)?.addEventListener("change", (e) => { estado.verOk = e.target.checked; desenhar(); });
    // OK / desfazer em cada apontamento
    $$("[data-ok]", alvo).forEach((b) => b.addEventListener("click", async () => {
      const it = botoesOk[+b.dataset.ok], marcar = b.dataset.acao === "ok";
      b.disabled = true;
      try {
        await ctx.api.marcarCheckupOk(it, marcar);
        if (marcar) oks.set(it.chave, { marcado_por: estado.eu ?? null, marcado_em: new Date().toISOString() }); else oks.delete(it.chave);
        desenhar();
        toast(marcar ? `Marked OK: ${nome(it.contrato)} · ${it.categoria}` : "OK removed — the issue is back on the list.");
      } catch (err) { toast(err.message, "erro"); b.disabled = false; }
    }));
    $$("[data-ord]", alvo).forEach((h) => h.addEventListener("click", () => {
      if (estado.ord === h.dataset.ord) estado.desc = !estado.desc; else { estado.ord = h.dataset.ord; estado.desc = h.dataset.ord === "nivel"; }
      desenhar();
    }));
    $("#ckSync", alvo).addEventListener("click", async (e) => {
      const b = e.currentTarget; b.disabled = true; b.classList.add("loading");
      try { await carregar(true); desenhar(); toast("Check-up updated from Digisul."); }
      catch (err) { toast(err.message, "erro"); b.disabled = false; b.classList.remove("loading"); }
    });
    $("#ckCsv", alvo).addEventListener("click", () => exportarCsv(lista, d));
  };

  const linhaHtml = (x, d) => {
    const r = x.r, tipo = estado.tipo;
    const fix = tipo === "BRAS" ? (r["Status Fixação"] || "—") : [r["Status Fixação"], r["Fixação"]].filter(Boolean).join(" · ") || "—";
    return `<tr class="ck-n${x.nivel}">
      <td class="ck-ctr"><strong>${esc(nome(r.Contrato))}</strong>${x.pai ? `<small>split from ${esc(nome(x.pai))}</small>` : ""}${x.embarcado ? `<small class="ck-emb">shipped ${esc(dt(x.embarcado))}</small>` : ""}</td>
      <td>${esc(r[d.parceiro] ?? "")}<small>${esc(r["Espécie"] ?? "")}</small></td>
      <td>${esc(r["Padrão"] ?? "")}</td><td class="ck-pen">${esc(r.Peneira ?? "")}</td>
      ${tipo === "BRC" ? `<td>${esc(r["Bica Corrida"] ?? "")}</td><td class="num">${N(r["% Quebra"]) ? fmtN(N(r["% Quebra"])) + "%" : "—"}</td>` : ""}
      <td class="num">${fmtN(N(r[d.sacas]))}</td><td class="num">${fmtN(N(r[d.aberto]))}</td>
      <td>${esc(fix)}</td><td class="num">${f2(r[d.valor])}</td><td class="num">${f2(r.Diferencial)}</td>
      <td class="ck-ap">${x.p.map((y) => apHtml(x, y, false)).join("")}${estado.verOk ? x.ok.map((y) => apHtml(x, y, true)).join("") : ""}${!x.p.length && !(estado.verOk && x.ok.length) ? `<span class="ck-okt">OK${x.ok.length ? ` · ${fmtN(x.ok.length)} marked` : ""}</span>` : ""}</td>
    </tr>`;
  };

  // um apontamento, com o botão OK (ou, se já aceito, quem marcou e o desfazer)
  const apHtml = (x, y, aceito) => {
    const it = { chave: chaveOk(estado.tipo, x.r.Contrato, y), tipo: estado.tipo, contrato: x.r.Contrato, categoria: y.c, mensagem: y.m };
    const i = botoesOk.push(it) - 1;
    const info = aceito ? oks.get(it.chave) : null;
    const botao = !oks ? "" : aceito
      ? `<button type="button" class="ck-okb" data-ok="${i}" data-acao="desfazer" title="Remove the OK — the issue goes back to the list">Undo</button>`
      : `<button type="button" class="ck-okb" data-ok="${i}" data-acao="ok" title="I'm aware of this — mark as OK and take it off the list">OK</button>`;
    return `<div class="ck-${aceito ? "aceito" : y.s}"><span><b>${esc(y.c)}</b> ${esc(y.m)}${info ? `<small>Marked OK${info.marcado_por ? ` by ${esc(info.marcado_por)}` : ""} · ${esc(dataBR(info.marcado_em))}</small>` : ""}</span>${botao}</div>`;
  };

  function exportarCsv(lista, d) {
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const linhas = [["Contract", d.rotParceiro, "Standard", "Screen", "Bags", "Balance", "Fixation", "Fixed value", "Diferencial", "Severity", "Category", "Issue"].map(q).join(";")];
    for (const x of lista) {
      const base = [nome(x.r.Contrato), x.r[d.parceiro], x.r["Padrão"], x.r.Peneira, N(x.r[d.sacas]), N(x.r[d.aberto]), x.r["Status Fixação"] || x.r["Fixação"], N(x.r[d.valor]), N(x.r.Diferencial)]
        .map((v) => (typeof v === "number" ? String(v).replace(".", ",") : v));
      if (!x.p.length) linhas.push([...base, "ok", "", ""].map(q).join(";"));
      for (const y of x.p) linhas.push([...base, y.s === "erro" ? "error" : "warning", y.c, y.m].map(q).join(";"));
    }
    const blob = new Blob(["﻿" + linhas.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `mtm-checkup-${estado.tipo}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
  }

  desenhar();
}
