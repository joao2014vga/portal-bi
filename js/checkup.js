// MTM check-up: página nativa do portal (card portal:checkup-mtm, categoria Utilities).
//
// Antes de montar a MTM, aponta os possíveis erros de lançamento no Digisul dos contratos
// em aberto (e dos embarcados ou entregues nos últimos 120 dias) de compra (BRC), venda interna (BRV) e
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
//    Londres em US$/t (tem que ser c/lb: ÷ 22,0462), hedge/dólar com vírgula no lugar errado,
//    preço fixo (compra/venda interna) com o dólar em branco.
//  - Cadastro: sacas, padrão, peneira, espécie e (compras) bebida em branco.
import { esc, $, $$, icon, toast, dataBR, dataHoraBR, carregarScript, cabecalho as cabecalhoPagina } from "./ui.js";
import { fmtData, ligarSegmentos } from "./position.js";

// o check-up é todo em português: números no padrão brasileiro (1.000) e tempo relativo em português
const fmtN = (v) => (v == null || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 0 }));
function tempoRelativo(iso) {
  if (!iso) return "";
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "agora mesmo";
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `há ${h} h` : `há ${Math.floor(h / 24)} dia${h >= 48 ? "s" : ""}`;
}
import { serialIso, hojeSP } from "./position-calc.js";

export const ehPainelCheckup = (link) => link === "portal:checkup-mtm";

