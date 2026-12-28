// Position: cálculo sem tela, usado pelo portal (navegador) e pela sincronização
// automática (servidor). Não depende de DOM.
//
// Dois caminhos chegam ao mesmo resultado { data_ref, resumo, detalhes }:
//   1. planilha enviada: as abas de resumo já vêm calculadas pelo Excel;
//   2. API do Digisul: as abas base (Purchases, ExpSales, IntSales, Inventory) são
//      remontadas a partir das consultas, e as fórmulas da própria planilha (o "modelo",
//      guardado no último upload) são executadas aqui por um avaliador de fórmulas.
//      Os futuros (OpenFutures) não existem na API e vêm do último upload.

// =====================================================================
// LEITURA DAS ABAS (grade = matriz [linha][coluna] a partir de A1)
// =====================================================================
export const ABAS = {
  termm: "Position Overview TermM", fisica: "Physical Position", variacao: "Variation",
  purchases: "Purchases", expsales: "ExpSales", intsales: "IntSales", inventory: "Inventory",
};
// abas de resumo (fórmulas executadas no modo API) e abas base
const ABAS_CALCULO = [ABAS.termm, ABAS.fisica, ABAS.variacao];
const ABAS_BASE = [ABAS.purchases, ABAS.expsales, ABAS.intsales, ABAS.inventory, "OpenFutures"];

export const norm = (v) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();
export const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
export const arred = (v) => Math.round(v * 100) / 100;
const vazia = (l) => l.every((v) => v == null || String(v).trim() === "");
// datas do Excel chegam como número de série (dias desde 30/12/1899)
const SERIAL0 = Date.UTC(1899, 11, 30);
// (data com hora, como a Data de Inclusão, fica no próprio dia — não arredonda para o seguinte)
export const serialIso = (n) => new Date(SERIAL0 + Math.floor(n + 1e-6) * 864e5).toISOString().slice(0, 10);
const isoSerial = (iso) => Math.round((Date.parse(iso.slice(0, 10)) - SERIAL0) / 864e5);
// data de hoje em São Paulo (o servidor roda em UTC)
export const hojeSP = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

// Blocos achados pelo título (não pela linha), para aguentar linhas inseridas.
const GRUPOS = [["arabica", /^ARABICA/], ["robusta", /^ROBUSTA/], ["exportable", /^EXPORTABLE/], ["lowgrade", /^LOW GRADE/]];

// Position Overview TermM: colunas B..R de cada bloco
export const COLS_TERMM = ["cash", "purchases", "purchases_fixed", "purchases_ptbf", "inventory", "sales", "exp_sales", "exp_fixed",
  "exp_ptbf", "int_sales", "int_fixed", "int_ptbf", "futures", "futures_ptbf", "switch_exp", "net_diff", "net_outright"];

export function lerTermM(g) {
  const out = {};
  g.forEach((l, i) => {
    const grupo = GRUPOS.find(([, re]) => re.test(norm(l[0])))?.[0];
    if (!grupo || out[grupo] || norm(l[1]) !== "CASH") return;
    const h = l.map(norm);
    if (h[2] !== "PURCHASES" || h[5] !== "INVENTORY" || h[6] !== "SALES" || h[7] !== "EXP SALES" || h[10] !== "INT SALES"
      || h[13] !== "FUTURES" || !h[16].startsWith("NET DIFF") || !h[17].startsWith("NET OUTRIGHT")) {
      throw new Error(`"${ABAS.termm}": unexpected columns in the ${l[0]} block.`);
    }
    const linha = (r) => Object.fromEntries(COLS_TERMM.map((k, j) => [k, arred(num(r[j + 1]) ?? 0)]));
    const meses = [];
    let total = null;
    for (let k = i + 1; k < g.length; k++) {
      const r = g[k];
      if (vazia(r)) { if (meses.length) break; continue; }
      if (num(r[0]) != null) { meses.push({ mes: serialIso(r[0]), ...linha(r) }); continue; }
      if (num(r[1]) != null) total = linha(r);
      break;
    }
    if (!total) throw new Error(`"${ABAS.termm}": total row of the ${l[0]} block not found.`);
    out[grupo] = { meses, total };
  });
  for (const [k] of GRUPOS) if (!out[k]) throw new Error(`"${ABAS.termm}": block "${k}" not found.`);
  return out;
}

// Physical Position: blocos Exportable / Low Grade por mês + matriz mês × qualidade
export function lerFisica(g) {
  const out = {};
  g.forEach((l, i) => {
    const grupo = /^EXPORTABLE/.test(norm(l[0])) ? "exportable" : /^LOW GRADE/.test(norm(l[0])) ? "lowgrade" : null;
    if (!grupo || out[grupo] || norm(l[1]) !== "INVENTORY") return;
    const h = l.map(norm);
    if (h[2] !== "PURCHASES" || h[3] !== "EXP SALES" || !h[4].startsWith("DOMESTIC") || h[5] !== "NET") {
      throw new Error(`"${ABAS.fisica}": unexpected columns in the ${l[0]} block.`);
    }
    const linha = (r) => ({
      inventory: arred(num(r[1]) ?? 0), purchases: arred(num(r[2]) ?? 0), exp_sales: arred(num(r[3]) ?? 0),
      domestic_sales: arred(num(r[4]) ?? 0), net: arred(num(r[5]) ?? 0),
    });
    const meses = [];
    let total = null;
    for (let k = i + 1; k < g.length; k++) {
      const r = g[k];
      if (vazia(r.slice(0, 6))) { if (meses.length) break; continue; }
      if (num(r[0]) != null) { meses.push({ mes: serialIso(r[0]), ...linha(r) }); continue; }
      if (norm(r[0]) === "TOTAL") total = linha(r);
      break;
    }
    out[grupo] = { meses, total };
  });
  if (!out.exportable) throw new Error(`"${ABAS.fisica}": EXPORTABLE block not found.`);

  // matriz por qualidade: duas tabelas lado a lado (com e sem compras), cada uma de BCSW até TOTAL
  const iH = g.findIndex((l) => l.filter((v) => norm(v) === "BCSW").length >= 2);
  if (iH >= 0) {
    const h = g[iH].map(norm);
    const ini1 = h.indexOf("BCSW"), fim1 = h.indexOf("TOTAL", ini1);
    const ini2 = h.indexOf("BCSW", fim1), fim2 = h.indexOf("TOTAL", ini2);
    if (ini1 > 0 && fim1 > ini1 && ini2 > fim1 && fim2 - ini2 === fim1 - ini1) {
      const ler = (ini, fim) => {
        const linhas = [];
        for (let k = iH + 1; k < g.length; k++) {
          const m = num(g[k][ini - 1]);
          if (m == null) { if (linhas.length) break; continue; }
          linhas.push({ mes: serialIso(m), v: g[k].slice(ini, fim + 1).map((x) => arred(num(x) ?? 0)) });
        }
        return linhas;
      };
      out.qualidades = { colunas: g[iH].slice(ini1, fim1 + 1).map((x) => String(x).trim()), com: ler(ini1, fim1), sem: ler(ini2, fim2) };
    }
  }
  const comp = lerComponentesQualidade(g);
  if (comp) out.componentes = comp;
  return out;
}

// Blocos por qualidade (Arábica) da aba Physical Position: a cada bloco, a qualidade
// exportável na coluna B e a de low grade na G, com estoque (só no 1º mês), compras,
// vendas de exportação e vendas internas por mês. A matriz por qualidade é o
// acumulado desses quatro; guardá-los separados permite escolher quais entram.
// Devolve { meses: [iso], q: { BCSW: { inventory: [], purchases: [], exp_sales: [], domestic_sales: [] } } }
const COMPONENTES = ["inventory", "purchases", "exp_sales", "domestic_sales"];
function lerComponentesQualidade(g) {
  const out = { meses: null, q: {} };
  for (let i = 0; i + 2 < g.length; i++) {
    const l = g[i], sub = g[i + 1] ?? [];
    if (norm(l[0]) !== "ARABICA" || !String(l[1] ?? "").trim() || norm(sub[1]) !== "INVENTORY" || !/^EXPORTABLE/.test(norm(sub[0]))) continue;
    const lados = [[1, String(l[1]).trim()], [6, String(l[6] ?? "").trim()]].filter(([, q]) => q && !out.q[q]);
    const meses = [];
    const vals = Object.fromEntries(lados.map(([, q]) => [q, Object.fromEntries(COMPONENTES.map((k) => [k, []]))]));
    for (let k = i + 2; k < g.length && num(g[k][0]) != null; k++) {
      meses.push(serialIso(g[k][0]));
      for (const [c, q] of lados) COMPONENTES.forEach((comp, j) => vals[q][comp].push(arred(num(g[k][c + j]) ?? 0)));
    }
    if (!meses.length) continue;
    out.meses ??= meses;
    if (meses.length !== out.meses.length) continue; // bloco fora do padrão: fica de fora
    Object.assign(out.q, vals);
  }
  return out.meses && Object.keys(out.q).length ? out : null;
}

// Componentes por padrão calculados direto das abas base, com as regras das fórmulas
// da aba Physical Position (SUMIFS por espécie, padrão e mês de EOM; só os meses da
// lista). A planilha só monta a matriz da Arábica; o Conilon sai daqui:
//  - compras: parte exportável no padrão do contrato, quebra no "Low Grades Code" (BC16);
//  - estoque: sacas de 60 kg dos lotes (a planilha não separa catado/consumo no Conilon);
//  - vendas de exportação e internas: saldo pelo EOM Ship.
// soExportavel reproduz a parte exportável da Arábica (usada para conferir com a planilha).
const FORNECEDOR_PROPRIO = "AMERICAN COFFEE CORPORATION";
export function componentesPorEspecie(gAba, meses, especie, { soExportavel = false, itens = null } = {}) {
  const idxMes = new Map(meses.map((m, i) => [m.slice(0, 7), i]));
  const mesDe = (v) => (num(v) == null ? null : idxMes.get(serialIso(v).slice(0, 7)) ?? null);
  const daEspecie = (v) => norm(v) === norm(especie);
  const q = {};
  // id = [tipo, chave, parceiro]: com `itens`, guarda também cada linha que entrou na conta
  const soma = (padrao, comp, i, v, id) => {
    const p = String(padrao ?? "").trim();
    if (!p || i == null || !v) return;
    q[p] ??= Object.fromEntries(COMPONENTES.map((k) => [k, meses.map(() => 0)]));
    q[p][comp][i] += v;
    if (itens && id) itens.push([p, COMPONENTES.indexOf(comp), i, ...id, arred(v)]);
  };
  // percorre a aba pelas colunas pedidas (pelo título); aba sem alguma delas fica de fora
  const ler = (aba, cols, fn) => {
    const g = gAba(aba) ?? [];
    const cab = (g[0] ?? []).map(norm);
    const ix = cols.map((c) => cab.indexOf(norm(c)));
    if (ix.some((i) => i < 0)) return;
    for (const r of g.slice(1)) if (!vazia(r)) fn(...ix.map((i) => r[i]));
  };
  const v0 = (v) => num(v) ?? 0;
  ler(ABAS.inventory, ["Espécie", "Padrão", "EXP", "Sacas 60kg", "Lote/Guia", "Armazém"], (e, p, exp, total, lote, arm) => {
    if (daEspecie(e)) soma(p, "inventory", 0, v0(soExportavel ? exp : total), ["e", lote, arm]);
  });
  ler(ABAS.purchases, ["Fornecedor", "Padrão", "Espécie", "EOM Ship/Paym", "EXP Bags Balance", "LG Bags Balance", "Low Grades Code", "Contrato"], (f, p, e, m, exp, lg, cod, ctr) => {
    if (!daEspecie(e) || norm(f) === FORNECEDOR_PROPRIO) return;
    const i = mesDe(m);
    soma(p, "purchases", i, v0(exp), ["c", ctr, f]);
    if (!soExportavel) soma(cod, "purchases", i, v0(lg), ["c", ctr, f]);
  });
  ler(ABAS.expsales, ["Padrão", "Espécie", "Quality Group", "EOM Ship", "Balance bags", "Contrato", "Importador"], (p, e, grupo, m, v, ctr, imp) => {
    if (daEspecie(e) && (!soExportavel || norm(grupo) === "EXP")) soma(p, "exp_sales", mesDe(m), -v0(v), ["v", ctr, imp]);
  });
  ler(ABAS.intsales, ["Padrão", "Espécie", "Quality Group", "EOM Ship", "A Entregar(Sc)", "Contrato", "Cliente"], (p, e, grupo, m, v, ctr, cli) => {
    if (daEspecie(e) && (!soExportavel || norm(grupo) === "EXP")) soma(p, "domestic_sales", mesDe(m), -v0(v), ["i", ctr, cli]);
  });
  for (const comps of Object.values(q)) for (const k of COMPONENTES) comps[k] = comps[k].map(arred);
  return Object.keys(q).length ? { meses, q } : null;
}