const TIPOS = {
  BRC: { rot: "Compras (BRC)", parceiro: "Fornecedor", rotParceiro: "Fornecedor", sacas: "Sacas Total", aberto: "A Entregar BC",
    valor: "Valor Fixado", final: "Valor Final", data: "Data Fixação", afixar: "Qtd, a Fixar", lotesAFixar: "Lotes a Fixar",
    mes: "Mês Bolsa", qfix: "Qtd. Fixada", lotesFix: "Lotes Fixado" },
  BRV: { rot: "Vendas internas (BRV)", parceiro: "Cliente", rotParceiro: "Cliente", sacas: "Sacas Total", aberto: "A Entregar(Sc)",
    valor: "Valor Fixado", final: "Valor Final", data: "Data Fixação", afixar: "Qtd, a Fixar", lotesAFixar: "Lotes a Fixar",
    mes: "Fixar Mês", qfix: "Qtd. Fixada", lotesFix: "Lotes Fixado" },
  BRAS: { rot: "Exportação (BRAS)", parceiro: "Importador", rotParceiro: "Importador", sacas: "Sacas", aberto: "Saldo (sc)",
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
  lanc: { rot: "Erros de lançamento", dica: "Erros de digitação para conferir logo depois de lançar o contrato" },
  ops: { rot: "Entregas e vencimentos", dica: "Acompanhamento do dia a dia: entregas sem baixa e vencimentos passados (qualidade / logística)" },
};
const CATS_OPS = new Set(["Entrega", "Vencimento"]);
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
// sem a data real da entrega no Digisul, a coluna traz a previsão: aí não mostra data
const txtEntregue = (r) => (r._x?.Entrega ? `já entregue ${dt(r["Prev. de Entrega"])}` : "já entregue");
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
const mostra = (c, v) => (v == null || v === "" ? "(em branco)" : DATAS.has(c) || (c === "Fixação" && N(v) > 20000) ? dt(v) : N(v) != null ? f2(v) : String(v));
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
        if (vazioCampo(c, vf)) { sumiu.push(`${c} (pai: ${mostra(c, vp)})`); if (grupo === "fix") grave = true; }
        else if (!igual(vp, vf)) { mudou.push(`${c} (${mostra(c, vp)} → ${mostra(c, vf)})`); if (grupo === "fix" && paiFix) grave = true; }
      }
    }
    if (!sumiu.length && !mudou.length) return { pai };
    const partes = [sumiu.length ? "faltando " + sumiu.join("; ") : "", mudou.length ? "alterado " + mudou.join("; ") : ""].filter(Boolean);
    return { pai, s: grave ? "erro" : "aviso", m: `Dividido de ${nome(pai)}${paiFix ? ", que estava FIXADO" : ""}: ${partes.join(" · ")}` };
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
      if (!igual(vi, r[c]) && ["Diferencial", "Comissão US$Cts/Lb"].includes(c)) { mudou.push(`${c} (${nome(i.Contrato)} tem ${mostra(c, vi)}, este tem ${mostra(c, r[c])})`); break; }
    }
  }
  if (!sumiu.length && !mudou.length) return {};
  const partes = [sumiu.length ? "em branco " + sumiu.join("; ") : "", mudou.length ? "diferente " + mudou.join("; ") : ""].filter(Boolean);
  return { s: grave ? "erro" : "aviso", m: `Contrato dividido (comparado com os irmãos): ${partes.join(" · ")}` };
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
      if (tipo !== "BRAS" && tipoPreco === "Fixado" && !status) add("aviso", "Fixação", `Preço fixo (${fmtN(qf)} sacas) sem o Valor Fixado de bolsa — conferir se precisava`);
      else add("erro", "Fixação", `Qtd. Fixada = ${fmtN(qf)} sacas, mas o ${nVlr} está em branco`);
    }
    if (r._temFinal && vazio(fin)) add("erro", "Fixação", `Qtd. Fixada = ${fmtN(qf)} sacas, mas o ${nFin} está em branco`);
    if ((lf == null || lf < 0.01) && N(r["Qtd. Lotes"]) > 0.01) add("erro", "Fixação", `Qtd. Fixada = ${fmtN(qf)} sacas, mas Lotes Fixado está zerado`);
    if (/Pendente/.test(status) && qa < 0.5) add("erro", "Fixação", `Qtd. Fixada é o contrato todo (${fmtN(qf)} sacas), mas o status está Pendente de Fixação`);
    else if (pendente && qa >= 0.5) add("aviso", "Fixação", `Fixado em parte (${fmtN(qf)} sacas fixadas, ${fmtN(qa)} a fixar) — conferir o valor fixado e o status`);
    if (tipo === "BRAS" && !vazio(vlr) && !vazio(fin) && qa < 0.5) {
      // o Digisul calcula o final como HEDGE + Diferencial (a comissão fica fora); aceita também com Dif. + Comis.
      const esperado = N(vlr) + (N(r.Diferencial) ?? 0), comComis = N(vlr) + (N(r["Dif. + Comis."]) ?? 0);
      if (Math.abs(esperado - N(fin)) > 0.011 && Math.abs(comComis - N(fin)) > 0.011) add("aviso", "Fixação", `${nFin} = ${f2(fin)}, mas ${nVlr} + Diferencial dá ${f2(esperado)}`);
    }
  } else {
    if (!vazio(vlr)) add("erro", "Fixação", `Qtd. Fixada em branco, mas o ${nVlr} está preenchido (${f2(vlr)})`);
    if (tipo === "BRAS" && !vazio(fin)) add("erro", "Fixação", `Qtd. Fixada em branco, mas o ${nFin} está preenchido (${f2(fin)})`);
    if (status === "Totalmente Fixado" || (tipo !== "BRAS" && tipoPreco === "Fixado")) add("erro", "Fixação", `Marcado como ${status || "preço fixo"}, mas a Qtd. Fixada está em branco`);
    if (lf > 0.01) add("erro", "Fixação", `Lotes Fixado = ${f2(lf)} sem Qtd. Fixada`);
  }
  // compra já entregue: o peso real muda umas sacas do contrato, e no preço fixo a Qtd. Fixada vira o saldo a entregar
  const folga = r._entregue ? Math.max(5, (sac ?? 0) * 0.005) : null;
  if (sac != null && !(folga && tipoPreco === "Fixado") && Math.abs(qf + qa - sac) > (folga ?? 1)) add("aviso", "Fixação", `Qtd. Fixada (${fmtN(qf)}) + Qtd. a Fixar (${fmtN(qa)}) não bate com as sacas do contrato (${fmtN(sac)})`);
  if (status === "Totalmente Fixado" && qa > (folga ?? 0.5)) add("erro", "Fixação", `Totalmente Fixado, mas ainda tem ${fmtN(qa)} sacas a fixar`);
  if (fixado && vazio(r[d.data])) add("aviso", "Fixação", "Fixado sem data de fixação");
  if (pendente && !vazio(r[d.data]) && tipo !== "BRAS") add("aviso", "Fixação", `Pendente de fixação, mas tem data de fixação (${dt(r[d.data])})`);
  if (status === "Totalmente Fixado" && N(r[d.lotesAFixar]) > 0.01) add("erro", "Fixação", `Totalmente Fixado, mas ainda tem ${f2(r[d.lotesAFixar])} lotes a fixar`);
  if (pendente && vazio(r[d.lotesAFixar]) && vazio(r[d.afixar])) add("erro", "Fixação", "Pendente de fixação, mas lotes/sacas a fixar estão zerados");
  if ((pendente || tipoPreco === "A Fixar") && N(r.Diferencial) == null) add("erro", "Fixação", "Contrato a fixar sem Diferencial");
  else if ((pendente || tipoPreco === "A Fixar") && N(r.Diferencial) === 0) add("aviso", "Fixação", "Contrato a fixar com Diferencial zero — conferir se não ficou faltando");
  if (pendente && vazio(r[d.mes])) add("aviso", "Fixação", "Pendente de fixação sem o mês de bolsa");
  // irmão fixado e este não
  const fam = statusFam.get(familia(r.Contrato)) ?? [];
  if (pendente && fam.length > 1) {
    const fx = fam.filter((x) => x.Contrato !== r.Contrato && x["Status Fixação"] === "Totalmente Fixado").map((x) => nome(x.Contrato));
    if (fx.length) add("aviso", "Divisão", `Contrato dividido: ${fx.join(", ")} está fixado e este não — conferir se a fixação foi levada`);
  }
  const div = compararComPai(tipo, r, porContrato);
  if (div.s) add(div.s, "Divisão", div.m);

  // ---- peneira / quebra / bica / diffs FOB (compras)
  if (tipo === "BRC") {
    const pen = peneiras(r.Peneira), bica = String(r["Bica Corrida"] ?? ""), q = N(r["% Quebra"]) ?? 0;
    const semPct = pen.filter((x) => x.pct == null), comPct = pen.filter((x) => x.pct != null && x.pct > 0);
    const soma = comPct.reduce((s, x) => s + x.pct, 0);
    if (!r.Peneira) add("erro", "Peneira", "Peneira em branco");
    else if (semPct.length) add("aviso", "Peneira", `Peneira sem percentual: ${semPct.map((x) => x.nome).join(", ")}`);
    if (comPct.length && Math.abs(soma - 100) > 0.01) add("erro", "Peneira", `Os percentuais da peneira somam ${f2(soma)}% (deveria ser 100%)`);
    const consumo = comPct.filter((x) => ["LG", "GRINDER"].includes(classeFob(x.nome))).reduce((s, x) => s + x.pct, 0);
    if (bica === "Não") {
      if (comPct.length > 1) add("erro", "Bica", `Bica Corrida = Não, mas tem ${comPct.length} peneiras (${r.Peneira}) — deveria ser uma peneira a 100% (ou é bica)`);
      else if (comPct.length === 1 && Math.abs(comPct[0].pct - 100) > 0.01) add("erro", "Bica", `Bica Corrida = Não, mas a peneira está com ${f2(comPct[0].pct)}% (deveria ser 100%)`);
    } else if (bica === "Sim") {
      if (comPct.length <= 1) add("erro", "Bica", `Bica Corrida = Sim, mas tem uma peneira só (${r.Peneira})`);
    } else add("erro", "Bica", "Bica Corrida em branco");
    if (consumo > 0 && q === 0) add("erro", "Quebra", `Tem baixo (consumo/grinders) na peneira (${fmtN(consumo)}%), mas a % Quebra está em branco`);
    else if (consumo > 0 && Math.abs(q - consumo) > 0.01) add("erro", "Quebra", `% Quebra = ${fmtN(q)}%, mas o baixo na peneira é ${fmtN(consumo)}%`);
    else if (consumo === 0 && q > 0 && comPct.length) add("erro", "Quebra", `% Quebra = ${fmtN(q)}%, mas a peneira não tem baixo`);
    if (bica === "Não" && consumo > 0 && q !== 100 && comPct.length === 1) add("erro", "Quebra", `Não é bica e é baixo: a % Quebra tem que ser 100% (está ${fmtN(q)}%)`);
    const p1718 = comPct.filter((x) => /^17\/18/.test(x.nome)).reduce((s, x) => s + x.pct, 0), c1718 = N(r["% 17/18"]) ?? 0;
    if (Math.abs(p1718 - c1718) > 0.01) add("aviso", "Peneira", `% 17/18 = ${fmtN(c1718)}%, mas a peneira tem ${fmtN(p1718)}% de 17/18`);
    if (/CATAD/i.test(r.Peneira ?? "")) add("aviso", "Peneira", "Baixo lançado como CATADO — o padrão combinado é CONSUMO 800 DEFEITOS");

    if (/AR/i.test(r["Espécie"] ?? "") && r._temFob) {
      const dif = N(r.Diferencial), classes = {};
      for (const x of comPct) { const c = classeFob(x.nome); if (c) classes[c] = (classes[c] ?? 0) + x.pct; }
      for (const c of Object.keys(classes)) if (N(r[COL_FOB[c]]) == null) add("erro", "Dif. FOB", `${COL_FOB[c]} em branco (a peneira tem ${fmtN(classes[c])}% de ${c})`);
      for (const [c, col] of Object.entries(COL_FOB)) if (!classes[c] && N(r[col]) != null) add("aviso", "Dif. FOB", `${col} preenchido (${f2(r[col])}), mas a peneira não tem ${c}`);
      const ks = Object.keys(classes);
      if (comPct.length === 1 && ks.length === 1 && dif != null) {
        const v = N(r[COL_FOB[ks[0]]]);
        if (v != null && Math.abs(v + dif) < 0.005 && Math.abs(dif) > 0.005) add("erro", "Dif. FOB", `${COL_FOB[ks[0]]} = ${f2(v)} com o sinal trocado (diferencial do contrato ${f2(dif)})`);
        else if (v != null && Math.abs(v - dif) > 0.005) add("aviso", "Dif. FOB", `${COL_FOB[ks[0]]} = ${f2(v)} diferente do diferencial do contrato (${f2(dif)}) — erro de digitação?`);
      }
      const db = N(r["Dif. Bica"]);
      if (db != null && dif != null && Math.abs(db - dif) > 0.005) add("aviso", "Dif. FOB", `Dif. Bica = ${f2(db)} diferente do diferencial do contrato (${f2(dif)})`);
    }
  }

  // ---- valores: unidade, vírgula, cálculo inverso
  const bolsa = String(r.Bolsa ?? "").trim().toUpperCase(), vf = N(vlr);
  if (vf != null && vf > 0) {
    if (bolsa === "LONDRES" && vf >= 600 && vf < 10000) add("erro", "Valores", `${nVlr} de Londres = ${f2(vf)} parece US$/t — em c/lb seria ${f2(vf / LIBRA_TON)} (÷ 22,0462)`);
    else if (bolsa === "NY" && vf >= 10000) add("aviso", "Valores", `${nVlr} de NY = ${f2(vf)} parece ×100 (seria ${f2(vf / 100)}) — conferir o relatório do Digisul ou erro de digitação`);
    else if (bolsa === "NY" && (vf < 100 || vf > 600)) add("aviso", "Valores", `${nVlr} de NY = ${f2(vf)} fora da faixa (100–600 c/lb) — vírgula no lugar errado?`);
  }
  if (tipo !== "BRAS") {
    const dol = N(r["Dólar"]);
    if (dol != null && dol > 0 && (dol < 3.5 || dol > 8)) add("erro", "Valores", `Dólar = ${f2(dol, 4)} fora da faixa — vírgula no lugar errado?`);
    if (tipoPreco === "Fixado" && !(dol > 0)) add("erro", "Valores", "Preço fixo com o Dólar em branco — o MTM precisa do dólar para converter o preço");
  }
  if (tipo === "BRC" && tipoPreco === "Fixado" && bolsa === "NY") {
    const base = N(r["Média (R$)"]) || N(r["Média Final (R$)"]), dol = N(r["Dólar"]), dif = N(r.Diferencial);
    if (base > 0 && dol >= 3.5 && dol <= 8 && vf >= 100 && vf <= 600 && dif != null) {
      // o R$/saca do Digisul ora já vem com o 1% (c/ICMS do Position), ora sem: vale o mais próximo
      const [preco, calc] = [base, base * 1.01].map((p) => [p, p / dol / FATOR - vf])
        .sort((a, b) => Math.abs(a[1] - dif) - Math.abs(b[1] - dif))[0];
      const gap = Math.abs(calc - dif);
      const txt = `Cálculo inverso: R$ ${f2(preco)} ÷ dólar ${f2(dol, 4)} ÷ 1,3228 − hedge ${f2(vf)} = ${f2(calc)}, mas o Diferencial lançado é ${f2(dif)}`;
      if (gap > 5) add("erro", "Valores", txt); else if (gap > 1) add("aviso", "Valores", txt);
    }
  }

  // ---- entregas e vencimento (operação do dia a dia: baixa de entrega pela qualidade/logística)
  if (tipo === "BRC" && !r._entregue) {
    const x = r._x || {};
    const tot = N(x.Sacas_Total_BC) ?? N(r["Sacas Total"]);
    const aEnt = N(x.A_Entregar_BC) ?? N(r["A Entregar BC"]) ?? 0;
    const entSc = Math.max(N(x.Entregue_sc) ?? 0, N(x.Entregue_BC_sc) ?? 0);
    // entrega lançada como lote na filial: o Digisul não soma no "Entregue" do contrato
    const porLote = x.Filial_do_Lote ? (N(x.Entrega_no_Periodo_sc) ?? 0) : 0;
    const entregue = Math.max(entSc, porLote), dev = N(x.Devoluoes_sc) ?? 0;
    if (tot > 0 && aEnt >= 1 && entregue >= 1 && entregue + aEnt - dev > tot + 1) {
      add("erro", "Entrega", `Contrato de ${fmtN(tot)} sacas: ${fmtN(entregue)} já entregues${porLote > entSc ? ` por lote${x.Entrega ? ` (${x.Entrega})` : ""}` : ""}, mas o Digisul ainda mostra ${fmtN(aEnt)} a entregar — faltou dar baixa da entrega no contrato?`);
    }
    const venc = N(r.Vencimento), lib = String(x.Data_Liberacao_do_Pagamento ?? "").slice(0, 10);
    if (venc && venc < HOJE && aEnt >= 5) {
      add(lib ? "erro" : "aviso", "Vencimento", `Pagamento venceu em ${dt(venc)}${lib ? ` (liberado em ${fmtData(lib)})` : ""}, mas ainda tem ${fmtN(aEnt)} sacas a entregar`);
    }
  }

  // ---- cadastro
  if (!(N(r[d.sacas]) > 0)) add("erro", "Cadastro", "Sacas zeradas ou negativas");
  if (!r["Padrão"]) add("erro", "Cadastro", "Padrão em branco");
  if (tipo !== "BRC" && !r.Peneira) add("aviso", "Cadastro", "Peneira em branco");
  if (!r["Espécie"]) add("aviso", "Cadastro", "Espécie em branco");
  if (tipo === "BRC" && !String(r.Bebida ?? "").trim()) add("aviso", "Cadastro", "Bebida em branco");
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
    out[tipo] = linhas.filter((r) => r._aberto || r._entregue).map((r) => {
      const { p, pai } = verificar(tipo, r, porContrato, statusFam);
      const embarcado = tipo !== "BRC" && !(N(r[TIPOS[tipo].aberto]) > (tipo === "BRV" ? 1 : 0.5)) && N(r["Data Saída"]) ? r["Data Saída"] : null;
      return { r, p, pai, embarcado, entregue: !!r._entregue, nivel: p.some((x) => x.s === "erro") ? 2 : p.length ? 1 : 0 };
    });
  }
  return out;
}