// Contratos abertos que ficam FORA da Physical Position (long/short): a matriz soma por mês
// (fim do mês da data do contrato), então contrato sem data, ou com data antes do primeiro
// mês / depois do último, some da conta. Mesmas colunas que a matriz usa, nas duas fontes.
// motivo: "sem_data" · "antes" (do primeiro mês) · "depois" (do último) · "sem_padrao"
//   · "padrao_fora": padrão sem coluna na matriz da Arábica (ex.: BC14, que é de Conilon) — some tudo
//     (na compra, a quebra ainda vai para o Low Grades Code: some só a parte exportável)
//   · "parte_exp": compra de padrão low grade (BC8–BC13) com quebra < 100%: a parte exportável
//     não tem bloco exportável na planilha e some (só a quebra entra, no Low Grades Code)
// padroes (Arábica): os padrões da matriz, de resumo.fisica.componentes.q
const FORA_MATRIZ = [
  // [tipo, aba, data mostrada, mês usado pela matriz, saldo, contrato, parceiro]
  ["c", "purchases", "Vencimento", "EOM Ship/Paym", "A Entregar BC", "Contrato", "Fornecedor"],
  ["v", "expsales", "Embarque", "EOM Ship", "Balance bags", "Contrato", "Importador"],
  ["i", "intsales", "Prev. Embarque", "EOM Ship", "A Entregar(Sc)", "Contrato", "Cliente"],
];
export function foraDaMatriz(gAba, meses, padroes = null) {
  if (!meses?.length) return [];
  const chaves = new Set(meses.map((m) => m.slice(0, 7)));
  const primeiro = meses[0].slice(0, 7), ultimo = meses.at(-1).slice(0, 7);
  // Arábica: cada bloco da planilha tem um padrão exportável e um low grade
  const validos = padroes?.length ? new Set(padroes.map(norm)) : null;
  const ladoExp = validos && new Set([...validos].filter((p) => GRUPO_POR_PADRAO[p] === "EXP"));
  const fora = [];
  for (const [tipo, k, cData, cMes, cSaldo, cCtr, cParc] of FORA_MATRIZ) {
    const g = gAba(ABAS[k]) ?? [];
    const cab = (g[0] ?? []).map(norm);
    const ix = [cData, cMes, cSaldo, cCtr, cParc, "Padrão", "Espécie", "EXP Bags Balance"].map((c) => cab.indexOf(norm(c)));
    if (ix.slice(1, 4).some((i) => i < 0)) continue; // aba sem as colunas da matriz
    for (const r of g.slice(1)) {
      if (vazia(r)) continue;
      const [dt, m, saldo, ctr, parc, padrao, esp, expBags] = ix.map((i) => (i < 0 ? null : r[i]));
      let sacas = num(saldo) ?? 0;
      // só contrato aberto; menos de 5 sc é resíduo de peso (mesma tolerância do "o que mudou")
      if (sacas < 5 || !String(ctr ?? "").trim()) continue;
      const especie = norm(esp).startsWith("CONILON") ? "C" : norm(esp).startsWith("AR") ? "A" : null;
      if (!especie) continue;
      // data em branco vira 0 (ou 31, o EOMONTH do zero) na planilha
      const mesIso = num(m) != null && num(m) > 366 ? serialIso(m).slice(0, 7) : null;
      let motivo = !String(padrao ?? "").trim() ? "sem_padrao"
        : !mesIso ? "sem_data" : chaves.has(mesIso) ? null : mesIso < primeiro ? "antes" : mesIso > ultimo ? "depois" : null;
      // padrão que a matriz da Arábica não tem (só com a lista de padrões da matriz)
      if (!motivo && especie === "A" && validos) {
        const p = norm(padrao);
        if (tipo !== "c") { if (!validos.has(p)) motivo = "padrao_fora"; }
        else if (!ladoExp.has(p) && norm(parc) !== FORNECEDOR_PROPRIO) {
          // compra: só a parte exportável se perde (a quebra vai para o Low Grades Code)
          const perdida = num(expBags) ?? 0;
          if (perdida >= 5) { motivo = validos.has(p) ? "parte_exp" : "padrao_fora"; sacas = perdida; }
        }
      }
      if (!motivo) continue;
      fora.push({ tipo, contrato: String(ctr).trim(), parceiro: parc == null ? null : String(parc).trim(), padrao: padrao == null ? null : String(padrao).trim(),
        especie, sacas: arred(sacas), data: num(dt) != null && num(dt) > 366 ? serialIso(dt) : null, motivo });
    }
  }
  return fora.sort((a, b) => b.sacas - a.sacas);
}

// texto da notificação (sino); null quando todos os contratos abertos entram na matriz
export function textoForaDaMatriz(fora, fmtN = (v) => v.toLocaleString("en-US", { maximumFractionDigits: 0 })) {
  if (!fora?.length) return null;
  const total = fora.reduce((s, x) => s + x.sacas, 0);
  const lista = fora.slice(0, 4).map((x) => `${x.contrato} ${fmtN(Math.round(x.sacas))}`).join(", ");
  return `Out of the long/short: ${fora.length} open ${fora.length === 1 ? "contract" : "contracts"} (${fmtN(Math.round(total))} bags) without a valid date or with a standard that has no column (${lista}${fora.length > 4 ? ", …" : ""}). Fix them in Digisul`;
}

// Variation: Previous → movimentos do dia → posição atual, por grupo
const NOMES_VARIACAO = { ARABICA: "arabica", CONILON: "robusta", EXP: "exportable", "LOW GRADE": "lowgrade" };
export function lerVariacao(g) {
  const out = {};
  for (let i = 0; i < g.length; i++) {
    for (let c = 0; c < g[i].length; c++) {
      const chave = NOMES_VARIACAO[norm(g[i][c])];
      if (!chave || out[chave] || !norm(g[i][c + 1]).startsWith("NET DIFF")) continue;
      const itens = [];
      let total = null;
      for (let k = i + 1; k < g.length; k++) {
        const r = g[k], rot = String(r[c] ?? "").trim(), d = num(r[c + 1]), o = num(r[c + 2]);
        if (rot) { if (d != null || o != null) itens.push({ rotulo: rot, diff: arred(d ?? 0), outright: arred(o ?? 0) }); continue; }
        if (d != null || o != null) total = { diff: arred(d ?? 0), outright: arred(o ?? 0) };
        break;
      }
      if (total && itens.length) out[chave] = { itens, total };
    }
  }
  return out;
}

// Contratos: só as colunas usadas no portal, e só o que está em aberto
export const DETALHES = {
  purchases: {
    aba: ABAS.purchases,
    cols: [["contrato", "Contrato"], ["fornecedor", "Fornecedor"], ["modalidade", "Modalidade CTR"], ["sacas", "Sacas Total", "n"],
      ["emissao", "Emissão", "d"], ["prev_entrega", "Prev. de Entrega", "d"], ["a_entregar", "A Entregar BC", "n"],
      ["padrao", "Padrão"], ["bebida", "Bebida"], ["peneira", "Peneira"], ["preco", "Média Final (R$)", "n"], ["a_pagar", "A Pagar (R$)", "n"],
      ["status_fix", "Status Fixação"], ["bolsa", "Bolsa"], ["mes_bolsa", "Mês Bolsa", "d"], ["diferencial", "Diferencial", "n"],
      ["a_fixar", "Qtd, a Fixar", "n"], ["fixador", "Fixador"], ["lotes", "Qtd. Lotes", "n"], ["lotes_fixados", "Lotes Fixado", "n"],
      ["lotes_a_fixar", "Lotes a Fixar", "n"], ["certificador", "Certificador"], ["especie", "Espécie"], ["safra", "Safra"],
      // sacas do contrato e entregue: alerta de saldo acima do contrato (opcionais: a planilha antiga não tem)
      ["sacas_ctr", "Sacas", "n"], ["entregue", "Entregue(Sc)", "n"]],
    opcionais: ["sacas_ctr", "entregue"],
    aberto: (r) => r.a_entregar > 0 || r.a_fixar > 0 || r.a_pagar > 1,
  },
  expsales: {
    aba: ABAS.expsales,
    cols: [["contrato", "Contrato"], ["importador", "Importador"], ["embarque", "Embarque", "d"], ["sacas", "Sacas", "n"],
      ["a_fixar", "Qtd. a Fixar (sc)", "n"], ["status_fix", "Status Fixação"], ["bolsa", "Bolsa"], ["fixar_mes", "Fixar Mês", "d"],
      ["fixador", "Opção de Fixação"], ["lotes", "Qtd. Lotes", "n"], ["lotes_fixados", "Lotes Fixado", "n"], ["lotes_a_fixar", "Lotes a Fixar", "n"],
      ["diferencial", "Diferencial", "n"], ["vlr_final", "Vlr. Final", "n"], ["unidade", "Unidade"], ["padrao", "Padrão"], ["peneira", "Peneira"],
      ["prev_carga", "Prev. Carga", "d"], ["saldo", "Saldo (sc)", "n"], ["certificacao", "Certificação"], ["incoterm", "Incoterm"],
      ["especie", "Espécie"], ["safra", "Safras"]],
    aberto: (r) => r.saldo > 0 || r.a_fixar > 0,
  },
  intsales: {
    aba: ABAS.intsales,
    cols: [["contrato", "Contrato"], ["cliente", "Cliente"], ["emissao", "Emissão", "d"], ["sacas", "Sacas Total", "n"],
      ["a_entregar", "A Entregar(Sc)", "n"], ["preco", "Unitário R$", "n"], ["a_receber", "A Receber (R$)", "n"],
      ["status_fix", "Status Fixação"], ["bolsa", "Bolsa"], ["fixar_mes", "Fixar Mês", "d"], ["a_fixar", "Qtd, a Fixar", "n"],
      ["fixador", "Fixador"], ["lotes", "Qtd. Lotes", "n"], ["lotes_fixados", "Lotes Fixado", "n"], ["lotes_a_fixar", "Lotes a Fixar", "n"],
      ["padrao", "Padrão"], ["peneira", "Peneira"],
      ["prev_embarque", "Prev. Embarque", "d"], ["modalidade", "Modalidade CTR"], ["especie", "Espécie"], ["safra", "Safra"],
      ["sacas_ctr", "Sacas", "n"], ["entregue", "Entregue", "n"]],
    opcionais: ["sacas_ctr", "entregue"],
    aberto: (r) => r.a_entregar > 0 || r.a_fixar > 0 || r.a_receber > 1,
  },
  // histórico para os cards "crop over crop": vendas realizadas (com BL) e todas as compras
  vendas: {
    aba: ABAS.expsales,
    cols: [["contrato", "Contrato"], ["alertas", "Alertas"], ["referencia", "Referência"], ["sacas", "Sacas", "n"], ["saida", "Saída (sc)", "n"],
      ["data_bl", "Data BL", "d"], ["safra", "Safras"], ["padrao", "Padrão"], ["peneira", "Peneira"], ["grupo", "Quality Group"], ["especie", "Espécie"],
      ["bolsa", "Bolsa"], ["unidade", "Unidade"], ["diferencial", "Diferencial", "n"], ["vlr_final", "Vlr. Final", "n"],
      ["valor_usd", "Valor Contrato (US$)", "n"], ["saldo", "Saldo (sc)", "n"], ["prev_carga", "Prev. Carga", "d"], ["embarque", "Embarque", "d"],
      // painel de diferenciais médios: por data de inclusão ou por mês de embarque (EOM Ship)
      ["inclusao", "Data de Inclusão", "d"], ["eom_ship", "EOM Ship", "d"]],
    // realizadas (com BL) e as que ainda têm saldo a embarcar
    aberto: (r) => !!r.data_bl || r.saldo > 0,
  },
  // Dashboard Commercial (era o Power BI): a aba ExpSales inteira, como o fExpSales de lá
  comercial: {
    aba: ABAS.expsales,
    cols: [["contrato", "Contrato"], ["alertas", "Alertas"], ["referencia", "Referência"], ["embarque", "Embarque", "d"],
      ["padrao", "Padrão"], ["peneira", "Peneira"], ["especie", "Espécie"], ["sacas", "Sacas", "n"], ["saida", "Saída (sc)", "n"],
      ["saldo", "Saldo (sc)", "n"], ["diferencial", "Diferencial", "n"], ["inclusao", "Data de Inclusão", "d"], ["emissao", "Emissão", "d"],
      ["qualidade", "Qualidade"],
      // preço de cada contrato (aba Contracts do Dashboard Sales)
      ["status_fix", "Status Fixação"], ["bolsa", "Bolsa"], ["fixar_mes", "Fixar Mês", "d"], ["vlr_fixado", "Vlr. Fixado", "n"],
      ["vlr_final", "Vlr. Final", "n"], ["unidade", "Unidade"], ["importador", "Importador"]],
    opcionais: ["status_fix", "bolsa", "fixar_mes", "vlr_fixado", "vlr_final", "unidade", "importador"],
    aberto: () => true,
  },
  // Dashboard Purchases, aba Domestic Sales: todas as vendas internas (a IntSales inteira,
  // não só as em aberto como em "intsales")
  vendas_internas: {
    aba: ABAS.intsales,
    cols: [["contrato", "Contrato"], ["cliente", "Cliente"], ["emissao", "Emissão", "d"], ["safra", "Safra"], ["sacas", "Sacas Total", "n"],
      ["a_entregar", "A Entregar(Sc)", "n"], ["padrao", "Padrão"], ["peneira", "Peneira"], ["especie", "Espécie"], ["bolsa", "Bolsa"],
      ["modalidade", "Modalidade CTR"], ["preco", "Unitário R$", "n"], ["valor", "Total Venda R$", "n"], ["diferencial", "Diferencial", "n"],
      ["vencimento", "1° Vencimento", "d"], ["prev_embarque", "Prev. Embarque", "d"]],
    opcionais: ["valor", "diferencial", "vencimento"],
    aberto: (r) => r.sacas > 0,
  },
  compras: {
    aba: ABAS.purchases,
    cols: [["contrato", "Contrato"], ["fornecedor", "Fornecedor"], ["emissao", "Emissão", "d"], ["safra", "Safra"], ["sacas", "Sacas Total", "n"],
      ["padrao", "Padrão"], ["especie", "Espécie"], ["bolsa", "Bolsa"], ["modalidade", "Modalidade CTR"], ["diferencial", "Diferencial", "n"],
      ["preco", "Média Final (R$)", "n"], ["valor", "Valor Final (R$)", "n"]],
    aberto: (r) => !!r.safra && r.sacas > 0,
  },
  inventory: {
    aba: ABAS.inventory,
    cols: [["lote", "Lote/Guia"], ["tipo", "Tipo"], ["sacas", "Sacas 60kg", "n"], ["padrao", "Padrão"], ["bebida", "Bebida"],
      ["peneiras", "Peneiras"], ["especie", "Espécie"], ["safra", "Safra"], ["armazem", "Armazém"], ["filial", "Filial"],
      ["certificador", "Certificador"], ["custo", "Custo R$", "n"], ["entrada", "Data Entrada", "d"], ["contrato", "Contrato"]],
    aberto: () => true,
  },
};

export function lerDetalhe(g, def) {
  const cab = (g[0] ?? []).map(norm);
  const idx = def.cols.map(([k, titulo, tipo]) => {
    const i = cab.indexOf(norm(titulo));
    // coluna opcional ausente (ex.: planilha antiga): o campo fica vazio em vez de barrar o upload
    if (i < 0 && !def.opcionais?.includes(k)) throw new Error(`"${def.aba}": column "${titulo}" not found.`);
    return [k, i, tipo];
  });
  const linhas = [];
  for (const r of g.slice(1)) {
    if (vazia(r) || String(r[idx[0][1]] ?? "").trim() === "") continue;
    const o = {};
    for (const [k, i, tipo] of idx) {
      const v = r[i];
      o[k] = tipo === "n" ? (num(v) == null ? null : arred(v))
        : tipo === "d" ? (num(v) == null ? null : serialIso(v))
        : (v == null || String(v).trim() === "" ? null : String(v).trim());
    }
    if (def.aberto(o)) linhas.push(o);
  }
  return linhas;
}

// Resumo e contratos a partir das grades das abas (mesma leitura nos dois caminhos)
export function montarPosition(gAba) {
  const gTermM = gAba(ABAS.termm);
  const serial = num(gTermM[0]?.[0]);
  if (serial == null) throw new Error(`"${ABAS.termm}": the "updated as of" date in cell A1 was not found.`);
  const termm = lerTermM(gTermM);
  const resumo = {
    versao: 1,
    termm,
    fisica: lerFisica(gAba(ABAS.fisica)),
    variacao: lerVariacao(gAba(ABAS.variacao)),
    kpis: Object.fromEntries(Object.entries(termm).map(([k, b]) => [k, { diff: b.total.net_diff, outright: b.total.net_outright }])),
  };
  // matriz por padrão do Conilon (a planilha só tem a da Arábica); nunca impede o resto
  try {
    const meses = resumo.fisica.componentes?.meses;
    const conilon = meses && componentesPorEspecie(gAba, meses, "CONILON");
    if (conilon) resumo.fisica.conilon = conilon;
  } catch (e) { /* segue sem o Conilon */ }
  // contratos abertos que não entram no long/short (sem data, data fora do período ou sem padrão)
  try {
    const meses = resumo.fisica.componentes?.meses;
    if (meses) resumo.fisica.fora = foraDaMatriz(gAba, meses, Object.keys(resumo.fisica.componentes.q ?? {}));
  } catch (e) { /* segue sem o alerta */ }
  const detalhes = Object.fromEntries(Object.entries(DETALHES).map(([k, def]) => [k, lerDetalhe(gAba(def.aba), def)]));
  return { data_ref: serialIso(serial), resumo, detalhes };
}

// =====================================================================
// O QUE MUDOU DESDE A VERSÃO ANTERIOR
// =====================================================================
// Cada versão guarda uma "pegada" compacta dos contratos e lotes (resumo.pegada) e
// a lista do que mudou contra a última versão de um dia anterior (resumo.alteracoes).
const GRUPO_POR_PADRAO = {
  BCSW: "EXP", "BC+": "EXP", BC1: "EXP", BC2: "EXP", BC3: "EXP", BC4: "EXP", BC5: "EXP", BC6: "EXP", BC7: "EXP", BC17: "EXP",
  BC8: "LOW GRADE", BC9: "LOW GRADE", BC10: "LOW GRADE", BC11: "LOW GRADE", BC12: "LOW GRADE", BC13: "LOW GRADE",
  BC14: "CONILON", BC15: "CONILON", BC16: "CONILON",
};
const especieCurta = (v) => (norm(v).startsWith("CONILON") ? "C" : "A");

// [chave, parceiro, padrão, espécie (A/C), quantidade física, sacas a fixar]
export function pegadaPosition(det) {
  const q = (v) => arred(v ?? 0);
  return {
    c: (det.purchases ?? []).map((r) => [r.contrato, r.fornecedor, r.padrao, especieCurta(r.especie), q(r.a_entregar), q(r.a_fixar)]),
    v: (det.expsales ?? []).map((r) => [r.contrato, r.importador, r.padrao, especieCurta(r.especie), q(r.saldo), q(r.a_fixar)]),
    i: (det.intsales ?? []).map((r) => [r.contrato, r.cliente, r.padrao, especieCurta(r.especie), q(r.a_entregar), q(r.a_fixar)]),
    e: (det.inventory ?? []).map((r) => [r.lote, r.contrato, r.padrao, especieCurta(r.especie), q(r.sacas), 0]),
  };
}

// tipo: c compras · v vendas exportação · i vendas internas · e estoque
// efeito = mudança na posição física (vendas entram com sinal trocado)
const MOTIVOS = {
  c: ["New purchase", "Delivered / closed", "Delivery", "Increase"],
  v: ["New sale", "Shipped / closed", "Shipment", "Increase"],
  i: ["New sale", "Delivered / closed", "Delivery", "Increase"],
  e: ["New lot", "Lot out", "Lot reduced", "Lot increased"],
};
// Família do contrato: número base, sem o sufixo de divisão do Digisul
// (BRAS-0123/26-1 → BRAS-0123/26 · BRC-0540/26C → BRC-0540/26).
export const familiaContrato = (k) => String(k ?? "").trim().toUpperCase().replace(/^(.+\/\d{2})(?:-\d{1,3}|-?[A-Z]{1,2})$/, "$1");

// Fixação perdida: a fixação só anda para frente, então as sacas a fixar de uma família
// não deveriam subir além do que entrou de contrato novo. Pega o contrato dividido no
// Digisul que não levou a fixação e o contrato "desfixado".
// perdida = Δ a fixar − máx(0, Δ sacas); alerta a partir de 5 sc.
const TOL_FIX = 5;
function fixacaoPerdida(atual, anterior) {
  const perdas = [];
  for (const tipo of ["c", "v", "i"]) {
    const fams = new Map();
    for (const [lista, lado] of [[anterior[tipo] ?? [], "b"], [atual[tipo] ?? [], "a"]]) {
      for (const x of lista) {
        const f = familiaContrato(x[0]);
        const g = fams.get(f) ?? fams.set(f, { b: { q: 0, fx: 0 }, a: { q: 0, fx: 0 }, ct: new Map() }).get(f);
        g[lado].q += x[4] ?? 0; g[lado].fx += x[5] ?? 0;
        const c = g.ct.get(x[0]) ?? g.ct.set(x[0], { chave: x[0], x, antes: null, agora: null }).get(x[0]);
        c[lado === "b" ? "antes" : "agora"] = x[5] ?? 0;
        if (lado === "a") c.x = x;
      }
    }
    for (const [familia, g] of fams) {
      const perdida = arred((g.a.fx - g.b.fx) - Math.max(0, g.a.q - g.b.q));
      if (perdida < TOL_FIX) continue;
      const contratos = [...g.ct.values()].filter((c) => (c.agora ?? 0) - (c.antes ?? 0) >= TOL_FIX || (c.antes == null && c.agora > 0))
        .map((c) => ({ chave: c.chave, antes: c.antes, agora: c.agora }));
      const x = [...g.ct.values()].find((c) => c.agora != null)?.x ?? [...g.ct.values()][0].x;
      perdas.push({ tipo, familia, parceiro: x[1], padrao: x[2], especie: x[3], grupo: GRUPO_POR_PADRAO[norm(x[2])] ?? null,
        antes: arred(g.b.fx), agora: arred(g.a.fx), sacas_antes: arred(g.b.q), sacas_agora: arred(g.a.q), perdida, contratos });
    }
  }
  return perdas.sort((a, b) => b.perdida - a.perdida);
}

// texto da notificação (sino); null quando não há fixação perdida
export function textoFixacaoPerdida(alt, fmtN = (v) => v.toLocaleString("en-US", { maximumFractionDigits: 0 })) {
  const l = alt?.fixacao_perdida ?? [];
  if (!l.length) return null;
  const total = l.reduce((s, p) => s + p.perdida, 0);
  return `Fixation lost: ${fmtN(Math.round(total))} bags back to "to fix" without a new trade (${l.map((p) => `${p.familia} ${fmtN(Math.round(p.perdida))}`).join(", ")}). Check the fixation in Digisul`;
}

// Café sem contrapartida (a partir dos itens de alteracoes). Por grupo (Exportável, Low Grade, Conilon),
// o café que saiu tem de ir para algum lugar:
//   origens = lotes que saíram + compras que baixaram o "a entregar" sem lote novo ligado a elas
//   destinos = vendas que baixaram (por família de contrato: divisão não conta) + lotes novos que não
//              vieram de compra (ligas, rebenefício)
//   sem contrapartida = origens − destinos
// positivo: café saiu do estoque/compra e nenhuma venda baixou (some do net diff);
// negativo: venda baixou ou lote apareceu sem origem. A compra que vai direto para o embarque
// (compra baixa e venda baixa no mesmo dia) se anula. Só acusa a partir de TOL_SEM sacas.
const TOL_SEM = 50;
const ESPECIE_GRUPO = { EXP: "A", "LOW GRADE": "A", CONILON: "C" };
// subconjunto de itens (sacas) que soma alvo ± margem; null se não houver (até 24 itens, somas inteiras)
function subconjunto(itens, alvo, margem) {
  const lista = itens.slice(0, 24), max = Math.round(alvo + margem);
  let somas = new Map([[0, []]]);
  for (let i = 0; i < lista.length; i++) {
    const q = Math.round(lista[i].sacas);
    if (q <= 0) continue;
    const novas = new Map(somas);
    for (const [s, idx] of somas) {
      const t = s + q;
      if (t > max || novas.has(t)) continue;
      const usa = [...idx, i];
      if (Math.abs(t - alvo) <= margem) return usa.map((k) => lista[k]);
      novas.set(t, usa);
    }
    somas = novas;
  }
  return null;
}
// casa origens com destinos: 1:1, depois uma origem = soma de destinos, depois um destino = soma de origens
function casarQuantidades(origens, destinos, tol) {
  const O = [...origens].sort((a, b) => b.sacas - a.sacas), D = [...destinos].sort((a, b) => b.sacas - a.sacas);
  const tira = (lista, itens) => itens.forEach((x) => lista.splice(lista.indexOf(x), 1));
  for (const o of [...O]) {
    const d = D.find((x) => Math.abs(x.sacas - o.sacas) <= tol(o.sacas));
    if (d) { tira(D, [d]); tira(O, [o]); }
  }
  for (const o of [...O]) {
    const sub = D.length > 1 ? subconjunto(D, o.sacas, tol(o.sacas)) : null;
    if (sub?.length > 1) { tira(D, sub); tira(O, [o]); }
  }
  for (const d of [...D]) {
    const sub = O.length > 1 ? subconjunto(O, d.sacas, tol(d.sacas)) : null;
    if (sub?.length > 1) { tira(O, sub); tira(D, [d]); }
  }
  return [O, D];
}
export function semContrapartida(alt) {
  const movs = (alt?.itens ?? []).filter((x) => !x.fixacao);
  if (!movs.length) return [];
  const lotes = movs.filter((x) => x.tipo === "e");
  const tol = (q) => Math.max(5, Math.abs(q) * 0.01);
  const g0 = (x) => x.grupo ?? null;
  // compras: baixa líquida por família contra os lotes novos ligados a ela (lote.contrato = compra)
  const usados = new Set(), sobra = new Map(), comprasSemLote = [];
  const famC = new Map();
  for (const x of movs.filter((y) => y.tipo === "c")) {
    const f = familiaContrato(x.chave);
    const o = famC.get(f) ?? famC.set(f, { familia: f, d: 0, itens: [] }).get(f);
    o.d += x.antes - x.agora; o.itens.push(x);
  }
  for (const o of famC.values()) {
    const ligados = lotes.filter((l) => l.efeito > 0 && l.parceiro && familiaContrato(l.parceiro) === o.familia);
    const entrou = ligados.reduce((s, l) => s + l.efeito, 0);
    ligados.forEach((l) => usados.add(l));
    const x = o.itens[0];
    if (o.d - entrou >= 0.5) {
      comprasSemLote.push({ tipo: "c", chave: o.familia, parceiro: x.parceiro, padrao: x.padrao, grupo: g0(x), sacas: arred(o.d - entrou),
        nota: entrou ? `to deliver −${arred(o.d)}, lots in ${arred(entrou)}` : `to deliver ${o.itens.map((c) => `${c.antes} → ${c.agora}`).join(", ")}` });
    }
    // lote de compra além da baixa (café de entrega anterior): conta como destino livre
    if (entrou - Math.max(0, o.d) >= 0.5) {
      const g = g0(ligados[0]);
      sobra.set(g, (sobra.get(g) ?? 0) + entrou - Math.max(0, o.d));
    }
  }
  const res = [];
  for (const grupo of [...new Set(movs.map(g0))]) {
    const doG = movs.filter((x) => g0(x) === grupo);
    const saiu = doG.filter((x) => x.tipo === "e" && x.efeito < 0)
      .map((l) => ({ tipo: "e", chave: l.chave, parceiro: l.parceiro, padrao: l.padrao, sacas: arred(-l.efeito), nota: `${l.antes} → ${l.agora}` }));
    const compras = comprasSemLote.filter((c) => c.grupo === grupo);
    const novos = doG.filter((x) => x.tipo === "e" && x.efeito > 0 && !usados.has(x))
      .map((l) => ({ tipo: "e", chave: l.chave, parceiro: l.parceiro, padrao: l.padrao, sacas: arred(l.efeito), nota: `${l.antes} → ${l.agora}` }));
    // vendas: baixa líquida por família (venda dividida não é embarque)
    const famV = new Map();
    for (const x of doG.filter((y) => y.tipo === "v" || y.tipo === "i")) {
      const f = `${x.tipo}|${familiaContrato(x.chave)}`;
      const o = famV.get(f) ?? famV.set(f, { tipo: x.tipo, chave: familiaContrato(x.chave), parceiro: x.parceiro, padrao: x.padrao, sacas: 0 }).get(f);
      o.sacas += x.antes - x.agora;
    }
    const vendas = [...famV.values()].filter((o) => o.sacas >= 0.5).map((o) => ({ ...o, sacas: arred(o.sacas) }));
    const soma = (l) => l.reduce((s, x) => s + x.sacas, 0);
    const qOrig = soma(saiu) + soma(compras), qDest = soma(vendas) + soma(novos) + (sobra.get(grupo) ?? 0);
    const sem = arred(qOrig - qDest);
    if (Math.abs(sem) < TOL_SEM) continue;
    // tira o que se casa (lote/compra ≈ venda/lote novo, também em somas); o resto é onde procurar
    const [origensLivres, destinosLivres] = casarQuantidades([...saiu, ...compras], [...vendas, ...novos], tol);
    res.push({ grupo, especie: ESPECIE_GRUPO[grupo] ?? doG[0].especie, sem_contrapartida: sem,
      lotes_saiu: arred(soma(saiu)), compras_sem_lote: arred(soma(compras)), vendas: arred(soma(vendas)), lotes_novos: arred(soma(novos) + (sobra.get(grupo) ?? 0)),
      // positivo: origens sem destino (lotes e compras); negativo: destinos sem origem (vendas e lotes novos)
      itens: (sem > 0 ? origensLivres : destinosLivres).sort((a, b) => b.sacas - a.sacas) });
  }
  return res.sort((a, b) => Math.abs(b.sem_contrapartida) - Math.abs(a.sem_contrapartida));
}