// ---------------------------------------------------------------- tela
export async function renderCheckup(link, alvo, ctx) {
  alvo.innerHTML = `<div class="pos-carregando"><span class="spinner"></span> Lendo os contratos em aberto no Digisul…</div>`;
  let dados, res, oks = null;
  const carregar = async (fresco = false) => {
    [dados, oks] = await Promise.all([ctx.api.checkupMtm(fresco), ctx.api.checkupOks?.().catch(() => null) ?? null]);
    res = analisar(dados);
  };
  // apontamento aceito ("OK, ciente"): a chave leva o texto, então se o valor mudar volta a aparecer
  const chaveOk = (tipo, contrato, y) => `${tipo}|${contrato}|${y.c}|${y.m}`;
  let botoesOk = [];
  try { await carregar(); } catch (e) {
    alvo.innerHTML = `<div class="vazio">${icon("alert")}<h3>O check-up MTM não está disponível</h3><p>${esc(e.message)}</p>
      <button class="btn" id="ckTentar">${icon("refresh")}<span>Tentar de novo</span></button></div>`;
    $("#ckTentar", alvo)?.addEventListener("click", () => renderCheckup(link, alvo, ctx));
    return;
  }

  const desenhar = () => {
    const d = TIPOS[estado.tipo];
    // só os apontamentos da visão escolhida (e, se marcado, só os contratos lançados hoje)
    // compra já entregue só entra nos erros de lançamento: não há mais entrega para acompanhar
    const filtrar = (lst, visao = estado.visao, tipo = estado.tipo) => lst.filter((x) => visao !== "ops" || !x.entregue).map((x) => {
      const daVisao = x.p.filter((y) => (visao === "ops") === CATS_OPS.has(y.c));
      const aceito = (y) => oks?.has(chaveOk(tipo, x.r.Contrato, y));
      const p = daVisao.filter((y) => !aceito(y)), ok = daVisao.filter(aceito);
      return { ...x, p, ok, nivel: p.some((y) => y.s === "erro") ? 2 : p.length ? 1 : 0 };
    }).filter((x) => (!estado.hoje || dataLanc(x.r) === HOJE) && (!estado.especie || especie(x.r) === estado.especie));
    const todos = filtrar(res[estado.tipo]);
    const nAceitos = todos.reduce((s, x) => s + x.ok.length, 0);
    const erros = todos.filter((x) => x.nivel === 2).length, avisos = todos.filter((x) => x.nivel === 1).length;
    const emb = todos.filter((x) => x.embarcado).length, entr = todos.filter((x) => x.entregue).length;
    const cats = {};
    for (const x of todos) for (const c of new Set(x.p.map((y) => y.c))) cats[c] = (cats[c] ?? 0) + 1;
    const t = estado.busca.trim().toLowerCase();
    let lista = todos.filter((x) => (!estado.soProblema || x.p.length || (estado.verOk && x.ok.length))
      && (!estado.cat || x.p.some((y) => y.c === estado.cat))
      && (!t || [x.r.Contrato, x.r[d.parceiro], x.r["Padrão"], x.r.Peneira, ...x.p.map((y) => y.m)].some((v) => String(v ?? "").toLowerCase().includes(t))));
    const col = (k) => ({ contrato: (x) => nome(x.r.Contrato), parceiro: (x) => x.r[d.parceiro] ?? "", sacas: (x) => N(x.r[d.sacas]) ?? 0,
      aberto: (x) => N(x.r[d.aberto]) ?? 0, nivel: (x) => x.nivel * 1000 + x.p.length })[k];
    if (estado.ord) { const f = col(estado.ord); lista = [...lista].sort((a, b) => (f(a) > f(b) ? 1 : f(a) < f(b) ? -1 : 0) * (estado.desc ? -1 : 1)); }
    else lista = [...lista].sort((a, b) => b.nivel - a.nivel || a.entregue - b.entregue || nome(a.r.Contrato).localeCompare(nome(b.r.Contrato)));
    const contTipo = (k) => filtrar(res[k], estado.visao, k).filter((x) => x.p.length).length;
    const visoes = `<div class="ck-visoes" id="ckVisao">${Object.entries(VISOES).map(([k, v]) =>
      `<button type="button" data-k="${k}" class="${k === estado.visao ? "on" : ""}" title="${esc(v.dica)}">${esc(v.rot)} <b>${fmtN(filtrar(res[estado.tipo], k).filter((x) => x.p.length).length)}</b></button>`).join("")}</div>`;
    const abas = `<nav class="cab-abas" role="tablist" id="ckAba">${Object.entries(TIPOS).map(([k, v]) =>
      `<button type="button" role="tab" data-k="${k}" class="${k === estado.tipo ? "on" : ""}" aria-selected="${k === estado.tipo}">${esc(v.rot)} (${fmtN(contTipo(k))})</button>`).join("")}</nav>`;
    const th = (k, rot, cls = "") => `<th class="${cls} ck-ord" data-ord="${k}">${esc(rot)}${estado.ord === k ? (estado.desc ? " ▾" : " ▴") : ""}</th>`;

    alvo.innerHTML = `<div class="pos ck">
      ${cabecalhoPagina({
        titulo: ctx.titulo || "Check-up MTM",
        sub: `Dados do Digisul <strong>${esc(tempoRelativo(dados.consultadoEm))}</strong> · contratos em aberto${estado.tipo !== "BRC" ? ` e embarcados nos últimos ${dados.diasEmbarcado ?? 120} dias` : estado.visao !== "ops" ? ` e entregues nos últimos ${dados.diasEmbarcado ?? 120} dias` : ""} · só alerta, a correção é feita no Digisul`,
        acoes: `<button class="btn" id="ckSync" title="Ler o Digisul de novo">${icon("refresh")}<span>Atualizar agora</span></button>
          <button class="btn" id="ckImg" title="Baixar uma imagem (PNG) com todos os contratos da lista, com os filtros da tela">${icon("image")}<span>Salvar imagem</span></button>
          <button class="btn" id="ckCsv">${icon("download")}<span>Exportar CSV</span></button>`,
        abas,
      })}
      ${dados.erroDifPeneira && estado.tipo === "BRC" ? `<div class="nota nota-info">${icon("info")}<span>Os diferenciais FOB por categoria de peneira ainda não vêm do Digisul, por isso as regras de Dif. FOB não estão sendo conferidas.</span></div>` : ""}
      ${visoes}
      <div class="pos-kpis">
        <div class="pos-kpi"><span class="pos-kpi-t">Contratos</span><span class="pos-kpi-v">${fmtN(todos.length)}</span><span class="pos-kpi-s">${estado.hoje ? "lançados hoje" : emb ? `${fmtN(emb)} já embarcados` : entr ? `${fmtN(todos.length - entr)} em aberto · ${fmtN(entr)} já entregues` : "em aberto"}</span></div>
        <div class="pos-kpi ck-erro"><span class="pos-kpi-t">Com erro</span><span class="pos-kpi-v">${fmtN(erros)}</span><span class="pos-kpi-s">corrigir no Digisul</span></div>
        <div class="pos-kpi ck-aviso"><span class="pos-kpi-t">Só avisos</span><span class="pos-kpi-v">${fmtN(avisos)}</span><span class="pos-kpi-s">conferir</span></div>
        <div class="pos-kpi ck-ok"><span class="pos-kpi-t">Sem apontamentos</span><span class="pos-kpi-v">${fmtN(todos.length - erros - avisos)}</span><span class="pos-kpi-s">${nAceitos ? `${fmtN(nAceitos)} marcados OK` : "contratos"}</span></div>
      </div>
      <div class="pos-filtros">
        <label class="busca sm">${icon("search")}<input type="search" id="ckBusca" placeholder="Buscar contrato, ${esc(d.rotParceiro.toLowerCase())}, apontamento…" value="${esc(estado.busca)}"></label>
        <div class="ck-esp" id="ckEsp">${[["", "Todos os cafés"], ["AR", "Arábica"], ["CON", "Conilon"]].map(([k, rot]) =>
          `<button type="button" data-k="${k}" class="${(estado.especie || "") === k ? "on" : ""}">${rot}</button>`).join("")}</div>
        <div class="ck-chips">${Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([c, n]) =>
          `<button type="button" class="ck-chip ${estado.cat === c ? "on" : ""}" data-cat="${esc(c)}">${esc(c)} <b>${fmtN(n)}</b></button>`).join("")}</div>
        <label class="ck-so ck-hoje" title="Contratos lançados (emitidos) hoje — para quem acabou de lançar conferir"><input type="checkbox" id="ckHoje" ${estado.hoje ? "checked" : ""}> Só lançados hoje</label>
        <label class="ck-so"><input type="checkbox" id="ckSo" ${estado.soProblema ? "checked" : ""}> Só contratos com apontamento</label>
        ${oks ? `<label class="ck-so" title="Mostrar os apontamentos marcados como OK (ciente)"><input type="checkbox" id="ckVerOk" ${estado.verOk ? "checked" : ""}> Mostrar os marcados OK (${fmtN(nAceitos)})</label>` : ""}
      </div>
      <div class="tabela-wrap pos-tabela"><table class="tabela ck-tabela">
        <thead><tr>${th("contrato", "Contrato")}${th("parceiro", d.rotParceiro)}<th>Padrão</th><th>Peneira</th>
          ${estado.tipo === "BRC" ? "<th>Bica</th><th class=\"num\">% Quebra</th>" : ""}${th("sacas", "Sacas", "num")}${th("aberto", estado.tipo === "BRAS" ? "Saldo" : "A entregar", "num")}
          <th>Fixação</th><th class="num">${estado.tipo === "BRAS" ? "HEDGE" : "Valor fixado"}</th><th class="num">Diferencial</th>${th("nivel", "Apontamentos")}</tr></thead>
        <tbody>${(botoesOk = [], lista.length) ? lista.map((x) => linhaHtml(x, d)).join("") : `<tr><td colspan="12" class="vazio-td">Nenhum contrato aqui.</td></tr>`}</tbody>
      </table></div>
      <p class="muted ck-regras">Regras: Quebra (baixo na peneira = % Quebra; não é bica e é baixo = 100%) · Bica (Não = uma peneira a 100%, Sim = mais de uma) ·
        Dif. FOB (um diferencial FOB para cada classe de peneira) · Fixação (tudo amarrado à Qtd. Fixada) · Divisão (cada parte comparada com o contrato-pai ou com os irmãos) ·
        Valores (cálculo inverso R$/saca ÷ dólar ÷ 1,3228 − hedge = diferencial; Londres em c/lb, não US$/t; vírgula no hedge e no dólar; preço fixo sem dólar) · Cadastro (sacas, padrão, peneira, espécie e bebida em branco).
        Entregas e vencimentos: entregue + a entregar maior que o contrato (entrega por lote sem baixa no contrato) · vencimento passado com sacas ainda a entregar.</p>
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
        toast(marcar ? `Marcado OK: ${nome(it.contrato)} · ${it.categoria}` : "OK desfeito — o apontamento voltou para a lista.");
      } catch (err) { toast(err.message, "erro"); b.disabled = false; }
    }));
    $$("[data-ord]", alvo).forEach((h) => h.addEventListener("click", () => {
      if (estado.ord === h.dataset.ord) estado.desc = !estado.desc; else { estado.ord = h.dataset.ord; estado.desc = h.dataset.ord === "nivel"; }
      desenhar();
    }));
    $("#ckSync", alvo).addEventListener("click", async (e) => {
      const b = e.currentTarget; b.disabled = true; b.classList.add("loading");
      try { await carregar(true); desenhar(); toast("Check-up atualizado do Digisul."); }
      catch (err) { toast(err.message, "erro"); b.disabled = false; b.classList.remove("loading"); }
    });
    $("#ckCsv", alvo).addEventListener("click", () => exportarCsv(lista, d));
    $("#ckImg", alvo).addEventListener("click", (e) => salvarImagem(e.currentTarget, lista, d));
  };

  const linhaHtml = (x, d) => {
    const r = x.r, tipo = estado.tipo;
    const fix = tipo === "BRAS" ? (r["Status Fixação"] || "—") : [r["Status Fixação"], r["Fixação"]].filter(Boolean).join(" · ") || "—";
    return `<tr class="ck-n${x.nivel}">
      <td class="ck-ctr"><strong>${esc(nome(r.Contrato))}</strong>${x.pai ? `<small>dividido de ${esc(nome(x.pai))}</small>` : ""}${x.embarcado ? `<small class="ck-emb">embarcado ${esc(dt(x.embarcado))}</small>` : ""}${x.entregue ? `<small class="ck-emb">${esc(txtEntregue(x.r))}</small>` : ""}</td>
      <td>${esc(r[d.parceiro] ?? "")}<small>${esc(r["Espécie"] ?? "")}</small></td>
      <td>${esc(r["Padrão"] ?? "")}</td><td class="ck-pen">${esc(r.Peneira ?? "")}</td>
      ${tipo === "BRC" ? `<td>${esc(r["Bica Corrida"] ?? "")}</td><td class="num">${N(r["% Quebra"]) ? fmtN(N(r["% Quebra"])) + "%" : "—"}</td>` : ""}
      <td class="num">${fmtN(N(r[d.sacas]))}</td><td class="num">${fmtN(N(r[d.aberto]))}</td>
      <td>${esc(fix)}</td><td class="num">${f2(r[d.valor])}</td><td class="num">${f2(r.Diferencial)}</td>
      <td class="ck-ap">${x.p.map((y) => apHtml(x, y, false)).join("")}${estado.verOk ? x.ok.map((y) => apHtml(x, y, true)).join("") : ""}${!x.p.length && !(estado.verOk && x.ok.length) ? `<span class="ck-okt">OK${x.ok.length ? ` · ${fmtN(x.ok.length)} marcado${x.ok.length > 1 ? "s" : ""}` : ""}</span>` : ""}</td>
    </tr>`;
  };

  // um apontamento, com o botão OK (ou, se já aceito, quem marcou e o desfazer)
  const apHtml = (x, y, aceito) => {
    const it = { chave: chaveOk(estado.tipo, x.r.Contrato, y), tipo: estado.tipo, contrato: x.r.Contrato, categoria: y.c, mensagem: y.m };
    const i = botoesOk.push(it) - 1;
    const info = aceito ? oks.get(it.chave) : null;
    const botao = !oks ? "" : aceito
      ? `<button type="button" class="ck-okb" data-ok="${i}" data-acao="desfazer" title="Tirar o OK — o apontamento volta para a lista">Desfazer</button>`
      : `<button type="button" class="ck-okb" data-ok="${i}" data-acao="ok" title="Estou ciente — marcar como OK e tirar da lista">OK</button>`;
    return `<div class="ck-${aceito ? "aceito" : y.s}"><span><b>${esc(y.c)}</b> ${esc(y.m)}${info ? `<small>Marcado OK${info.marcado_por ? ` por ${esc(info.marcado_por)}` : ""} · ${esc(dataBR(info.marcado_em))}</small>` : ""}</span>${botao}</div>`;
  };

  function exportarCsv(lista, d) {
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const linhas = [["Contrato", d.rotParceiro, "Padrão", "Peneira", "Sacas", "Saldo", "Fixação", "Valor fixado", "Diferencial", "Gravidade", "Categoria", "Apontamento", "Situação"].map(q).join(";")];
    for (const x of lista) {
      const sit = x.entregue ? "já entregue" : x.embarcado ? "embarcado" : "em aberto";
      const base = [nome(x.r.Contrato), x.r[d.parceiro], x.r["Padrão"], x.r.Peneira, N(x.r[d.sacas]), N(x.r[d.aberto]), x.r["Status Fixação"] || x.r["Fixação"], N(x.r[d.valor]), N(x.r.Diferencial)]
        .map((v) => (typeof v === "number" ? String(v).replace(".", ",") : v));
      if (!x.p.length) linhas.push([...base, "ok", "", "", sit].map(q).join(";"));
      for (const y of x.p) linhas.push([...base, y.s === "erro" ? "erro" : "aviso", y.c, y.m, sit].map(q).join(";"));
    }
    const blob = new Blob(["﻿" + linhas.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `checkup-mtm-${estado.tipo}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
  }

  // imagem (PNG) com TODOS os contratos da lista atual (aba, visão, café, categoria e busca da tela),
  // montada fora da tela com estilo inline, porque o html2canvas não lê as variáveis de tema do portal
  async function salvarImagem(botao, lista, d) {
    if (!lista.length) { toast("Não há contratos na lista para salvar.", "erro"); return; }
    botao.disabled = true;
    const caixa = document.createElement("div");
    try {
      const capturar = await carregarScript("https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js", "html2canvas");
      const cor = { texto: "#1b2e22", texto2: "#5a7a69", borda: "#dde8e2", brand: "#2d4a3e", erro: "#c62828", fErro: "#fdecea", aviso: "#a86a00", fAviso: "#fff4e0" };
      const tipo = estado.tipo, brc = tipo === "BRC", ops = estado.visao === "ops";
      const th =(t, num) => `<th style="background:${cor.brand};color:#fff;font-weight:700;text-align:${num ? "right" : "left"};padding:7px 9px;white-space:nowrap">${esc(t)}</th>`;
      const td = (h, extra = "") => `<td style="padding:6px 9px;vertical-align:top;border-top:1px solid ${cor.borda};${extra}">${h}</td>`;
      const num = (v) => td(esc(v), "text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums");
      const peq = (t, c = cor.texto2) => `<div style="font-size:11px;color:${c}">${esc(t)}</div>`;
      const linhas = lista.map((x) => {
        const r = x.r, n = x.nivel;
        const fix = tipo === "BRAS" ? (r["Status Fixação"] || "—") : [r["Status Fixação"], r["Fixação"]].filter(Boolean).join(" · ") || "—";
        const aps = x.p.map((y) => `<div style="margin:0 0 3px;padding:3px 7px;border-radius:5px;background:${y.s === "erro" ? cor.fErro : cor.fAviso};color:${y.s === "erro" ? cor.erro : cor.aviso}"><b>${esc(y.c)}</b> ${esc(y.m)}</div>`).join("")
          || `<span style="color:#1e8a4c;font-weight:700">OK</span>`;
        const faixa = n === 2 ? cor.erro : n === 1 ? "#e0a100" : "transparent";
        const celContrato = td(`<b>${esc(nome(r.Contrato))}</b>${x.pai ? peq(`dividido de ${nome(x.pai)}`) : ""}${x.embarcado ? peq(`embarcado ${dt(x.embarcado)}`) : ""}${x.entregue ? peq(txtEntregue(x.r)) : ""}`, `white-space:nowrap;border-left:4px solid ${faixa}`);
        const celParceiro = td(`${esc(r[d.parceiro] ?? "")}${peq(r["Espécie"] ?? "")}`, "min-width:150px;max-width:220px");
        if (ops) {
          // entregas e vencimentos: as colunas que importam para a baixa de entrega e o pagamento
          const e = r._x || {};
          const tot = N(e.Sacas_Total_BC) ?? N(r["Sacas Total"]) ?? N(r[d.sacas]);
          const aEnt = N(e.A_Entregar_BC) ?? N(r["A Entregar BC"]) ?? N(r[d.aberto]);
          const entSc = Math.max(N(e.Entregue_sc) ?? 0, N(e.Entregue_BC_sc) ?? 0);
          const porLote = e.Filial_do_Lote ? (N(e.Entrega_no_Periodo_sc) ?? 0) : 0;
          const venc = N(r.Vencimento), lib = String(e.Data_Liberacao_do_Pagamento ?? "").slice(0, 10);
          return `<tr>${celContrato}${celParceiro}${td(esc(r["Padrão"] ?? ""))}
            ${num(fmtN(tot))}${num(fmtN(Math.max(entSc, porLote)))}${num(fmtN(aEnt))}
            ${td(`${venc ? esc(dt(venc)) : "—"}${venc && venc < HOJE ? peq("vencido", cor.erro) : ""}`, "white-space:nowrap")}${td(lib ? esc(fmtData(lib)) : "—", "white-space:nowrap")}
            ${td(aps, "min-width:420px;max-width:620px;font-size:12px")}</tr>`;
        }
        return `<tr>${celContrato}
          ${celParceiro}${td(esc(r["Padrão"] ?? ""))}${td(esc(r.Peneira ?? ""), "max-width:200px;font-size:12px")}
          ${brc ? `${td(esc(r["Bica Corrida"] ?? ""))}${num(N(r["% Quebra"]) ? fmtN(N(r["% Quebra"])) + "%" : "—")}` : ""}
          ${num(fmtN(N(r[d.sacas])))}${num(fmtN(N(r[d.aberto])))}${td(esc(fix), "white-space:nowrap")}${num(f2(r[d.valor]))}${num(f2(r.Diferencial))}
          ${td(aps, "min-width:420px;max-width:620px;font-size:12px")}</tr>`;
      }).join("");
      const filtros = [VISOES[estado.visao].rot, estado.especie === "AR" ? "Arábica" : estado.especie === "CON" ? "Conilon" : "todos os cafés",
        estado.cat && `categoria ${estado.cat}`, estado.hoje && "só lançados hoje", estado.busca.trim() && `busca "${estado.busca.trim()}"`,
        estado.soProblema ? "só contratos com apontamento" : "todos os contratos"].filter(Boolean).join(" · ");
      const erros = lista.filter((x) => x.nivel === 2).length, avisos = lista.filter((x) => x.nivel === 1).length;
      caixa.setAttribute("data-sem-traducao", "");
      caixa.style.cssText = `position:fixed;left:-20000px;top:0;width:max-content;min-width:1100px;padding:24px;background:#f0f4f2;color:${cor.texto};font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:13px;line-height:1.4`;
      caixa.innerHTML = `
        <div style="display:flex;align-items:center;gap:14px">
          <img src="assets/logo_brascof.png" alt="" style="height:40px">
          <div>
            <div style="font-size:19px;font-weight:700;color:${cor.brand}">Check-up MTM · ${esc(TIPOS[tipo].rot)}</div>
            <div style="font-size:12px;color:${cor.texto2}">Dados do Digisul de ${esc(dataHoraBR(dados.consultadoEm))} · ${esc(filtros)}</div>
            <div style="font-size:12px;margin-top:2px"><b>${fmtN(lista.length)}</b> contratos · <b style="color:${cor.erro}">${fmtN(erros)}</b> com erro · <b style="color:${cor.aviso}">${fmtN(avisos)}</b> só com aviso</div>
          </div>
        </div>
        <div style="background:#fff;border:1px solid ${cor.borda};border-radius:10px;overflow:hidden;margin-top:14px">
          <table style="border-collapse:collapse;width:100%;font-size:12.5px">
            <thead><tr>${ops ? `${th("Contrato")}${th(d.rotParceiro)}${th("Padrão")}${th("Sacas", 1)}${th("Entregue", 1)}${th("A entregar", 1)}${th("Vencimento")}${th("Pgto. liberado")}${th("Apontamentos")}` : `${th("Contrato")}${th(d.rotParceiro)}${th("Padrão")}${th("Peneira")}${brc ? th("Bica") + th("% Quebra", 1) : ""}${th("Sacas", 1)}${th(tipo === "BRAS" ? "Saldo" : "A entregar", 1)}${th("Fixação")}${th(tipo === "BRAS" ? "HEDGE" : "Valor fixado", 1)}${th("Diferencial", 1)}${th("Apontamentos")}`}</tr></thead>
            <tbody>${linhas}</tbody>
          </table>
        </div>`;
      document.body.appendChild(caixa);
      await Promise.all([...caixa.querySelectorAll("img")].map((i) => (i.complete ? null : new Promise((ok) => { i.onload = i.onerror = ok; }))));
      await document.fonts?.ready;
      // o navegador não gera imagem com mais de ~32 mil pixels de altura: lista muito grande sai em escala menor
      const escala = Math.min(2, 30000 / caixa.offsetHeight, 30000 / caixa.offsetWidth);
      if (escala < 0.7) throw new Error(`A lista tem ${fmtN(lista.length)} contratos — grande demais para uma imagem. Filtre (ex.: "Só contratos com apontamento") e tente de novo.`);
      const canvas = await capturar(caixa, { scale: escala, backgroundColor: "#f0f4f2", logging: false, useCORS: true });
      const a = document.createElement("a");
      a.download = `Check-up MTM ${tipo} ${VISOES[estado.visao].rot} ${hojeSP()}.png`;
      a.href = canvas.toDataURL("image/png");
      a.click();
    } catch (e) {
      toast(e.message, "erro");
    } finally {
      caixa.remove();
      botao.disabled = false;
    }
  }

  desenhar();
}