// texto da notificação (sino); null quando está tudo casado
export function textoSemContrapartida(alt, fmtN = (v) => v.toLocaleString("en-US", { maximumFractionDigits: 0 })) {
  const fora = semContrapartida(alt).filter((g) => g.sem_contrapartida > 0);
  if (!fora.length) return null;
  const total = fora.reduce((s, g) => s + g.sem_contrapartida, 0);
  const lista = fora.flatMap((g) => g.itens).sort((a, b) => b.sacas - a.sacas).slice(0, 5).map((x) => `${x.chave} ${fmtN(Math.round(x.sacas))}`);
  return `Coffee out without a destination: ${fmtN(Math.round(total))} bags left inventory or purchases and no sale went down (${lista.join(", ")}). Check in Digisul`;
}

export function alteracoesPosition(atual, anterior, desde) {
  if (!atual || !anterior) return null;
  const itens = [];
  for (const [tipo, sinal] of [["c", 1], ["v", -1], ["i", -1], ["e", 1]]) {
    const ma = new Map((atual[tipo] ?? []).map((x) => [x[0], x])), mb = new Map((anterior[tipo] ?? []).map((x) => [x[0], x]));
    for (const k of new Set([...ma.keys(), ...mb.keys()])) {
      const a = ma.get(k), b = mb.get(k), x = a ?? b;
      const base = { tipo, chave: k, parceiro: x[1], padrao: x[2], especie: x[3], grupo: GRUPO_POR_PADRAO[norm(x[2])] ?? null };
      const qa = a ? a[4] : 0, qb = b ? b[4] : 0;
      if (Math.abs(qa - qb) >= 0.5) {
        const [novo, saiu, menos, mais] = MOTIVOS[tipo];
        itens.push({ ...base, antes: qb, agora: qa, efeito: arred(sinal * (qa - qb)), motivo: !b ? novo : !a ? saiu : qa < qb ? menos : mais });
      }
      // fixação: sacas a fixar que diminuíram (ou aumentaram) no mesmo contrato
      if (tipo !== "e" && a && b && Math.abs(a[5] - b[5]) >= 5) { // menos de 5 sc é ajuste de peso
        itens.push({ ...base, fixacao: true, antes: b[5], agora: a[5], efeito: 0, motivo: a[5] < b[5] ? "Fixation" : "More to fix" });
      }
    }
  }
  return { desde, itens, fixacao_perdida: fixacaoPerdida(atual, anterior) };
}

// =====================================================================
// PRAZO DE FIXAÇÃO
// =====================================================================
// Prazo de fixação = First Notice Day (FND) estimado do mês da bolsa:
// N dias úteis antes do 1º dia útil do mês (feriados não considerados).
// NY (Coffee "C"): 7 dias úteis · Londres (Robusta): 4 · outras bolsas: 1º dia útil do mês.
const DIAS_FND = { NY: 7, "NEW YORK": 7, LONDRES: 4, LONDON: 4, LDN: 4 };
export const ALERTA_DIAS = 15, AVISO_DIAS = 30;

function primeiroAviso(mesIso, bolsa) {
  const d = new Date(`${mesIso.slice(0, 7)}-01T12:00:00Z`);
  const util = () => d.getUTCDay() % 6 !== 0;
  while (!util()) d.setUTCDate(d.getUTCDate() + 1);
  for (let n = DIAS_FND[norm(bolsa)] ?? 0; n > 0;) { d.setUTCDate(d.getUTCDate() - 1); if (util()) n--; }
  return d.toISOString().slice(0, 10);
}
const diasAte = (iso) => Math.round((new Date(iso + "T12:00:00Z") - new Date(hojeSP() + "T12:00:00Z")) / 864e5);

// mês da bolsa de cada tipo de contrato
export const CAMPO_MES = { purchases: "mes_bolsa", expsales: "fixar_mes", intsales: "fixar_mes" };

// Situação de fixação de um contrato com lotes a fixar (null quando não há o que fixar)
export function prazoFixacao(r, tipo) {
  if (!(r.lotes_a_fixar > 0) || !r[CAMPO_MES[tipo]]) return null;
  const data = primeiroAviso(r[CAMPO_MES[tipo]], r.bolsa);
  const dias = diasAte(data);
  return { data, dias, nivel: dias < 0 ? "vencido" : dias <= ALERTA_DIAS ? "urgente" : dias <= AVISO_DIAS ? "breve" : "ok" };
}

// Contratos/lotes vencidos, em até 15 e em até 30 dias, somando compras e vendas
export function alertasFixacao(detalhes) {
  const r = { vencido: { c: 0, l: 0, tipos: {} }, urgente: { c: 0, l: 0, tipos: {} }, breve: { c: 0, l: 0, tipos: {} } };
  for (const tipo of Object.keys(CAMPO_MES)) {
    for (const linha of detalhes[tipo] ?? []) {
      const p = prazoFixacao(linha, tipo);
      if (!p || !r[p.nivel]) continue;
      r[p.nivel].c++; r[p.nivel].l += linha.lotes_a_fixar;
      r[p.nivel].tipos[tipo] = (r[p.nivel].tipos[tipo] ?? 0) + 1;
    }
  }
  return r;
}

// Texto da notificação (null quando não há nada vencido ou em até 15 dias).
// fmtN: formatação dos números no idioma do portal.
export function textoAlertaFixacao(detalhes, fmtN = (v, d = 0) => v.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d })) {
  const a = alertasFixacao(detalhes);
  const lotes = (v) => (Math.abs(v - Math.round(v)) < 0.05 ? fmtN(Math.round(v)) : fmtN(v, 1));
  const partes = [];
  if (a.vencido.c) partes.push(`${a.vencido.c} ${a.vencido.c === 1 ? "contract" : "contracts"} (${lotes(a.vencido.l)} lots) past the first notice day`);
  if (a.urgente.c) partes.push(`${a.urgente.c} ${a.urgente.c === 1 ? "contract" : "contracts"} (${lotes(a.urgente.l)} lots) due within ${ALERTA_DIAS} days`);
  return partes.length ? `Lots to fix: ${partes.join(" · ")}` : null;
}

// Saldo acima do contrato: contrato em aberto cujo entregue + a entregar passa das sacas
// contratadas — já entregou tudo e ainda tem saldo, ou o saldo é maior que o contrato.
// Ex.: BRC-0695/26, 2.621 sc contratadas e entregues, e um aumento de 5.243 sc no Digisul
// deixou 5.242,67 a entregar. Folga de 1 saca para o arredondamento em BC.
export function saldoAcimaDoContrato(detalhes) {
  const lista = [];
  for (const [tipo, k, parc] of [["c", "purchases", "fornecedor"], ["i", "intsales", "cliente"]]) {
    for (const r of detalhes?.[k] ?? []) {
      if (r.sacas_ctr == null || r.entregue == null || !(r.a_entregar > 1)) continue;
      const excesso = r.entregue + r.a_entregar - r.sacas_ctr;
      if (excesso <= 1) continue;
      lista.push({ tipo, contrato: r.contrato, parceiro: r[parc] ?? null, padrao: r.padrao ?? null, especie: r.especie ?? null,
        sacas: r.sacas_ctr, entregue: r.entregue, a_entregar: r.a_entregar, excesso: arred(excesso),
        tudo_entregue: r.entregue >= r.sacas_ctr - 1 });
    }
  }
  return lista.sort((a, b) => b.excesso - a.excesso);
}

// Texto da notificação (null quando nenhum contrato passa do contratado)
export function textoSaldoAcimaDoContrato(detalhes, fmtN = (v) => v.toLocaleString("en-US", { maximumFractionDigits: 0 })) {
  const l = saldoAcimaDoContrato(detalhes);
  if (!l.length) return null;
  const nomes = l.slice(0, 3).map((x) => x.contrato).join(", ") + (l.length > 3 ? ` +${l.length - 3}` : "");
  return `Balance above the contract: ${l.length} ${l.length === 1 ? "contract" : "contracts"} with ${fmtN(Math.round(l.reduce((s, x) => s + x.excesso, 0)))} bags more than contracted (${nomes})`;
}

// =====================================================================
// PTAX (receita em R$ das vendas de exportação)
// =====================================================================
// PTAX de compra do dia útil anterior ao BL (D-1, a mesma referência da tela de Payments).
const PTAX_URL = (ini, fim) => "https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo("
  + `dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)?@dataInicial='${ini}'&@dataFinalCotacao='${fim}'`
  + "&$top=10000&$format=json&$select=cotacaoCompra,dataHoraCotacao";
const dataBcb = (iso) => `${iso.slice(5, 7)}-${iso.slice(8, 10)}-${iso.slice(0, 4)}`;

export async function aplicarPtax(vendas) {
  const datas = vendas.map((r) => r.data_bl).filter(Boolean).sort();
  if (!datas.length) return 0;
  const ini = new Date(`${datas[0]}T12:00:00Z`);
  ini.setUTCDate(ini.getUTCDate() - 10);
  const res = await fetch(PTAX_URL(dataBcb(ini.toISOString().slice(0, 10)), dataBcb(hojeSP())));
  if (!res.ok) throw new Error(`PTAX ${res.status}`);
  // uma cotação de fechamento por dia, em ordem de data
  const cot = (await res.json()).value.map((c) => [c.dataHoraCotacao.slice(0, 10), c.cotacaoCompra]).sort((a, b) => a[0].localeCompare(b[0]));
  let semPtax = 0;
  for (const r of vendas) {
    if (!r.data_bl) continue;
    // última cotação estritamente antes da data do BL (busca binária)
    let lo = 0, hi = cot.length - 1, achou = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (cot[m][0] < r.data_bl) { achou = m; lo = m + 1; } else hi = m - 1; }
    if (achou >= 0) { r.ptax = cot[achou][1]; r.ptax_data = cot[achou][0]; } else semPtax++;
  }
  return semPtax;
}

// =====================================================================
// DIGISUL → COLUNAS DAS ABAS BASE
// =====================================================================
// As consultas da API não são as mesmas telas que geram a planilha: nomes, formatos e
// algumas regras diferem. Cada função devolve uma linha com os títulos exatos da aba.
// Regras conferidas contra a planilha de 21/10/2026 (diferenças restantes = movimentos do dia).
const MESES = { JAN: 1, FEV: 2, FEB: 2, MAR: 3, ABR: 4, APR: 4, MAI: 5, MAY: 5, JUN: 6, JUL: 7, AGO: 8, AUG: 8,
  SET: 9, SEP: 9, OUT: 10, OCT: 10, NOV: 11, DEZ: 12, DEC: 12 };
const serial = (y, m, d) => Math.round((Date.UTC(y, m - 1, d) - SERIAL0) / 864e5);
// "2026-10-16T00:00:00.000Z" | "2026-10-16" | "31/10/2027" → número de série
function data(v) {
  const s = String(v ?? "").trim();
  let m;
  if ((m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s))) return serial(+m[1], +m[2], +m[3]);
  if ((m = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(s))) return serial(+m[3], +m[2], +m[1]);
  return null;
}
const dataHora = (v) => { const t = v ? Date.parse(v) : NaN; return Number.isNaN(t) ? null : (t - SERIAL0) / 864e5; };
// "Jun/2024" | "Nov 2027" → 1º dia do mês
function mes(v) {
  const m = /^([A-Za-z]{3})[/ ](\d{4})$/.exec(String(v ?? "").trim());
  return m && MESES[m[1].toUpperCase()] ? serial(+m[2], MESES[m[1].toUpperCase()], 1) : null;
}
const n = (v) => (v == null || v === "" ? null : Number(v));
const z = (v) => n(v) ?? 0;
// a consulta de estoque devolve números como texto no formato "1,234.56"
const nt = (v) => (v == null || v === "" ? null : typeof v === "number" ? v : Number(String(v).replace(/,/g, "")));
const zt = (v) => nt(v) ?? 0;
const t = (v) => (v == null || String(v).trim() === "" ? null : String(v).replace(/[\r\n]/g, "").trim());
// a tela de exportação dobra o apóstrofo nos textos livres
const tq = (v) => t(v)?.replace(/'/g, "''") ?? null;
const r2 = (v) => Math.round(v * 100) / 100;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const SACAS_LOTE = { NY: 283.5, LONDRES: 500 / 3 };
const sacasLote = (bolsa) => SACAS_LOTE[norm(bolsa)] ?? null;

function expSales(a) {
  const ton = a.Unidade === "$/Ton.";
  let qf = r2(z(a["Qtd Fixada(sc)"])), qaf = r2(z(a["Qtd a Fixar(sc)"])), ql = z(a["Qtd Lotes"]), lf = z(a["Lotes Fixado"]);
  // totalmente fixado mas a consulta não traz a quantidade fixada: a tela considera o contrato inteiro
  if (a["Status Fixacao"] === "Totalmente Fixado" && qf === 0) {
    qf = r2(z(a.Sacas)); qaf = 0;
    const lote = sacasLote(a.Bolsa);
    ql = lf = lote ? Math.round(qf / lote) : 0;
  }
  return {
    "Contrato": t(a.Contrato), "Importador": t(a.Importador), "Embarque": mes(a.Embarque), "Qz": t(a.Qz),
    "Sacas": r2(z(a.Sacas)), "Qtd. Fixada (sc)": qf, "Qtd. a Fixar (sc)": qaf, "Peso": z(a.Peso),
    "Qtd. Lotes": ql, "Lotes Fixado": lf, "Lotes a Fixar": z(a["Lotes a Fixar"]), "Status Fixação": t(a["Status Fixacao"]),
    "Preço": t(a.Preco), "Bolsa": t(a.Bolsa), "Diferencial": n(a.Diferencial), "Vlr. Fixado": n(a["Vlr Fixado"]),
    // contratos em $/Ton vêm da consulta multiplicados por 100
    "Vlr. Final": ton ? z(a["Vlr Final"]) / 100 : n(a["Vlr Final"]),
    "Comissão US$Cts/Lb": n(a["Comissao USD Cts Lb"]), "Dif. + Comis.": n(a.DifComis), "Unidade": t(a.Unidade),
    "Opção de Fixação": t(a["Opcao de Fixacao"]), "Dias a Fixar": n(a["Dias a fixar"]), "Fixar Mês": mes(a["Fixar Mes"]),
    "Fixação": data(a.Fixacao), "Qualidade": tq(a.Qualidade), "Padrão": t(a.Padrao), "Peneira": t(a.Peneira),
    "Referência": t(a.nom_ref_cli), "Prev. Carga": data(a["Prev Carga"]), "Data Saída": data(a.Data_Saida),
    "Saída (sc)": Math.round(z(a.Saida_sc)), "Devolução": z(a.Devolucao),
    "Saldo (sc)": Math.round(z(a.Sacas) - z(a.Saida_sc) + z(a.Devolucao)),
    "Certificação": t(a.Certificacao || a["ifnull(A.Certificador,'')"]), "Emissão": data(a.Emissao), "Data BL": data(a.Data_BL),
    "Safras": t(a.Safras), "Qtd. Embalagem (Vol.)": n(a.Qtd_Embalagem_Vol), "Incoterm": t(a.Incoterm),
    "Condição": t(a.Condicao), "Alertas": tq(a.Alertas),
    // a tela calcula pelo peso faturado; o valor de registro bate em ~86% (o portal só usa sem preço)
    "Valor Contrato (US$)": r2(z(a.Vlr_Registro)), "Espécie": t(a.Especie), "Data de Inclusão": dataHora(a.Data_Inclusao),
  };
}

// Lotes de peso igual no mesmo contrato: a consulta de compras da API conta um só em "Entregue"
// (ex.: dois lotes de 500 sc e entregue 500; a tela mostra 1.000).
// Aqui fica a soma dos lotes em estoque dos contratos que têm lotes de peso repetido.
function lotesRepetidos(estoque) {
  const porContrato = new Map();
  for (const a of estoque ?? []) {
    const contrato = t(a.Contrato), sacas = z(a.Peso) / (z(a["Peso Padrao_Sc"]) || 60);
    if (!contrato || !(sacas > 0)) continue;
    if (!porContrato.has(contrato)) porContrato.set(contrato, []);
    porContrato.get(contrato).push(sacas);
  }
  const out = new Map();
  for (const [contrato, l] of porContrato) {
    if (new Set(l.map(r2)).size < l.length) out.set(contrato, r2(l.reduce((s, x) => s + x, 0)));
  }
  return out;
}

function purchases(a, repetidos = null) {
  const aFixar = a.Fixacao === "A Fixar";
  const sacasT = r2(z(a.Sacas_Total_BC ?? a["Sacas Total"]));
  // entrega lançada direto como lote na filial: a consulta não soma em "Entregue", a tela sim.
  // Com nota de saída (Devoluções) a entrada foi estornada: vale o "A Entregar" do Digisul
  // (ex.: BRC-0503/26, entrada e saída de 1.280 sc — a tela mostra Entregue 0).
  const entregaPorLote = z(a.Entregue_sc) === 0 && !!a.Filial_do_Lote && z(a.Devoluoes_sc) === 0;
  // lotes de peso repetido somando mais que o "Entregue": vale a soma dos lotes (sem nota de saída)
  const emLotes = repetidos?.get(t(a.Contrato)) ?? 0;
  const faltouLote = !entregaPorLote && z(a.Devoluoes_sc) === 0 && emLotes > z(a.Entregue_sc) + 1;
  const saldoApi = r2(z(a.A_Entregar_BC));
  const entregue = entregaPorLote ? sacasT : faltouLote ? emLotes : r2(z(a.Entregue_sc));
  const aEntregar = entregaPorLote ? 0 : faltouLote ? r2(sacasT - emLotes) : saldoApi;
  let qf, qaf, ql, lf, laf, status = null;
  if (aFixar) {
    qf = r2(z(a.Qtd_Fixada));
    qaf = r2(sacasT - qf);
    ql = z(a.Qtd_Lotes);
    lf = z(a.Lotes_Fixado);
    laf = a.Lotes_a_Fixar == null ? r4(ql - lf) : z(a.Lotes_a_Fixar);
    status = a.Status_Fixacao === "Totalmente Fixado" ? "Totalmente Fixado" : qf > 0 ? "Parcialmente Fixado" : "Pendente de Fixação";
  } else {
    // preço fixo: a tela traz o saldo a entregar como "fixado" enquanto houver saldo
    qf = faltouLote && saldoApi !== 0 ? saldoApi : aEntregar !== 0 ? aEntregar : r2(z(a.Qtd_Fixada));
    qaf = 0;
    const lote = sacasLote(a.Bolsa);
    ql = lf = lote ? Math.round(qf / lote) : 0;
    laf = 0;
  }
  return {
    "Contrato": t(a.Contrato), "Fornecedor": t(a.Fornecedor), "Modalidade CTR": t(a.Modalidade_CTR),
    "Sacas": r2(z(a.Compra_BC_sc ?? a.Sacas)), "Ajuste Total": r2(z(a["Ajuste Total"])), "Sacas Total": sacasT,
    "Emissão": data(a.Emissao), "Vencimento": data(a.Vencimento),
    "Ajustes (R$)": r2(z(a.Ajustes_Reais)),
    // a consulta arredonda "Sacas Total"; quando isso muda a média, recalcula pelo total em BC
    "Média Final (R$)": Math.abs(z(a["Sacas Total"]) - sacasT) < 0.01 ? r2(z(a.Media_Final_Reais))
      : sacasT ? r2(z(a.Valor_Final_Reais) / sacasT) : 0,
    "Valor Final (R$)": r2(z(a.Valor_Final_Reais)), "Pago (R$)": r2(z(a.Pago_Reais)),
    "Outras Desp. (R$)": r2(z(a.Outras_Desp_Reais)), "A Pagar (R$)": r2(z(a.A_Pagar_Reais)),
    "Entregue(Sc)": entregue, "A Entregar BC": aEntregar, "Referência": t(a.Referencia),
    // depois da entrega a tela mostra a data real no lugar da previsão
    "Prev. de Entrega": data(a.Entrega) ?? data(a.Prev_de_Entrega), "% 17/18": z(a.Perc_Pen_17), "% Quebra": z(a.Perc_Quebra),
    "Padrão": t(a.Padrao), "Bebida": t(a.Bebida), "Peneira": t(a.Peneira), "% Grinder": z(a.Perc_Grinder),
    "Fixação": t(a.Fixacao), "Fixador": t(a.Fixador), "Status Fixação": status, "Bolsa": t(a.Bolsa),
    "Mês Bolsa": mes(a.Mes_Bolsa), "Diferencial": n(a.Diferencial), "Data Fixação": data(a.Data_Fixacao),
    "Qtd. Fixada": qf, "Qtd, a Fixar": qaf, "Qtd. Lotes": ql, "Lotes Fixado": lf, "Lotes a Fixar": laf,
    "Certificador": t(a.Certificador), "Espécie": t(a.Especie), "Bica Corrida": t(a["Bica Corrida"]),
    "Futuro": data(a.Futuro), "Devoluções (sc)": z(a.Devoluoes_sc), "Safra": t(a.Safra),
  };
}

function intSales(a) {
  const aFixar = a.Fixacao === "A Fixar";
  const aEntregar = r2(z(a["A Entregar(Sc)"]));
  let qf, qaf, ql, lf, laf, status = null;
  if (aFixar) {
    qf = r2(z(a["Qtd Fixada"]));
    qaf = r2(z(a["Qtd a fixar"]));
    ql = z(a["Qtd lotes"]);
    lf = z(a["Lotes Fixado"]);
    laf = a["Lotes a fixar"] == null ? r4(ql - lf) : z(a["Lotes a fixar"]);
    status = laf > 0 ? (lf > 0 ? "Parcialmente Fixado" : "Pendente de Fixação") : "Totalmente Fixado";
  } else {
    // preço fixo: como nas compras, o saldo a entregar aparece como "fixado"; lotes sem arredondar
    qf = aEntregar > 0 ? aEntregar : r2(z(a["Qtd Fixada"]));
    qaf = 0;
    ql = lf = r4(qf / (sacasLote(a.Bolsa) ?? SACAS_LOTE.NY));
    laf = 0;
  }
  const x100 = (v) => (v == null ? null : r4(v * 100));
  return {
    // a tela escapa a barra invertida dos contratos desmembrados ("BRV-0002/24\\A")
    "Contrato": t(a.Contrato)?.replace(/\\/g, "\\\\") ?? null,
    "Emissão": data(a.Emissao), "Referência": t(a.Referencia), "Cliente": t(a.Cliente),
    "Sacas": r2(z(a.Sacas)), "Ajustes": r2(z(a.Ajustes)), "Sacas Total": r2(z(a["Sacas Total"])), "Entregue": r2(z(a.Entregue)),
    "Devolvido": r2(z(a.Devolvido)), "A Entregar(Sc)": aEntregar, "A Entregar(Kg)": z(a["A Entregar(Kg)"]),
    "Unitário R$": r2(z(a["Unitario Reais"])), "Total Venda R$": r2(z(a.valortotal)), "Entregue R$": r2(z(a["Entregue Reais"])),
    "Saldo R$": r2(z(a["Saldo Reais"])),
    // a tela soma o ICMS ao valor a receber; a consulta não traz o imposto
    "A Receber (R$)": r2(z(a.valortotal) - z(a["Recebido reais"])),
    "Recebido (R$)": r2(z(a["Recebido reais"])), "Data Saída": data(a["Data Saida"]), "Custos R$": r2(z(a["Custos Reais"])),
    "Fixação": t(a.Fixacao), "Fixador": t(a.Fixador), "Status Fixação": status, "Bolsa": t(a.Bolsa),
    "Fixar Mês": mes(a["Fixar Mes"]),
    // diferencial, valor fixado e mercado vêm da consulta divididos por 100
    "Diferencial": x100(a.Diferencial), "Data Fixação": data(a["Data Fixacao"]), "Valor Fixado": x100(a["Valor Fixado"]),
    "Mercado US$": a["Mercado Dolar"] == null ? null : a["Mercado Dolar"] * 100,
    "Qtd. Fixada": qf, "Qtd, a Fixar": qaf, "Qtd. Lotes": ql, "Lotes Fixado": lf, "Lotes a Fixar": laf,
    "Padrão": t(a.Padrao), "% Quebra": z(a["Perc Quebra"]), "% Grinder": z(a["Perc Grinder"]),
    "1° Vencimento": data(a["Primeiro Vencimento"]), "Prev. Embarque": data(a["Prev Embarque"]), "Peneira": t(a.Peneira),
    "Modalidade CTR": t(a["Modalidade CTR"]), "Peso Padrão(Sc)": z(a["Peso Padrao Sc"]), "Espécie": t(a.Especie),
    "Futuro": data(a.Futuro), "Safra": t(a.Safra),
  };
}

function inventory(a) {
  const doc = String(a.Doc_Origem ?? "");
  return {
    "Lote/Guia": t(a.Lote_Guia), "Tipo": t(a.Tipo), "Peso": zt(a.Peso), "Peneiras": t(a.Peneiras), "Bebida": t(a.Bebida),
    "Padrão": t(a.Padrao), "Contrato": t(a.Contrato), "% Quebra": zt(a.Per_Quebra), "Custo R$": zt(a.Custo_Reais),
    "Aprovado": t(a.Aprovado), "Safra": t(a.Safra), "Filial": t(a.Filial), "% Grinder": zt(a.Per_Grinder),
    "Catado": zt(a.Catado), "Consumo": zt(a.Consumo), "Espécie": t(a.Especie), "Peso Padrão(Sc)": zt(a["Peso Padrao_Sc"]),
    "Armazém": t(a.Armazem), "Certificador": t(a.Certificador), "% Pen 17": zt(a.Per_Pen_17),
    "Guia de Serviço": /^Guia de Servi.o /i.test(doc) ? doc.replace(/^Guia de Servi.o /i, "").trim() : null,
    "Data Entrada": data(a.data_lote),
    "% GTLB": zt(a.Perc_LTGB), "% MTGB": zt(a.Perc_MTGB), "% MOKA": zt(a.Perc_MOKA), "% GRINDER": zt(a.Perc_GRINDER), "% LG": zt(a.Perc_LG),
  };
}

// Exportações com Prev. Carga e saldo ainda sem saída no Digisul, com os dados de
// embarque (contêiner, NF, ETD, navio) que só existem pela API. A tela mostra como
// "estufado, pendente de saída do estoque" quando a Prev. Carga é anterior a hoje
// (regra da área de exportação).
const iso = (v) => { const s = data(v); return s == null ? null : serialIso(s); };
export function logisticaDaApi(exportacao) {
  return (exportacao ?? []).map((a) => {
    const saldo = r2(z(a.Sacas) - z(a.Saida_sc) + z(a.Devolucao));
    const prevCarga = iso(a["Prev Carga"]);
    if (saldo <= 0.5 || !prevCarga) return null;
    const nfs = String(a.Notas_Fiscais ?? "").split(",").map((x) => x.trim()).filter(Boolean).length;
    const lugar = (v) => t(String(v ?? "").replace(/\s*\|.*$/, ""));
    return {
      contrato: t(a.Contrato), importador: t(a.Importador), padrao: t(a.Padrao), especie: t(a.Especie), sacas: saldo, prev_carga: prevCarga,
      vazio: iso(a.DataRetiradaVazio), cheio: iso(a.DataEntregaCheio), etd: iso(a.Saida_Brasil), eta: iso(a.Chegada_Destino),
      data_bl: iso(a.Data_BL), bl: t(a.BL),
      dead_cafe: iso(a.Dead_Cafe), nfs, due: t(a.RE), navio: t(a.Navio), booking: t(a.Booking),
      estufagem: lugar(a.Local_de_Estufagem), terminal: lugar(a.Terminal_Embarque),
      containers: n(a.Containers), tipo_container: t(a.Tipo_Container),
    };
  }).filter(Boolean);
}

// Controle de certificados (página Certificado CP): todas as compras e exportações,
// histórico completo e só os campos da página — ela filtra pelo certificado e soma as
// inclusões manuais (contratos encerrados que o Digisul não deixa mais editar).
// As regras de quantidade e preço são as mesmas das abas Purchases e ExpSales acima.
const paraIso = (s) => (s == null ? null : serialIso(s));
export function certificadosDaApi(api) {
  const repetidos = lotesRepetidos(api.estoque);
  const compras = (api.compras ?? []).map((a) => {
    const p = purchases(a, repetidos);
    if (!p["Contrato"]) return null;
    return {
      contrato: p["Contrato"], fornecedor: p["Fornecedor"], cidade: t(a.Cidade_Fornecedor),
      sacas: p["Sacas"], sacas_total: p["Sacas Total"], entregue: p["Entregue(Sc)"], a_entregar: p["A Entregar BC"],
      emissao: paraIso(p["Emissão"]), vencimento: paraIso(p["Vencimento"]),
      entrega: paraIso(data(a.Entrega)), prev_entrega: paraIso(data(a.Prev_de_Entrega)),
      preco: p["Média Final (R$)"], valor: p["Valor Final (R$)"], diferencial: p["Diferencial"], bolsa: p["Bolsa"],
      mes_bolsa: paraIso(p["Mês Bolsa"]), fixacao: p["Status Fixação"] ?? p["Fixação"],
      padrao: p["Padrão"], especie: p["Espécie"], safra: p["Safra"], certificado: p["Certificador"],
    };
  }).filter(Boolean);
  const vendas = (api.exportacao ?? []).map((a) => {
    const e = expSales(a);
    if (!e["Contrato"]) return null;
    return {
      contrato: e["Contrato"], importador: e["Importador"], alertas: t(a.Alertas), referencia: e["Referência"],
      sacas: e["Sacas"], saida: e["Saída (sc)"], saldo: e["Saldo (sc)"],
      embarque: paraIso(e["Embarque"]), prev_carga: paraIso(e["Prev. Carga"]), data_bl: paraIso(e["Data BL"]),
      emissao: paraIso(e["Emissão"]), diferencial: e["Diferencial"], vlr_final: e["Vlr. Final"], unidade: e["Unidade"],
      bolsa: e["Bolsa"], valor_usd: e["Valor Contrato (US$)"], fixacao: e["Status Fixação"],
      padrao: e["Padrão"], qualidade: t(a.Qualidade), especie: e["Espécie"], safra: e["Safras"], incoterm: e["Incoterm"],
      certificado: e["Certificação"], lotes: t(a.lotes_entregues),
      // colunas da planilha de vendas (modal e imagem das vendas do certificado)
      data_saida: paraIso(e["Data Saída"]), data_fix: paraIso(e["Fixação"]), lotes_a_fixar: e["Lotes a Fixar"],
      vlr_fixado: e["Vlr. Fixado"], opcao_fix: e["Opção de Fixação"],
    };
  }).filter(Boolean);
  return { cert_compras: compras, cert_vendas: vendas };
}

// consultas do Digisul usadas e a aba que cada uma alimenta
export const CONSULTAS = {
  compras: { idsql: 11, aba: ABAS.purchases, linha: purchases, chave: "Contrato" },
  exportacao: { idsql: 6, aba: ABAS.expsales, linha: expSales, chave: "Contrato" },
  vendas_interno: { idsql: 3, aba: ABAS.intsales, linha: intSales, chave: "Contrato" },
  estoque: { idsql: 8, aba: ABAS.inventory, linha: inventory, chave: "Lote/Guia" },
};
export const paramsConsulta = (nome) => ({
  compras: { EMPRESA: "1", FILIAIS: "1,2,3", DATAINI: "01/01/2000", DATAFIM: "31/12/2099" },
  exportacao: { EMPRESA: "1" },
  vendas_interno: { EMPRESA: "1", FILIAIS: "1,2,3" },
  estoque: { EMPRESA: "1", FILIAIS: "1,2,3" },
}[nome]);

// =====================================================================
// AVALIADOR DE FÓRMULAS (o subconjunto do Excel usado pela planilha)
// =====================================================================
// SUMIFS, COUNTIFS, SUM, AVERAGE, ROUND, IF, IFS, IFERROR, EOMONTH, XLOOKUP, operadores.
class ErroXL { constructor(c) { this.c = c; } }
const NA = new ErroXL("#N/A"), VALOR = new ErroXL("#VALUE!"), DIV0 = new ErroXL("#DIV/0!"), REF = new ErroXL("#REF!"), NOME = new ErroXL("#NAME?");
const ehErro = (v) => v instanceof ErroXL;

const colNum = (s) => { let x = 0; for (const ch of s) x = x * 26 + ch.charCodeAt(0) - 64; return x; };
export const colLetra = (n) => { let s = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

function tokenizar(f) {
  const tk = [];
  let i = 0;
  const resto = () => f.slice(i);
  while (i < f.length) {
    const c = f[i];
    if (/\s/.test(c)) { i++; continue; }
    let m;
    if (c === '"') { m = /^"((?:[^"]|"")*)"/.exec(resto()); tk.push({ t: "str", v: m[1].replace(/""/g, '"') }); i += m[0].length; continue; }
    if ((m = /^#(?:REF!|N\/A|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!)/.exec(resto()))) { tk.push({ t: "err", v: m[0] }); i += m[0].length; continue; }
    if ((m = /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(resto()))) { tk.push({ t: "num", v: Number(m[0]) }); i += m[0].length; continue; }
    // referência: [aba!]A1 | [aba!]A1:B2 | [aba!]A:B
    if ((m = /^(?:'((?:[^']|'')+)'!|([A-Za-z_][\w.]*)!)?(\$?)([A-Z]{1,3})(\$?)(\d+)?(?::(\$?)([A-Z]{1,3})(\$?)(\d+)?)?(?![\w(])/.exec(resto()))
      && (m[6] || m[10] || m[8])) {
      const aba = m[1] ? m[1].replace(/''/g, "'") : m[2] ?? null;
      const a = { c: colNum(m[4]), r: m[6] ? +m[6] : null, ac: !!m[3], ar: !!m[5] };
      if (m[8]) {
        const b = { c: colNum(m[8]), r: m[10] ? +m[10] : null, ac: !!m[7], ar: !!m[9] };
        tk.push({ t: "rng", aba, a, b });
      } else tk.push({ t: "ref", aba, ...a });
      i += m[0].length; continue;
    }
    if ((m = /^([A-Z][A-Z0-9.]*)\(/.exec(resto()))) { tk.push({ t: "fn", v: m[1] }); i += m[1].length; continue; }
    if ((m = /^(TRUE|FALSE)(?![\w(])/.exec(resto()))) { tk.push({ t: "bool", v: m[1] === "TRUE" }); i += m[0].length; continue; }
    if ((m = /^(<>|<=|>=|[-+*/^&=<>(),:%])/.exec(resto()))) { tk.push({ t: "op", v: m[1] }); i += m[1].length; continue; }
    throw new Error(`formula token not understood: ${resto().slice(0, 20)}`);
  }
  return tk;
}

// Análise sintática por precedência: comparação < & < + - < * / < ^ < unário
function analisar(f) {
  const tk = tokenizar(f.replace(/^=/, ""));
  let p = 0;
  const ve = () => tk[p], op = (v) => tk[p]?.t === "op" && tk[p].v === v;
  const espera = (v) => { if (!op(v)) throw new Error(`"${v}" expected in ${f}`); p++; };
  const bin = (prox, ops) => () => {
    let a = prox();
    while (tk[p]?.t === "op" && ops.includes(tk[p].v)) { const o = tk[p++].v; a = { k: "bin", o, a, b: prox() }; }
    return a;
  };
  const prim = () => {
    const x = tk[p++];
    if (!x) throw new Error(`incomplete formula: ${f}`);
    if (x.t === "num") return { k: "val", v: x.v };
    if (x.t === "str") return { k: "val", v: x.v };
    if (x.t === "bool") return { k: "val", v: x.v };
    if (x.t === "err") return { k: "val", v: x.v === "#REF!" ? REF : NA };
    if (x.t === "ref") return { k: "ref", ...x };
    if (x.t === "rng") return { k: "rng", ...x };
    if (x.t === "op" && x.v === "(") { const e = comp(); espera(")"); return e; }
    if (x.t === "op" && (x.v === "-" || x.v === "+")) { const e = pot(); return x.v === "-" ? { k: "neg", a: e } : e; }
    if (x.t === "fn") {
      espera("(");
      const args = [];
      if (!op(")")) { do { args.push(op(",") || op(")") ? { k: "val", v: null } : comp()); } while (op(",") && ++p); }
      espera(")");
      return { k: "fn", n: x.v, args };
    }
    throw new Error(`unexpected "${x.v}" in ${f}`);
  };
  const pot = bin(prim, ["^"]);
  const mult = bin(pot, ["*", "/"]);
  const soma = bin(mult, ["+", "-"]);
  const conc = bin(soma, ["&"]);
  const comp = bin(conc, ["=", "<>", "<", ">", "<=", ">="]);
  const e = comp();
  if (p < tk.length) throw new Error(`unexpected "${ve().v}" in ${f}`);
  return e;
}

// coerções do Excel
const paraNum = (v) => {
  if (ehErro(v)) return v;
  if (v == null || v === "") return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  const x = Number(String(v).trim());
  return String(v).trim() !== "" && Number.isFinite(x) ? x : VALOR;
};
const paraTexto = (v) => (v == null ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v));
const textoIgual = (a, b) => paraTexto(a).toUpperCase() === paraTexto(b).toUpperCase();
function comparar(a, b) {
  // vazio vira 0 ou "" conforme o outro lado; número < texto < lógico
  if (a == null) a = typeof b === "string" ? "" : typeof b === "boolean" ? false : 0;
  if (b == null) b = typeof a === "string" ? "" : typeof a === "boolean" ? false : 0;
  const ord = (v) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);
  if (ord(a) !== ord(b)) return ord(a) - ord(b);
  if (typeof a === "string") { const x = a.toUpperCase(), y = b.toUpperCase(); return x < y ? -1 : x > y ? 1 : 0; }
  return a < b ? -1 : a > b ? 1 : 0;
}
const arredExcel = (x, d) => { const f = 10 ** d; return Math.sign(x) * Math.round(Math.abs(x) * f * (1 + Number.EPSILON)) / f; };
function eomonth(s, m) {
  const d = new Date(SERIAL0 + Math.floor(s) * 864e5);
  return Math.round((Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1 + m, 0) - SERIAL0) / 864e5);
}

// critério de SUMIFS/COUNTIFS → função de teste de uma célula
function criterio(c) {
  if (c == null) c = 0; // referência a célula vazia vale 0
  if (typeof c === "number") return (v) => typeof v === "number" && v === c;
  if (typeof c === "boolean") return (v) => v === c;
  const s = String(c);
  const m = /^(<=|>=|<>|<|>|=)?(.*)$/s.exec(s);
  const o = m[1] ?? "=", x = m[2];
  const xn = x.trim() !== "" && Number.isFinite(Number(x)) ? Number(x) : null;
  if (xn != null) {
    const cmp = { "=": (a) => a === xn, "<>": (a) => a !== xn, "<": (a) => a < xn, ">": (a) => a > xn, "<=": (a) => a <= xn, ">=": (a) => a >= xn }[o];
    return o === "<>" ? (v) => typeof v !== "number" || cmp(v) : (v) => typeof v === "number" && cmp(v);
  }
  if (x === "") return o === "<>" ? (v) => v != null && v !== "" : o === "=" ? (v) => v == null || v === "" : () => false;
  const X = x.toUpperCase();
  if (o === "=" || o === "<>") {
    const re = /[*?]/.test(x) ? new RegExp(`^${X.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "s") : null;
    const igual = (v) => typeof v === "string" && (re ? re.test(v.toUpperCase()) : v.toUpperCase() === X);
    return o === "=" ? igual : (v) => !igual(v);
  }
  const cmp = { "<": (a) => a < X, ">": (a) => a > X, "<=": (a) => a <= X, ">=": (a) => a >= X }[o];
  return (v) => typeof v === "string" && cmp(v.toUpperCase());
}

// Pasta de trabalho: abas de resumo (células com fórmula ou valor) e abas base (colunas)
class Pasta {
  constructor(modelo, bases, sobrepor = {}) {
    this.calc = new Map(); // aba → Map("A1" → {f|v})
    for (const [aba, cel] of Object.entries(modelo.abas)) this.calc.set(aba, new Map(Object.entries(cel)));
    for (const [aba, cel] of Object.entries(sobrepor)) for (const [a, v] of Object.entries(cel)) this.calc.get(aba)?.set(a, { v });
    this.memo = new Map();
    this.ast = new Map();
    this.base = new Map(); // aba → { n, cols: Map(c → array 1..n), formulas: Map(c → texto) }
    for (const [aba, def] of Object.entries(modelo.bases)) {
      const linhas = bases[aba] ?? [];
      const cols = new Map();
      const formulas = new Map();
      for (const [L, titulo] of Object.entries(def.cabecalho)) {
        const c = colNum(L);
        if (def.formulas?.[L]) { formulas.set(c, def.formulas[L]); continue; }
        const nome = titulo.trim();
        cols.set(c, [titulo, ...linhas.map((r) => r[nome] ?? null)]);
      }
      this.base.set(aba, { n: linhas.length + 1, cols, formulas, titulos: def.cabecalho });
    }
    // List: tabela fixa de padrões → grupo (e o que mais a planilha consultar ali)
    const lista = new Map();
    for (const [L, valores] of Object.entries(modelo.lista ?? {})) lista.set(colNum(L), valores);
    this.base.set("List", { n: Math.max(0, ...[...lista.values()].map((v) => v.length)), cols: lista, formulas: new Map(), titulos: {} });
    this.mascaras = new Map();
    this.rangos = new Map();
  }
  arvore(f) { let a = this.ast.get(f); if (!a) this.ast.set(f, (a = analisar(f))); return a; }

  // coluna inteira de uma aba base (fórmulas cinzas calculadas linha a linha)
  coluna(aba, c) {
    const b = this.base.get(aba);
    if (!b) return null;
    let col = b.cols.get(c);
    if (col) return col;
    const f = b.formulas.get(c);
    col = new Array(b.n).fill(null);
    if (f) {
      col[0] = b.titulos[colLetra(c)] ?? null;
      b.cols.set(c, col); // evita recursão infinita em referência circular
      const ast = this.arvore(f);
      for (let r = 2; r <= b.n; r++) col[r - 1] = this.valor(this.eval(ast, aba, r - 2));
    } else b.cols.set(c, col);
    return col;
  }
  celula(aba, c, r) {
    if (this.base.has(aba)) { const col = this.coluna(aba, c); return r <= col.length ? col[r - 1] : null; }
    const cel = this.calc.get(aba);
    if (!cel) return REF;
    const a = colLetra(c) + r;
    const k = aba + "!" + a;
    if (this.memo.has(k)) return this.memo.get(k);
    const x = cel.get(a);
    let v = null;
    if (x) {
      if (x.f == null) v = x.v ?? null;
      else {
        this.memo.set(k, 0); // proteção contra ciclo
        try { v = this.valor(this.eval(this.arvore(x.f), aba, 0)); } catch (e) { v = NOME; }
      }
    }
    this.memo.set(k, v);
    return v;
  }
  // intervalo → lista linear de valores (e o tamanho, para casar intervalos no SUMIFS)
  intervalo(no, aba, dRow) {
    const ab = no.aba ?? aba;
    const r1 = no.a.r == null ? 1 : no.a.r + (no.a.ar ? 0 : dRow), r2 = no.b.r == null ? null : no.b.r + (no.b.ar ? 0 : dRow);
    const c1 = no.a.c, c2 = no.b.c;
    const chave = `${ab}!${c1}:${r1}:${c2}:${r2}`;
    const salvo = this.rangos.get(chave);
    if (salvo) return salvo;
    const rng = this.lerIntervalo(ab, r1, r2, c1, c2, chave);
    // intervalos das abas de resumo podem mudar enquanto a aba é calculada; só os das bases ficam guardados
    if (this.base.has(ab)) this.rangos.set(chave, rng);
    return rng;
  }
  lerIntervalo(ab, r1, r2, c1, c2, chave) {
    if (this.base.has(ab)) {
      const n = this.base.get(ab).n;
      const fim = r2 == null ? n : Math.min(r2, n);
      const out = [];
      for (let c = c1; c <= c2; c++) { const col = this.coluna(ab, c); for (let r = r1; r <= fim; r++) out.push(col[r - 1] ?? null); }
      return { chave, v: out };
    }
    const fim = r2 ?? this.maxLinha(ab);
    const out = [];
    for (let r = r1; r <= fim; r++) for (let c = c1; c <= c2; c++) out.push(this.celula(ab, c, r));
    return { chave, v: out };
  }
  maxLinha(aba) {
    let m = 0;
    for (const a of this.calc.get(aba)?.keys() ?? []) m = Math.max(m, +a.replace(/^[A-Z]+/, ""));
    return m;
  }
  valor(v) { return v && typeof v === "object" && !ehErro(v) && "v" in v ? (v.v.length === 1 ? v.v[0] : VALOR) : v; }

  eval(no, aba, dRow) {
    switch (no.k) {
      case "val": return no.v;
      case "ref": return this.celula(no.aba ?? aba, no.c, no.r + (no.ar ? 0 : dRow));
      case "rng": return this.intervalo(no, aba, dRow);
      case "neg": { const x = paraNum(this.valor(this.eval(no.a, aba, dRow))); return ehErro(x) ? x : -x; }
      case "bin": return this.binario(no, aba, dRow);
      case "fn": return this.funcao(no, aba, dRow);
      default: return VALOR;
    }
  }
  binario(no, aba, dRow) {
    const a = this.valor(this.eval(no.a, aba, dRow)), b = this.valor(this.eval(no.b, aba, dRow));
    if (ehErro(a)) return a;
    if (ehErro(b)) return b;
    if (no.o === "&") return paraTexto(a) + paraTexto(b);
    if (["=", "<>", "<", ">", "<=", ">="].includes(no.o)) {
      const c = comparar(a, b);
      return { "=": c === 0, "<>": c !== 0, "<": c < 0, ">": c > 0, "<=": c <= 0, ">=": c >= 0 }[no.o];
    }
    const x = paraNum(a), y = paraNum(b);
    if (ehErro(x)) return x;
    if (ehErro(y)) return y;
    switch (no.o) {
      case "+": return x + y;
      case "-": return x - y;
      case "*": return x * y;
      case "/": return y === 0 ? DIV0 : x / y;
      case "^": return x ** y;
      default: return VALOR;
    }
  }
  // máscara de linhas que atendem um critério (reaproveitada entre fórmulas)
  mascara(rng, crit) {
    const k = rng.chave + "|" + (typeof crit) + ":" + String(crit);
    let m = this.mascaras.get(k);
    if (!m) {
      const teste = criterio(crit);
      m = new Uint8Array(rng.v.length);
      for (let i = 0; i < rng.v.length; i++) m[i] = ehErro(rng.v[i]) ? 0 : teste(rng.v[i]) ? 1 : 0;
      this.mascaras.set(k, m);
    }
    return m;
  }
  ifs(args, aba, dRow, soma) {
    const alvo = soma ? this.eval(args[0], aba, dRow) : null;
    const pares = [];
    for (let i = soma ? 1 : 0; i < args.length; i += 2) {
      const rng = this.eval(args[i], aba, dRow);
      if (!rng?.v) return VALOR;
      const crit = this.valor(this.eval(args[i + 1], aba, dRow));
      if (ehErro(crit)) return crit;
      pares.push(this.mascara(rng, crit));
    }
    const tam = soma ? alvo.v.length : pares[0].length;
    let total = 0;
    for (let i = 0; i < tam; i++) {
      let ok = true;
      for (const m of pares) if (!m[i]) { ok = false; break; }
      if (!ok) continue;
      if (!soma) { total++; continue; }
      const v = alvo.v[i];
      if (ehErro(v)) return v;
      if (typeof v === "number") total += v;
    }
    return total;
  }
  funcao(no, aba, dRow) {
    const a = no.args;
    const ev = (i) => this.valor(this.eval(a[i], aba, dRow));
    const numeros = (fn) => {
      const out = [];
      for (const arg of a) {
        const x = this.eval(arg, aba, dRow);
        if (x?.v && Array.isArray(x.v)) { for (const v of x.v) { if (ehErro(v)) return v; if (typeof v === "number") out.push(v); } }
        else { const y = paraNum(this.valor(x)); if (ehErro(y)) return y; out.push(y); }
      }
      return fn(out);
    };
    switch (no.n) {
      case "SUMIFS": return this.ifs(a, aba, dRow, true);
      case "COUNTIFS": return this.ifs(a, aba, dRow, false);
      case "SUM": return numeros((v) => v.reduce((s, x) => s + x, 0));
      case "AVERAGE": return numeros((v) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : DIV0));
      case "ROUND": { const x = paraNum(ev(0)), d = paraNum(ev(1)); return ehErro(x) ? x : ehErro(d) ? d : arredExcel(x, d); }
      case "IFERROR": { const x = ev(0); return ehErro(x) ? ev(1) : x; }
      case "IF": { const c = ev(0); if (ehErro(c)) return c; const ok = typeof c === "string" ? VALOR : !!paraNum(c); return ehErro(ok) ? ok : ok ? ev(1) : a.length > 2 ? ev(2) : false; }
      case "IFS": {
        for (let i = 0; i < a.length; i += 2) { const c = ev(i); if (ehErro(c)) return c; if (c === true || (typeof c === "number" && c !== 0)) return ev(i + 1); }
        return NA;
      }
      case "EOMONTH": { const s = paraNum(ev(0)), m = paraNum(ev(1)); return ehErro(s) ? s : ehErro(m) ? m : eomonth(s, Math.trunc(m)); }
      case "XLOOKUP": {
        const x = ev(0), em = this.eval(a[1], aba, dRow), de = this.eval(a[2], aba, dRow);
        if (ehErro(x)) return x;
        const i = em.v.findIndex((v) => (typeof x === "number" ? v === x : typeof v === "string" && textoIgual(v, x)));
        return i < 0 ? (a.length > 3 ? ev(3) : NA) : de.v[i] ?? null;
      }
      default: return NOME;
    }
  }
  // aba de resumo inteira como grade de valores (erros viram vazio)
  // Desmonta uma célula de resumo nas linhas das abas base que a formam: segue somas,
  // subtrações, multiplicações por constante e referências a outras células, até os
  // SUMIFS. Devolve [{ aba, linha, v }] (linha = número da linha na aba base).
  termos(aba, a1) {
    const out = [];
    const [, L, r] = /^([A-Z]+)(\d+)$/.exec(a1);
    this.termosCelula(aba, colNum(L), +r, 1, out, new Set());
    return out;
  }
  termosCelula(aba, c, r, fator, out, vistos) {
    const k = `${aba}!${c}:${r}`;
    if (vistos.has(k)) return;
    vistos.add(k);
    const x = this.calc.get(aba)?.get(colLetra(c) + r);
    if (x?.f) this.termosNo(this.arvore(x.f), aba, fator, out, vistos);
  }
  termosNo(no, aba, fator, out, vistos) {
    const constante = (n) => (n.k === "val" && typeof n.v === "number" ? n.v : n.k === "neg" && n.a.k === "val" ? -n.a.v : null);
    switch (no.k) {
      case "neg": return this.termosNo(no.a, aba, -fator, out, vistos);
      case "ref": if (!this.base.has(no.aba ?? aba)) this.termosCelula(no.aba ?? aba, no.c, no.r, fator, out, vistos); return;
      case "bin": {
        if (no.o === "+" || no.o === "-") {
          this.termosNo(no.a, aba, fator, out, vistos);
          this.termosNo(no.b, aba, no.o === "-" ? -fator : fator, out, vistos);
        } else if (no.o === "*") {
          const ca = constante(no.a), cb = constante(no.b);
          if (cb != null) this.termosNo(no.a, aba, fator * cb, out, vistos);
          else if (ca != null) this.termosNo(no.b, aba, fator * ca, out, vistos);
        }
        return;
      }
      case "fn": {
        if (no.n === "SUMIFS") {
          const alvo = no.args[0];
          if (alvo.k !== "rng") return;
          const abaSoma = alvo.aba ?? aba;
          const rng = this.eval(alvo, aba, 0);
          const pares = [];
          for (let i = 1; i < no.args.length; i += 2) {
            const crit = this.valor(this.eval(no.args[i + 1], aba, 0));
            pares.push(this.mascara(this.eval(no.args[i], aba, 0), crit));
          }
          const r1 = alvo.a.r ?? 1;
          rng.v.forEach((v, i) => {
            if (typeof v !== "number" || !v || pares.some((m) => !m[i])) return;
            out.push({ aba: abaSoma, linha: r1 + i, v: v * fator });
          });
        } else if (["SUM", "ROUND", "IFERROR"].includes(no.n)) {
          const args = no.n === "SUM" ? no.args : [no.args[0]];
          for (const a of args) {
            if (a.k === "rng" && !this.base.has(a.aba ?? aba)) {
              for (let r = a.a.r; r <= (a.b.r ?? a.a.r); r++) for (let c = a.a.c; c <= a.b.c; c++) this.termosCelula(a.aba ?? aba, c, r, fator, out, vistos);
            } else this.termosNo(a, aba, fator, out, vistos);
          }
        }
        return;
      }
      default: return;
    }
  }
  grade(aba) {
    const cel = this.calc.get(aba);
    let mr = 0, mc = 0;
    for (const a of cel.keys()) { const [, L, r] = /^([A-Z]+)(\d+)$/.exec(a); mr = Math.max(mr, +r); mc = Math.max(mc, colNum(L)); }
    const g = [];
    for (let r = 1; r <= mr; r++) {
      const l = new Array(mc).fill(null);
      for (let c = 1; c <= mc; c++) { const v = this.celula(aba, c, r); l[c - 1] = ehErro(v) ? null : v; }
      g.push(l);
    }
    return g;
  }
  // aba base como grade (cabeçalho + linhas), com as colunas cinzas calculadas
  gradeBase(aba) {
    const b = this.base.get(aba);
    const cs = Object.keys(b.titulos).map(colNum);
    const mc = Math.max(...cs);
    const cols = new Map(cs.map((c) => [c, this.coluna(aba, c)]));
    const g = [];
    for (let r = 0; r < b.n; r++) {
      const l = new Array(mc).fill(null);
      for (const [c, col] of cols) { const v = col[r]; l[c - 1] = ehErro(v) ? null : v; }
      g.push(l);
    }
    return g;
  }
}

// =====================================================================
// MODELO (extraído da planilha no upload) E CÁLCULO PELA API
// =====================================================================
// Guarda as fórmulas das abas de resumo, os títulos e as fórmulas (linha 2) das abas base,
// a tabela List e as operações de futuros da aba OpenFutures.
export function extrairModelo(XLSX, wb) {
  const faltam = [...ABAS_CALCULO, ...ABAS_BASE, "List"].filter((n) => !wb.Sheets[n]);
  if (faltam.length) throw new Error(`Sheet(s) not found: ${faltam.join(", ")}.`);
  const abas = {};
  for (const nome of ABAS_CALCULO) {
    const ws = wb.Sheets[nome], cel = {};
    for (const [a, c] of Object.entries(ws)) {
      if (a[0] === "!") continue;
      if (c.f) cel[a] = { f: c.f };
      else if (c.t !== "e" && c.v != null && c.v !== "") cel[a] = { v: c.v };
    }
    abas[nome] = cel;
  }
  const bases = Object.fromEntries(ABAS_BASE.map((nome) => [nome, estruturaBase(XLSX, wb.Sheets[nome])]));
  const lista = {};
  const wl = wb.Sheets.List;
  const rl = XLSX.utils.decode_range(wl["!ref"]);
  for (let C = 0; C <= rl.e.c; C++) {
    const L = XLSX.utils.encode_col(C), vals = [];
    for (let R = 0; R <= rl.e.r; R++) { const c = wl[`${L}${R + 1}`]; vals.push(c && c.t !== "e" ? c.v ?? null : null); }
    while (vals.length && vals[vals.length - 1] == null) vals.pop();
    if (vals.length) lista[L] = vals;
  }
  // câmbio (aba Currency Data): ainda não entra no cálculo, fica guardado para uma tela de câmbio
  return { versao: 1, abas, bases, lista, futuros: extrairFuturos(XLSX, wb), cambios: extrairCambios(XLSX, wb) };
}

// Títulos (linha 1) e fórmulas das colunas cinzas (linha 2) de uma aba base
function estruturaBase(XLSX, ws) {
  const r = XLSX.utils.decode_range(ws["!ref"]);
  const cabecalho = {}, formulas = {};
  for (let C = 0; C <= r.e.c; C++) {
    const L = XLSX.utils.encode_col(C);
    const h = ws[`${L}1`];
    if (h?.v == null || String(h.v).trim() === "") continue;
    cabecalho[L] = String(h.v);
    const f2 = ws[`${L}2`]?.f;
    if (f2) formulas[L] = f2;
  }
  return { cabecalho, formulas };
}

// Operações de futuros da aba OpenFutures: só as colunas digitadas (as cinzas o avaliador recalcula)
// Operações de câmbio da aba Currency Data: só as colunas digitadas (A–N), pelo título.
// Sem a aba, segue sem (null) — o câmbio ainda não entra em nenhum cálculo.
export const ABA_CAMBIO = "Currency Data";
export const COLS_CAMBIO = ["Date", "Rate USD/BRL", "Equivalent BRL", "Fixing Date", "Book", "Maturity Date", "Premio",
  "Bank/Acc", "Fix", "Notes", "Contract", "Trade No.", "Obs.", "Antic. Date"];
export function extrairCambios(XLSX, wb) {
  const ws = wb.Sheets[ABA_CAMBIO];
  if (!ws?.["!ref"]) return null;
  const r = XLSX.utils.decode_range(ws["!ref"]);
  const cols = [];
  for (let C = 0; C <= r.e.c; C++) {
    const titulo = String(ws[`${XLSX.utils.encode_col(C)}1`]?.v ?? "").trim();
    if (COLS_CAMBIO.includes(titulo)) cols.push([XLSX.utils.encode_col(C), titulo]);
  }
  const cambios = [];
  for (let R = 1; R <= r.e.r; R++) {
    const o = {};
    for (const [L, titulo] of cols) {
      const c = ws[`${L}${R + 1}`];
      if (c && c.t !== "e" && c.v != null && c.v !== "") o[titulo] = c.v;
    }
    if (o.Date != null) cambios.push(o);  // sem data é sobra solta na aba (ex.: só um Trade No.)
  }
  return cambios;
}

export function extrairFuturos(XLSX, wb) {
  const ws = wb.Sheets.OpenFutures;
  if (!ws?.["!ref"]) throw new Error('Sheet "OpenFutures" not found.');
  const { cabecalho, formulas } = estruturaBase(XLSX, ws);
  const r = XLSX.utils.decode_range(ws["!ref"]);
  const futuros = [];
  for (let R = 1; R <= r.e.r; R++) {
    const o = {};
    for (const [L, titulo] of Object.entries(cabecalho)) {
      if (formulas[L]) continue;
      const c = ws[`${L}${R + 1}`];
      if (c && c.t !== "e" && c.v != null && c.v !== "") o[titulo.trim()] = c.v;
    }
    if (Object.keys(o).length) futuros.push(o);
  }
  if (!futuros.length) throw new Error('Sheet "OpenFutures" has no trades.');
  return futuros;
}

// Linhas das abas base montadas a partir das consultas do Digisul
export function basesDaApi(api) {
  const repetidos = lotesRepetidos(api.estoque);
  const out = {};
  for (const [nome, q] of Object.entries(CONSULTAS)) out[q.aba] = (api[nome] ?? []).map((a) => q.linha(a, nome === "compras" ? repetidos : undefined));
  return out;
}

// Células "Previous" da Variation: posição do último dia anterior (no lugar do valor digitado)
function sobreporAnterior(modelo, anterior) {
  if (!anterior) return {};
  const cel = modelo.abas[ABAS.variacao], out = {};
  const pos = new Map(Object.entries(cel).map(([a, x]) => [a, x.v]));
  for (const [a, x] of Object.entries(cel)) {
    const chave = NOMES_VARIACAO[norm(x.v)];
    if (!chave || !anterior[chave]) continue;
    const [, L, r] = /^([A-Z]+)(\d+)$/.exec(a);
    const c = colNum(L);
    if (!norm(pos.get(colLetra(c + 1) + r)).startsWith("NET DIFF")) continue;
    for (let k = +r + 1; k <= +r + 3; k++) {
      if (norm(pos.get(L + k)) !== "PREVIOUS") continue;
      out[colLetra(c + 1) + k] = anterior[chave].diff;
      out[colLetra(c + 2) + k] = anterior[chave].outright;
      break;
    }
  }
  return { [ABAS.variacao]: out };
}

// Linhas das abas base a partir das grades da planilha (para recalcular a planilha enviada)
export function basesDaGrade(gAba) {
  const out = {};
  for (const aba of [ABAS.purchases, ABAS.expsales, ABAS.intsales, ABAS.inventory]) {
    const g = gAba(aba) ?? [];
    const cab = (g[0] ?? []).map((x) => String(x ?? "").trim());
    out[aba] = g.slice(1).filter((r) => String(r[0] ?? "").trim() !== "").map((r) => Object.fromEntries(cab.map((k, i) => [k, r[i] ?? null]).filter(([k]) => k)));
  }
  return out;
}

// Composição da matriz "posição acumulada por padrão": cada linha das abas base que
// entra em cada célula. Arábica: desmonta as fórmulas dos blocos da aba Physical
// Position; Conilon: mesmas regras de componentesPorEspecie.
// Item: [padrão, componente (0 estoque · 1 compras · 2 vendas exp · 3 vendas int),
//        índice do mês, tipo (e/c/v/i), contrato ou lote, parceiro ou armazém, sacas]
const ID_BASE = {
  [ABAS.purchases]: ["c", "Contrato", "Fornecedor"], [ABAS.expsales]: ["v", "Contrato", "Importador"],
  [ABAS.intsales]: ["i", "Contrato", "Cliente"], [ABAS.inventory]: ["e", "Lote/Guia", "Armazém"],
};
export function composicaoFisica(pasta, gAba) {
  const aba = ABAS.fisica;
  if (!pasta.calc.get(aba)) return null;
  const g = gAba(aba);
  const colunas = {};
  const id = (abaBase, linha) => {
    const def = ID_BASE[abaBase];
    if (!def) return null;
    colunas[abaBase] ??= def.slice(1).map((titulo) => {
      const L = Object.entries(pasta.base.get(abaBase).titulos).find(([, t]) => norm(t) === norm(titulo))?.[0];
      return L ? pasta.coluna(abaBase, colNum(L)) : [];
    });
    const [ck, cp] = colunas[abaBase];
    return [def[0], ck[linha - 1] ?? null, cp[linha - 1] ?? null];
  };
  const arabica = { meses: null, itens: [] };
  const vistas = new Set();
  for (let i = 0; i + 2 < g.length; i++) {
    const l = g[i], sub = g[i + 1] ?? [];
    if (norm(l[0]) !== "ARABICA" || !String(l[1] ?? "").trim() || norm(sub[1]) !== "INVENTORY" || !/^EXPORTABLE/.test(norm(sub[0]))) continue;
    const lados = [[1, String(l[1]).trim()], [6, String(l[6] ?? "").trim()]].filter(([, q]) => q && !vistas.has(q));
    lados.forEach(([, q]) => vistas.add(q));
    const meses = [];
    for (let k = i + 2; k < g.length && num(g[k][0]) != null; k++) {
      const mi = meses.push(serialIso(g[k][0])) - 1;
      for (const [c, q] of lados) {
        COMPONENTES.forEach((_, j) => {
          for (const t of pasta.termos(aba, colLetra(c + j + 1) + (k + 1))) {
            const x = id(t.aba, t.linha);
            if (x && Math.abs(t.v) >= 0.005) arabica.itens.push([q, j, mi, ...x, arred(t.v)]);
          }
        });
      }
    }
    arabica.meses ??= meses;
  }
  let conilon = null;
  if (arabica.meses) {
    const itens = [];
    if (componentesPorEspecie(gAba, arabica.meses, "CONILON", { itens })) conilon = { meses: arabica.meses, itens };
  }
  return { arabica: arabica.meses ? arabica : null, conilon };
}

// Composição do Position Overview: cada célula da aba TermM (grupo × mês × coluna)
// desmontada nas linhas das abas base e nas operações de futuros que a formam.
// { arabica: { meses: [iso], ids: [[tipo, chave, parceiro]], itens: [[coluna, mês (-1 = total), id, sacas]] }, ... }
// coluna = índice em COLS_TERMM; tipo: c compras · v vendas exp · i vendas int · e estoque · f futuros
// (cada contrato/lote/operação aparece uma vez em ids; as células apontam para ele)
const ID_FUTUROS = ["Trade No.", "Corretora", "Tipo", "Lotes", "Data"];
export function composicaoTermM(pasta, gAba) {
  const aba = ABAS.termm;
  if (!pasta.calc.get(aba)) return null;
  const g = gAba(aba);
  const colunas = {};
  const coluna = (abaBase, titulo) => {
    const L = Object.entries(pasta.base.get(abaBase)?.titulos ?? {}).find(([, t]) => norm(t) === norm(titulo))?.[0];
    return L ? pasta.coluna(abaBase, colNum(L)) : [];
  };
  const id = (abaBase, linha) => {
    if (abaBase === "OpenFutures") {
      colunas.f ??= ID_FUTUROS.map((t) => coluna("OpenFutures", t));
      const [tn, corr, tipo, lotes, data] = colunas.f.map((c) => c[linha - 1] ?? null);
      const quando = num(data) != null ? serialIso(data) : null;
      return ["f", tn ?? `#${linha}`, [tipo, lotes != null ? `${lotes} lots` : null, corr, quando].filter(Boolean).join(" · ")];
    }
    const def = ID_BASE[abaBase];
    if (!def) return null;
    colunas[abaBase] ??= def.slice(1).map((t) => coluna(abaBase, t));
    const [ck, cp] = colunas[abaBase];
    return [def[0], ck[linha - 1] ?? null, cp[linha - 1] ?? null];
  };
  const out = {};
  g.forEach((l, i) => {
    const grupo = GRUPOS.find(([, re]) => re.test(norm(l[0])))?.[0];
    if (!grupo || out[grupo] || norm(l[1]) !== "CASH") return;
    const bloco = { meses: [], ids: [], itens: [] };
    const idx = new Map();
    const indice = (x) => {
      const k = x.join("\u0001");
      if (!idx.has(k)) idx.set(k, bloco.ids.push(x) - 1);
      return idx.get(k);
    };
    const rastrear = (k, mi) => COLS_TERMM.forEach((_, j) => {
      // soma por linha de origem (uma linha pode entrar mais de uma vez na mesma célula)
      const porLinha = new Map();
      for (const t of pasta.termos(aba, colLetra(j + 2) + (k + 1))) {
        const kk = `${t.aba}|${t.linha}`;
        porLinha.set(kk, { ...t, v: (porLinha.get(kk)?.v ?? 0) + t.v });
      }
      for (const t of porLinha.values()) {
        const x = id(t.aba, t.linha);
        if (x && Math.abs(t.v) >= 0.005) bloco.itens.push([j, mi, indice(x), arred(t.v)]);
      }
    });
    for (let k = i + 1; k < g.length; k++) {
      const r = g[k];
      if (vazia(r)) { if (bloco.meses.length) break; continue; }
      if (num(r[0]) != null) { rastrear(k, bloco.meses.push(serialIso(r[0])) - 1); continue; }
      if (num(r[1]) != null) rastrear(k, -1);
      break;
    }
    out[grupo] = bloco;
  });
  return Object.keys(out).length ? out : null;
}

// Guarda junto a composição da versão anterior, para mostrar o que mudou em cada número.
// novo/anterior: composições ({ arabica: … }) ou o objeto já encadeado ({ atual, anterior, em }).
export function encadearComposicao(novo, guardado, em = new Date().toISOString()) {
  if (!novo) return null;
  const ant = guardado?.atual ? guardado : guardado ? { atual: guardado, em: null } : null;
  return { versao: 1, em, atual: novo, anterior: ant?.atual ?? null, anterior_em: ant?.em ?? null };
}

// Calcula a Position inteira: bases = { aba: linhas }, hoje = "AAAA-MM-DD",
// anterior = kpis do último dia anterior { arabica: {diff, outright}, ... } (opcional)
// Regras do portal por cima das fórmulas da planilha (valem no cálculo pela Digisul API).
// Cada uma só entra se a planilha ainda não tiver a regra; se a fórmula mudar de jeito, fica de fora.
//  - Low Grades Code das compras (Purchases BQ): a planilha manda toda quebra de Arábica fora da
//    lista (BC8/9/10/17) para a BC11; a de BC13 passa a ficar na própria BC13 (pedido de 13/11/2026).
const REGRAS_PORTAL = [
  { aba: "Purchases", col: "BQ", titulo: "Low Grades Code", jaTem: /X2\s*=\s*"BC13"/i, antes: /AS2\s*=\s*"AR[ÁA]BICA"\s*,\s*"BC11"/i, inserir: 'X2="BC13","BC13",' },
];
export function aplicarRegrasPortal(modelo) {
  const bases = { ...(modelo?.bases ?? {}) };
  for (const r of REGRAS_PORTAL) {
    const b = bases[r.aba], f = b?.formulas?.[r.col];
    if (typeof f !== "string" || norm(b.cabecalho?.[r.col]) !== norm(r.titulo) || r.jaTem.test(f)) continue;
    const m = f.match(r.antes);
    if (!m) continue;
    bases[r.aba] = { ...b, formulas: { ...b.formulas, [r.col]: f.slice(0, m.index) + r.inserir + f.slice(m.index) } };
  }
  return { ...modelo, bases };
}

export function calcularPosition(modeloPlanilha, bases, { hoje = hojeSP(), anterior = null } = {}) {
  const modelo = aplicarRegrasPortal(modeloPlanilha);
  const todas = { ...bases, OpenFutures: bases.OpenFutures ?? modelo.futuros };
  const sobrepor = sobreporAnterior(modelo, anterior);
  // "UPDATED AS OF" = hoje; as demais abas apontam para essa célula
  (sobrepor[ABAS.termm] ??= {}).A1 = isoSerial(hoje);
  const pasta = new Pasta(modelo, todas, sobrepor);
  const grades = new Map();
  const gAba = (nome) => {
    if (!grades.has(nome)) grades.set(nome, ABAS_CALCULO.includes(nome) ? pasta.grade(nome) : pasta.gradeBase(nome));
    return grades.get(nome);
  };
  const r = montarPosition(gAba);
  // o que compõe cada célula da matriz por padrão (aberto ao clicar na Posição Física)
  try { r.detalhes.fisica_itens = composicaoFisica(pasta, gAba); } catch (e) { /* segue sem a composição */ }
  // o que compõe cada número do Position Overview (aberto ao clicar no Overview)
  try { r.detalhes.termm_itens = composicaoTermM(pasta, gAba); } catch (e) { /* segue sem a composição */ }
  return { ...r, pasta };
}
