// Export & Domestic Sales: página nativa do portal (card portal:sales-delivery).
//
// Tudo o que falta entregar das vendas, exportação e mercado interno, contrato a contrato:
//   - dados: função bi_sales_delivery (Supabase), montada do último sync do Digisul (fonte 'api'):
//     expsales + comercial + cert_vendas + logística (exportação) e intsales + vendas_internas (interno);
//     a função só devolve para quem tem o card;
//   - corretores: /api/corretores do brascof-api (Dashboard Brokers). Só aparecem para quem tem
//     o card do Dashboard Brokers; para os demais a coluna e o filtro de corretor não existem;
//   - cliente final agrupado com a mesma regra do Dashboard Sales (que segue o Power BI).
// Tabela de contratos com drill-down por mês (mercado interno: a data completa dentro do mês),
// filtros de seleção múltipla, resumo por mês e CSV.
// A página fica num Shadow DOM: o CSS dela não mexe no do portal (e vice-versa); as cores de
// fundo, borda e texto vêm das variáveis do portal (tema claro e escuro).
export const ehPainelEntregas = (link) => link === "portal:sales-delivery";

const CSS = `
  :host { --verde: #2d4a3e; --verde-2: #3f6b58; --ok: #1f7a4d; --ok-bg: #e7f6ee; --alerta: #a15c00; --alerta-bg: #fff4e0;
    --azul: #1f5fa8; --azul-bg: #e8f1fc; --erro: #b42318; --erro-bg: #fdecea; --sel: #c99a06;
    --suave: color-mix(in srgb, var(--verde) 7%, var(--sup, #fff)); --suave-2: color-mix(in srgb, var(--verde) 13%, var(--sup, #fff));
    display: block; padding: 18px 24px 40px; font-size: 13px; line-height: 1.4; color: var(--texto, #1b2e22); }
  * { box-sizing: border-box; }
  .fonte { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; color: var(--texto-2, #5a7a69); font-size: 12.5px; margin: 0 0 12px 2px; }
  .card { background: var(--sup, #fff); border: 1px solid var(--borda, #dde8e2); border-radius: 12px; padding: 14px 16px; margin-bottom: 14px; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .6px; color: var(--texto-2, #5a7a69); margin: 0; font-weight: 600; }
  .filtros { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; }
  .ms { position: relative; }
  .ms > label, .busca > label { display: block; font-size: 11.5px; color: var(--texto-2, #5a7a69); margin: 0 0 3px 2px; font-weight: 600; }
  .ms-btn { height: 34px; min-width: 130px; max-width: 220px; display: flex; align-items: center; gap: 8px; justify-content: space-between; padding: 0 10px; border: 1px solid var(--borda, #dde8e2); border-radius: 8px; background: var(--sup, #fff); color: inherit; font: inherit; cursor: pointer; }
  .ms-btn span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ms-btn i { font-style: normal; font-size: 9px; color: var(--texto-2, #5a7a69); }
  .ms.ativo .ms-btn { border-color: var(--sel); background: rgba(201,154,6,.1); font-weight: 600; }
  .ms-pop { position: absolute; z-index: 20; top: 58px; left: 0; width: 300px; max-height: 430px; display: flex; flex-direction: column; background: var(--sup, #fff); border: 1px solid var(--borda, #dde8e2); border-radius: 10px; box-shadow: 0 10px 30px rgba(20,40,30,.18); }
  .ms-pop[hidden] { display: none; }
  .ms-topo { padding: 8px; border-bottom: 1px solid var(--borda, #dde8e2); display: flex; flex-direction: column; gap: 6px; }
  input { background: var(--sup, #fff); color: inherit; }
  .ms-topo input { height: 30px; border: 1px solid var(--borda, #dde8e2); border-radius: 6px; padding: 0 8px; font: inherit; }
  .ms-acoes { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
  .ms-acoes small { color: var(--texto-2, #5a7a69); }
  .ms-lista { overflow: auto; padding: 4px 8px 8px; }
  .ms-lista label { display: flex; align-items: center; gap: 7px; padding: 4px 3px; border-radius: 5px; cursor: pointer; }
  .ms-lista label:hover { background: var(--suave); }
  .ms-lista label.zero { opacity: .45; }
  .ms-lista label b { margin-left: auto; font-weight: 400; color: var(--texto-2, #5a7a69); font-size: 11.5px; }
  .ms-lista label span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .lnk { border: 0; background: none; color: var(--azul); cursor: pointer; font: inherit; padding: 2px 4px; }
  .lnk:disabled { opacity: .4; cursor: default; }
  .busca input { height: 34px; width: 240px; border: 1px solid var(--borda, #dde8e2); border-radius: 8px; padding: 0 10px; font: inherit; }
  .btn { height: 34px; padding: 0 14px; border: 1px solid var(--borda, #dde8e2); border-radius: 8px; background: var(--sup, #fff); font: inherit; cursor: pointer; color: inherit; }
  .btn:hover { background: var(--suave); }
  .btn-pri { background: var(--verde); color: #fff; border-color: var(--verde); }
  .btn-pri:hover { background: var(--verde-2); }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .chips:empty { display: none; }
  .chip { display: inline-flex; align-items: center; gap: 6px; background: rgba(201,154,6,.13); border: 1px solid rgba(201,154,6,.4); border-radius: 999px; padding: 2px 4px 2px 10px; font-size: 12px; }
  .chip button { border: 0; background: none; cursor: pointer; font-size: 14px; line-height: 1; color: inherit; opacity: .7; padding: 0 4px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; margin-bottom: 14px; }
  .kpi { background: var(--sup, #fff); border: 1px solid var(--borda, #dde8e2); border-radius: 12px; padding: 12px 14px; }
  .kpi small { display: block; color: var(--texto-2, #5a7a69); font-size: 11.5px; text-transform: uppercase; letter-spacing: .4px; font-weight: 600; }
  .kpi strong { display: block; font-size: 22px; font-weight: 600; margin-top: 2px; font-variant-numeric: tabular-nums; }
  .kpi em { font-style: normal; color: var(--texto-2, #5a7a69); font-size: 12px; }
  .tab-wrap { overflow: auto; max-height: 70vh; border: 1px solid var(--borda, #dde8e2); border-radius: 8px; }
  table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
  th, td { padding: 3px 7px; border-bottom: 1px solid var(--borda, #edf1ee); text-align: left; vertical-align: middle; white-space: nowrap; }
  #contratos td { font-size: 12.5px; line-height: 1.3; }
  #contratos td.corta { max-width: 190px; overflow: hidden; text-overflow: ellipsis; }
  #contratos td.corta-l { max-width: 300px; overflow: hidden; text-overflow: ellipsis; color: var(--texto-2, #5a7a69); }
  #contratos .sub { color: var(--texto-2, #5a7a69); font-size: 11px; margin-left: 4px; }
  #contratos tr.grupo td { background: var(--suave); cursor: pointer; padding-top: 7px; padding-bottom: 7px; font-size: 13px; }
  #contratos tr.grupo:hover td, #contratos tr.grupo.aberto td { background: var(--suave-2); }
  #contratos tr.grupo td.n { font-weight: 700; }
  .g-cab { display: flex; align-items: center; gap: 10px; }
  .g-seta { display: inline-grid; place-items: center; width: 18px; height: 18px; color: var(--verde-2); font-size: 10px; transition: transform .15s; }
  tr.grupo.aberto .g-seta { transform: rotate(90deg); }
  .g-mes { font-weight: 700; font-size: 14px; min-width: 58px; }
  .pill { display: inline-block; padding: 1px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 600; background: var(--sup, #fff); border: 1px solid var(--borda, #dde8e2); color: var(--texto-2, #5a7a69); }
  .pill.exp { color: var(--azul); border-color: #cfe0f5; background: var(--azul-bg); }
  .pill.dom { color: var(--alerta); border-color: #f2dcb3; background: var(--alerta-bg); }
  .g-fix { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--texto-2, #5a7a69); font-weight: 600; }
  #contratos tr.item td:first-child { padding-left: 34px; }
  thead th { position: sticky; top: 0; z-index: 2; background: var(--verde); color: #fff; font-weight: 600; font-size: 12px; cursor: pointer; user-select: none; }
  thead th.ord::after { content: " ▲"; font-size: 9px; }
  thead th.ord.desc::after { content: " ▼"; }
  tfoot td { position: sticky; bottom: 0; background: var(--suave-2); font-weight: 700; border-top: 2px solid var(--borda, #b9cbbf); }
  td.n, th.n { text-align: right; }
  tbody tr.item:hover td { background: color-mix(in srgb, var(--verde) 4%, transparent); }
  .tag { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; }
  .t-fixado, .t-prog { background: var(--ok-bg); color: var(--ok); }
  .t-afixar { background: var(--alerta-bg); color: var(--alerta); }
  .t-parcial, .t-embarcado { background: var(--azul-bg); color: var(--azul); }
  .t-atrasado { background: var(--erro-bg); color: var(--erro); }
  .t-neutro { background: var(--suave-2); color: var(--texto-2, #5a7a69); }
  .neg { color: var(--erro); }
  .muted { color: var(--texto-2, #5a7a69); }
  #resumo tbody tr { cursor: pointer; }
  #resumo tbody tr:hover td { background: var(--suave); }
  #resumo tbody tr.sel td { background: rgba(201,154,6,.14); }
  #resumo thead th { cursor: default; }
  .barra { display: inline-block; width: 70px; height: 8px; border-radius: 4px; background: #f3dfb8; vertical-align: middle; margin-right: 6px; overflow: hidden; }
  .barra i { display: block; height: 100%; background: var(--ok); }
  .g-fix .barra { width: 56px; height: 6px; margin: 0; }
  .linha-topo { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
  .acoes { display: flex; gap: 8px; flex-wrap: wrap; }
  .nota { font-size: 12px; color: var(--texto-2, #5a7a69); margin: 8px 0 0; }
  /* balão em português (passar o mouse), no mesmo estilo do Shipment */
  .dica { position: fixed; z-index: 1000; display: none; max-width: 340px; padding: 9px 12px; background: var(--sup, #fff); color: var(--texto, #1b2e22);
    border: 1px solid var(--borda, #dde8e2); border-radius: 10px; box-shadow: 0 8px 24px rgba(20,40,30,.18); font-size: 12.5px; line-height: 1.45;
    pointer-events: none; white-space: normal; text-transform: none; letter-spacing: normal; font-weight: 400; text-align: left; }
  .dica.on { display: block; }
  .dica b { display: block; font-weight: 700; color: var(--verde-2); margin-bottom: 2px; }
  .dica span { color: var(--texto-2, #5a7a69); }
  .dica.so-texto span { color: inherit; }
`;

// balão em português: termo em inglês da tela → [termo em português, explicação]
const DICAS = {
  // colunas, filtros e indicadores
  "Shipment": ["Embarque", "Exportação: mês de embarque do contrato. Mercado interno: data prevista de entrega, dentro do mês."],
  "Shipment month": ["Mês de embarque", "Exportação: mês de embarque. Mercado interno: mês da data prevista de entrega."],
  "Month": ["Mês", "Mês de embarque (exportação) ou de entrega (mercado interno)."],
  "Market": ["Mercado", "Exportação ou mercado interno."],
  "Contract": ["Contrato", "Número do contrato de venda no Digisul."],
  "Contracts": ["Contratos", "Quantidade de contratos de venda com saldo a entregar."],
  "Issue date": ["Emissão", "Data de emissão do contrato."],
  "PH/PO": ["PH/PO", "Referência do contrato no cliente."],
  "Client / Importer": ["Cliente / Importador", "Quem compra da Brascof: o importador na exportação, o cliente no mercado interno."],
  "End client": ["Cliente final", "Para quem o café vai. Exportação: o Alerta do Digisul (sem alerta: PH = HACOFCO, P0/P6 = AMCOF), agrupado como no Dashboard Sales — tudo de Starbucks vira STARBUCKS. Mercado interno: o próprio cliente."],
  "Alert (Digisul)": ["Alerta (Digisul)", "Texto original do campo Alerta do contrato no Digisul."],
  "Grade": ["Padrão", "Padrão do café (BC2, BC5…)."],
  "Screen size": ["Peneira", "Peneira do café do contrato."],
  "Bags": ["Sacas", "Sacas de 60 kg que faltam entregar (saldo do contrato)."],
  "Bags to deliver": ["Sacas a entregar", "Saldo a entregar, em sacas de 60 kg."],
  "Fixation": ["Fixação", "Situação da fixação do preço na bolsa."],
  "Fix. option": ["Opção de fixação", "Quem decide quando fixar o preço."],
  "Fixation option": ["Opção de fixação", "Quem decide quando fixar o preço: exportador, importador, vendedor ou comprador."],
  "Lots": ["Lotes", "Lotes de bolsa do contrato."],
  "Lots to fix": ["Lotes a fixar", "Lotes que ainda não foram fixados na bolsa."],
  "Exchange / month": ["Bolsa / mês", "Bolsa (NY ou Londres) e mês do contrato futuro usado para fixar."],
  "Futures month": ["Mês da bolsa", "Mês do contrato futuro usado para fixar o preço."],
  "Fixed futures price": ["Preço fixado na bolsa", "Preço da bolsa já fixado, em cts/lb."],
  "Diff": ["Diferencial", "Diferencial sobre a bolsa (exportação em cts/lb)."],
  "Final price": ["Preço final", "Preço final do contrato: exportação em cts/lb, mercado interno em R$/saca. Vazio = ainda sem preço."],
  "Unit": ["Unidade", "Unidade do preço: cts/lb (centavos de dólar por libra-peso) ou R$/saca."],
  "Fixation date": ["Data da fixação", "Dia em que o preço foi fixado."],
  "Status": ["Situação", "Atrasado, já embarcado (falta baixar), programado na logística, a embarcar ou a entregar. Ao lado: navio ou BL, quando houver."],
  "Incoterm / Mode": ["Incoterm / Modalidade", "Exportação: incoterm (FOB…). Mercado interno: modalidade (Normal ou Futuro)."],
  "Certification": ["Certificação", "Certificações do contrato (EUDR, C.A.F.E. Practices…)."],
  "Quality": ["Qualidade", "Descrição da qualidade do contrato."],
  "Broker": ["Corretor", "Corretor da venda no Digisul. Só aparece para quem tem acesso ao Dashboard Brokers."],
  "Fixed": ["Fixado", "Preço totalmente fixado na bolsa. Nos totais, inclui as vendas internas de preço fixo."],
  "Unfixed": ["A fixar", "Nenhum lote fixado ainda."],
  "Avg diff": ["Diferencial médio", "Média ponderada pelas sacas. Número grande: exportação; embaixo: mercado interno."],
  "Late": ["Atrasados", "Exportação: o mês de embarque já passou e não há BL. Mercado interno: a data de entrega já passou."],
  "Export bags": ["Sacas exportação", "Sacas a entregar das vendas de exportação."],
  "Domestic bags": ["Sacas mercado interno", "Sacas a entregar das vendas internas."],
  "Total bags": ["Sacas total", "Exportação + mercado interno."],
  "Fixed (bags)": ["Fixado (sacas)", "Sacas com preço fixado, inclusive as vendas internas de preço fixo."],
  "Unfixed (bags)": ["A fixar (sacas)", "Sacas sem nenhum lote fixado."],
  "% fixed": ["% fixado", "Parte das sacas que já tem preço fixado."],
  "% Fixed": ["% fixado", "Parte das sacas do mês que já tem preço fixado."],
  "Avg diff export": ["Diferencial médio exportação", "Média ponderada pelas sacas, em cts/lb."],
  "Avg diff domestic": ["Diferencial médio mercado interno", "Média ponderada pelas sacas."],
  "Priced": ["Com preço", "Contratos que já têm preço final."],
  "Total": ["Total", "Soma de tudo o que está filtrado."],
  "Search contract, PH/PO, client, quality": ["Procurar", "Contrato, PH/PO, cliente, cliente final, qualidade, padrão ou peneira. Procurando, os meses abrem sozinhos."],
  "Expand all months": ["Abrir todos os meses", "Mostra os contratos de todos os meses."],
  "Collapse all": ["Fechar todos", "Volta a mostrar só a linha de cada mês."],
  "Download CSV (filtered)": ["Baixar CSV", "Baixa os contratos filtrados, para abrir no Excel."],
  "Clear filters": ["Limpar filtros", "Tira todos os filtros e a procura."],
  "Select visible": ["Marcar os visíveis", "Marca todos os itens que aparecem na lista."],
  "Clear": ["Limpar", "Desmarca tudo neste filtro."],
  // valores
  "Export": ["Exportação", "Vendas de exportação."],
  "Domestic": ["Mercado interno", "Vendas internas."],
  "Shipped (not closed yet)": ["Já embarcado (falta baixar)", "Tem BL na logística, mas o saldo do contrato ainda não foi baixado no Digisul."],
  "Scheduled (logistics)": ["Programado na logística", "O contrato já está na programação da logística (navio/ETD), ainda sem BL."],
  "To ship": ["A embarcar", "Exportação dentro do prazo, ainda sem programação na logística."],
  "To deliver": ["A entregar", "Venda interna dentro do prazo de entrega."],
  "Fixed price": ["Preço fixo", "Venda interna fechada com preço fixo em R$/saca."],
  "Partial": ["Parcial", "Parte dos lotes já fixada."],
  "Exporter": ["Exportador", "A Brascof decide quando fixar."],
  "Importer": ["Importador", "O importador decide quando fixar."],
  "Seller": ["Vendedor", "O vendedor decide quando fixar."],
  "Buyer": ["Comprador", "O comprador decide quando fixar."],
  "Forward": ["Futuro", "Venda interna na modalidade Futuro."],
  "Normal": ["Normal", "Venda interna na modalidade Normal."],
  "London": ["Londres", "Bolsa de Londres."],
  "NY": ["NY", "Bolsa de Nova York."],
  "R$/bag": ["R$/saca", "Reais por saca de 60 kg."],
  "cts/lb": ["cts/lb", "Centavos de dólar por libra-peso."],
  "No broker": ["Sem corretor", "Venda sem corretor no Digisul."],
  "No end client": ["Sem cliente final", "Contrato sem Alerta nem referência que indique o cliente final."],
};

// textos que vêm do Digisul em português → inglês do portal
const T_MK = { "Exportação": "Export", "Interno": "Domestic" };
const T_SIT = { "Atrasado": "Late", "Já embarcado (falta baixar)": "Shipped (not closed yet)", "Programado na logística": "Scheduled (logistics)", "A embarcar": "To ship", "A entregar": "To deliver" };
const T_OP = { "Exportador": "Exporter", "Importador": "Importer", "Vendedor": "Seller", "Comprador": "Buyer" };
const T_BO = { "LONDRES": "London" };
const T_INC = { "Futuro": "Forward" };
const T_UN = { "R$/saca": "R$/bag" };
const tr = (m, v) => (v != null && m[v] != null ? m[v] : v);

// cliente final agrupado: mesma regra do Dashboard Sales (position.js, que segue o Power BI).
// Exportação: o texto do Alerta; sem alerta, pela referência (PH = HACOFCO, P0/P6 = AMCOF).
// Mercado interno: o próprio cliente. Depois junta os nomes pelas regras (STARBUCKS, MEHMET EFENDI...).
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
  [["WAKEFIELD"], "WAKEFIELD"], [["BENNET"], "BENNETTS"], [["RUCQUOY"], "RUCQUOY"], [["FALCON"], "FALCON COFFEES"],
  [["SUCAFINA"], "SUCAFINA"], [["WALTER MATTER"], "WALTER MATTER"], [["ICT"], "ICT"], [["AMCOF"], "AMCOF"], [["HACOFCO"], "HACOFCO"],
];
const regraCliente = (c) => { for (const [teste, nome] of REGRAS_CLIENTE) if (typeof teste === "function" ? teste(c) : teste.some((t) => c.includes(t))) return nome; return null; };
function clienteFinal(r) {
  let bruto = r.mk === "Domestic" ? r.cli : r.fin;
  if (!bruto && r.mk !== "Domestic") {
    const ref = String(r.ref || "").toUpperCase();
    bruto = ref.startsWith("PH") ? "HACOFCO" : ref.startsWith("P0") || ref.startsWith("P6") ? "AMCOF" : "";
  }
  bruto = String(bruto || "").trim();
  if (!bruto) return "No end client";
  // nome limpo: sem "(DIRECT)", só o 1º trecho antes de " - ", sem SH/PO/números de contrato, "(-5)" e LTDA do final
  const limpo = bruto.toUpperCase().replace(/^\(DIRECT\)\s*/, "").split(/\s+-\s+/)[0]
    .replace(/\bSH\d+\b/g, "").replace(/\bP\d{5,}\b/g, "").replace(/\(\s*[-+]?\d+\s*\)/g, "").replace(/\b\d+(\/\d+)?\b/g, "")
    .replace(/\b(BCT|PO)\b/g, "").replace(/\s+(LTDA|S\.?\/?A\.?|ME|EIRELI)\.?$/, "").replace(/\s+/g, " ").trim();
  return regraCliente(bruto.toUpperCase()) || regraCliente(limpo) || limpo || bruto;
}
function rotFix(s) {
  const x = String(s || "").toLowerCase();
  if (!x) return "—";
  if (x.includes("total")) return "Fixed";
  if (x.includes("parc")) return "Partial";
  if (x.includes("pend")) return "Unfixed";
  if (x.includes("preço fixo")) return "Fixed price";
  return s;
}
// "BRV-0002/24\A" e "BRV-0002/24A" são o mesmo contrato (a mesma chave do brascof-api)
const chaveCtr = (c) => String(c || "").trim().toUpperCase().replace(/\\/g, "");

const MESES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const rotMes = (k) => (k ? `${MESES[+k.slice(5, 7) - 1]}/${k.slice(2, 4)}` : "—");
const dataBR = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "");
const nf0 = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const n0 = (v) => (v == null || v === "" ? "" : nf0.format(v));
const n2 = (v) => (v == null || v === "" ? "" : nf2.format(v));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ehFixado = (r) => r.fix === "Fixed" || r.fix === "Fixed price";
const soma = (l, f) => l.reduce((s, r) => s + (Number(typeof f === "function" ? f(r) : r[f]) || 0), 0);
const diffMedio = (l) => { const c = l.filter((r) => r.dif != null && r.sc); const q = soma(c, "sc"); return q ? soma(c, (r) => r.dif * r.sc) / q : null; };
const naturais = (a, b) => String(a).localeCompare(String(b), "pt-BR", { numeric: true, sensitivity: "base" });
const plural = (n, s) => `${n0(n)} ${s}${n === 1 ? "" : "s"}`;
const ORDEM_FIX = ["Fixed", "Fixed price", "Partial", "Unfixed", "—"];
const ORDEM_SIT = ["Late", "Shipped (not closed yet)", "Scheduled (logistics)", "To ship", "To deliver"];
const tagFix = (f) => `<span class="tag ${{ "Fixed": "t-fixado", "Fixed price": "t-fixado", "Unfixed": "t-afixar", "Partial": "t-parcial" }[f] || "t-neutro"}">${esc(f)}</span>`;
const tagSit = (s) => `<span class="tag ${{ "Late": "t-atrasado", "Shipped (not closed yet)": "t-embarcado", "Scheduled (logistics)": "t-prog" }[s] || "t-neutro"}">${esc(s)}</span>`;

export async function renderEntregas(link, alvo, ctx) {
  alvo.innerHTML = `<div class="pos-carregando"><span class="spinner"></span> Loading sales from Digisul…</div>`;
  let BASE;
  try {
    BASE = await ctx.api.vendasAEntregar();
  } catch (e) {
    alvo.innerHTML = `<div class="vazio"><h3>Sales are not available</h3><p>${esc(e.message)}</p></div>`;
    return;
  }

  const host = document.createElement("div");
  alvo.innerHTML = "";
  alvo.appendChild(host);
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${CSS}</style>
    <div class="fonte" id="fonte"></div>
    <section class="card"><div class="filtros" id="filtros"></div><div class="chips" id="chips"></div></section>
    <section class="kpis" id="kpis"></section>
    <section class="card">
      <div class="linha-topo"><h2 id="tit-contratos">Contracts</h2><div class="acoes">
        <button class="btn" id="abrir-todos" type="button">Expand all months</button><button class="btn" id="fechar-todos" type="button">Collapse all</button>
        <button class="btn btn-pri" id="csv" type="button">Download CSV (filtered)</button></div></div>
      <div class="tab-wrap"><table id="contratos"></table></div>
      <p class="nota">Click a month to see its contracts. Truncated text: hover to see it in full.</p>
    </section>
    <section class="card">
      <div class="linha-topo"><h2>Summary by month</h2><span class="muted" style="font-size:12px">Click a month to filter (you can pick several).</span></div>
      <div class="tab-wrap" style="max-height:none"><table id="resumo"></table></div>
      <p class="nota">Average diff weighted by bags. Export: price and diff in cts/lb. Domestic: price in R$/bag. "Fixed" includes domestic fixed-price contracts.</p>
    </section>
    <div class="dica" id="dica" role="tooltip"></div>`;
  const $id = (i) => root.getElementById(i);

  // balão em português ao passar o mouse: colunas, filtros, opções, indicadores, etiquetas e
  // valores traduzidos; nos textos cortados (cliente, alerta, qualidade…), o texto inteiro
  const dica = $id("dica");
  let sobre = null;
  const ALVOS = ".ms-lista label, .ms > label, .busca > label, .kpi small, .tag, .pill, .g-fix, .sub, button, th, td";
  const chaveDica = (el) => {
    if (el.matches(".ms-lista label")) return el.querySelector("span")?.textContent.trim();
    const t = el.textContent.replace(/\s+/g, " ").trim();
    if (el.matches(".pill")) return t.replace(/^[\d.]+\s+/, "").replace(/^Contract$/, "Contracts");
    if (el.matches(".g-fix")) return "% Fixed";
    return t;
  };
  const esconderDica = () => { dica.classList.remove("on"); sobre = null; };
  const mostrarDica = (el) => {
    let html = "", soTexto = false;
    if (el.matches(".sub[data-full]")) { html = `<span>${esc(el.dataset.full)}</span>`; soTexto = true; }
    else if (el.matches("td.corta, td.corta-l")) {
      if (el.scrollWidth > el.clientWidth + 1) { html = `<span>${esc(el.textContent)}</span>`; soTexto = true; }
    } else {
      const d = DICAS[chaveDica(el)];
      if (d) html = `<b>${esc(d[0])}</b>${d[1] ? `<span>${esc(d[1])}</span>` : ""}`;
    }
    if (!html) { dica.classList.remove("on"); return; }
    dica.innerHTML = html;
    dica.classList.toggle("so-texto", soTexto);
    dica.classList.add("on");
    const r = el.getBoundingClientRect(), w = dica.offsetWidth, h = dica.offsetHeight;
    const x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8);
    const y = r.bottom + 8 + h > innerHeight - 8 ? r.top - h - 8 : r.bottom + 8;
    dica.style.left = `${x}px`;
    dica.style.top = `${Math.max(8, y)}px`;
  };
  root.addEventListener("mouseover", (ev) => {
    const el = ev.target.closest?.(ALVOS);
    if (el === sobre) return;
    sobre = el;
    if (el) mostrarDica(el); else dica.classList.remove("on");
  });
  host.addEventListener("mouseleave", esconderDica);
  host.addEventListener("wheel", esconderDica, { passive: true });
  root.addEventListener("scroll", esconderDica, true);
  root.addEventListener("click", esconderDica);

  const D = (BASE.linhas ?? []).map((r0) => {
    const r = { ...r0, mk: tr(T_MK, r0.mk), sit: tr(T_SIT, r0.sit), op: tr(T_OP, r0.op), bo: tr(T_BO, r0.bo), inc: tr(T_INC, r0.inc), un: tr(T_UN, r0.un) };
    r.mes = (r.emb || "").slice(0, 7); r.fix = rotFix(r.st); r.fmk = r.fm ? r.fm.slice(0, 7) : ""; r.cf = clienteFinal(r);
    return r;
  });
  // corretores: chegam depois (o brascof-api consulta o Digisul) e só para quem tem o Dashboard Brokers
  let corretores = null, corretoresQuando = "", corretoresStatus = "loading";
  const fonte = () => {
    $id("fonte").textContent = `Digisul (Position) as of ${BASE.carga || "—"} · 60 kg bags`
      + (corretoresStatus === "loading" ? " · loading brokers…" : corretores ? ` · brokers as of ${corretoresQuando}` : "");
  };

  let FILTROS, COLS;
  const definir = () => {
    const temCorretor = !!corretores;
    FILTROS = [
      { k: "mes", rot: "Shipment month", val: (r) => r.mes, fmt: rotMes, ord: (a, b) => (a < b ? -1 : 1) },
      { k: "mk", rot: "Market", val: (r) => r.mk },
      { k: "cli", rot: "Client / Importer", val: (r) => r.cli || "—" },
      { k: "cf", rot: "End client", val: (r) => r.cf },
      ...(temCorretor ? [{ k: "cor", rot: "Broker", multi: true, val: (r) => (r.cors && r.cors.length ? r.cors : ["No broker"]) }] : []),
      { k: "pd", rot: "Grade", val: (r) => r.pd || "—", ord: naturais },
      { k: "pn", rot: "Screen size", val: (r) => r.pn || "—", ord: naturais },
      { k: "fix", rot: "Fixation", val: (r) => r.fix, ord: (a, b) => ORDEM_FIX.indexOf(a) - ORDEM_FIX.indexOf(b) },
      { k: "op", rot: "Fixation option", val: (r) => r.op || "—" },
      { k: "fmk", rot: "Futures month", val: (r) => r.fmk, fmt: rotMes, ord: (a, b) => (a < b ? -1 : 1) },
      { k: "sit", rot: "Status", val: (r) => r.sit, ord: (a, b) => ORDEM_SIT.indexOf(a) - ORDEM_SIT.indexOf(b) },
      { k: "cert", rot: "Certification", val: (r) => (r.cert ? r.cert.split(" - ")[0] : "—") },
    ];
    COLS = [
      { k: "emb", rot: "Shipment", v: (r) => r.emb, h: (r) => (r.mk === "Domestic" ? dataBR(r.emb) : rotMes(r.mes)), csv: (r) => dataBR(r.emb) },
      { k: "mk", rot: "Market", v: (r) => r.mk },
      { k: "c", rot: "Contract", v: (r) => r.c, h: (r) => `<b>${esc(r.c)}</b>` },
      { k: "em", rot: "Issue date", v: (r) => r.em || "", h: (r) => dataBR(r.em), csv: (r) => dataBR(r.em) },
      { k: "ref", rot: "PH/PO", v: (r) => r.ref || "" },
      { k: "cli", rot: "Client / Importer", v: (r) => r.cli || "", cl: "corta" },
      { k: "cf", rot: "End client", v: (r) => r.cf, h: (r) => `<b style="font-weight:600">${esc(r.cf)}</b>` },
      { k: "fin", rot: "Alert (Digisul)", v: (r) => r.fin || "", cl: "corta" },
      { k: "pd", rot: "Grade", v: (r) => r.pd || "" },
      { k: "pn", rot: "Screen size", v: (r) => r.pn || "" },
      { k: "sc", rot: "Bags", v: (r) => r.sc, n: 0, soma: true },
      { k: "fix", rot: "Fixation", v: (r) => r.fix, h: (r) => tagFix(r.fix) },
      { k: "op", rot: "Fix. option", v: (r) => r.op || "" },
      { k: "lt", rot: "Lots", v: (r) => r.lt, n: 2, soma: true },
      { k: "la", rot: "Lots to fix", v: (r) => r.la, n: 2, soma: true },
      { k: "fmk", rot: "Exchange / month", v: (r) => r.fmk, h: (r) => (r.fmk ? `${esc(r.bo || "")} ${rotMes(r.fmk)}` : ""), csv: (r) => (r.fmk ? `${r.bo || ""} ${rotMes(r.fmk)}` : "") },
      { k: "pny", rot: "Fixed futures price", v: (r) => r.pny, n: 2 },
      { k: "dif", rot: "Diff", v: (r) => r.dif, n: 2 },
      { k: "pf", rot: "Final price", v: (r) => r.pf, n: 2 },
      { k: "un", rot: "Unit", v: (r) => r.un || "" },
      { k: "df", rot: "Fixation date", v: (r) => r.df || "", h: (r) => dataBR(r.df), csv: (r) => dataBR(r.df) },
      { k: "sit", rot: "Status", v: (r) => r.sit, h: (r) => tagSit(r.sit) + (r.bl || r.nav ? `<span class="sub" data-full="${esc([r.nav, r.etd ? "ETD " + dataBR(r.etd) : "", r.bl].filter(Boolean).join(" · "))}">${esc(r.nav || r.bl)}</span>` : ""),
        csv: (r) => [r.sit, r.nav, r.etd ? "ETD " + dataBR(r.etd) : "", r.bl].filter(Boolean).join(" · ") },
      { k: "inc", rot: "Incoterm / Mode", v: (r) => r.inc || "" },
      { k: "cert", rot: "Certification", v: (r) => r.cert || "", cl: "corta" },
      { k: "q", rot: "Quality", v: (r) => r.q || "", cl: "corta-l" },
      ...(temCorretor ? [{ k: "cor", rot: "Broker", v: (r) => (r.cors || []).join(", "), cl: "corta" }] : []),
    ];
  };
  definir();
  const estado = { sel: Object.fromEntries([...FILTROS.map((f) => f.k), "cor"].map((k) => [k, new Set()])), busca: "", aberto: null, abertos: new Set(), ord: { col: "emb", desc: false } };

  const valsDe = (f, r) => (f.multi ? f.val(r) : [f.val(r)]);
  const filtrar = (exceto = null) => {
    const b = estado.busca.trim().toLowerCase();
    return D.filter((r) => FILTROS.every((f) => f.k === exceto || !estado.sel[f.k].size || valsDe(f, r).some((v) => estado.sel[f.k].has(v)))
      && (!b || [r.c, r.ref, r.cli, r.cf, r.fin, r.q, r.pn, r.pd].some((x) => String(x || "").toLowerCase().includes(b))));
  };

  /* ---------- filtros de seleção múltipla ---------- */
  const caixaFiltros = $id("filtros");
  const montarFiltros = () => {
    caixaFiltros.innerHTML = FILTROS.map((f) => `<div class="ms" data-k="${f.k}"><label>${esc(f.rot)}</label>
      <button type="button" class="ms-btn"><span>All</span><i>▼</i></button>
      <div class="ms-pop" hidden><div class="ms-topo"><input type="search" placeholder="Search…"><div class="ms-acoes"><button type="button" class="lnk" data-marcar>Select visible</button><small>none selected = all</small><button type="button" class="lnk" data-limpar>Clear</button></div></div><div class="ms-lista"></div></div></div>`).join("")
      + `<div class="busca"><label>Search contract, PH/PO, client, quality</label><input type="search" id="busca" placeholder="e.g. BRAS-0484, PH101451, Cultur…" value="${esc(estado.busca)}"></div>
      <button type="button" class="btn" id="limpar-tudo">Clear filters</button>`;
    estado.aberto = null;
  };
  const opcoes = (f) => {
    const base = filtrar(f.k), cont = new Map();
    for (const r of base) for (const v of valsDe(f, r)) cont.set(v, (cont.get(v) || 0) + 1);
    const todos = new Set([...D.flatMap((r) => valsDe(f, r)), ...estado.sel[f.k]]);
    return [...todos].sort(f.ord || naturais).map((v) => ({ v, n: cont.get(v) || 0 }));
  };
  const desenharLista = (caixa) => {
    const f = FILTROS.find((x) => x.k === caixa.dataset.k), sel = estado.sel[f.k];
    const termo = caixa.querySelector("input").value.trim().toLowerCase();
    const lista = opcoes(f).filter((o) => !termo || (f.fmt ? f.fmt(o.v) : o.v).toLowerCase().includes(termo));
    const el = caixa.querySelector(".ms-lista"), rolagem = el.scrollTop;
    el.innerHTML = lista.map((o) => `<label class="${o.n ? "" : "zero"}"><input type="checkbox" value="${esc(o.v)}"${sel.has(o.v) ? " checked" : ""}><span>${esc(f.fmt ? f.fmt(o.v) : o.v)}</span><b>${o.n}</b></label>`).join("") || `<p class="muted" style="padding:6px">Nothing found.</p>`;
    el.scrollTop = rolagem;
    caixa.querySelector("[data-limpar]").disabled = !sel.size;
  };
  const rotuloBotao = (f) => {
    const sel = [...estado.sel[f.k]];
    if (!sel.length) return "All";
    const t = sel.sort(f.ord || naturais).map((v) => (f.fmt ? f.fmt(v) : v));
    return t.length <= 2 ? t.join(", ") : `${t.length} selected`;
  };
  const valorOriginal = (f, s) => { for (const r of D) for (const v of valsDe(f, r)) if (String(v) === s) return v; return s; };
  const fecharPop = () => { root.querySelectorAll(".ms-pop").forEach((p) => (p.hidden = true)); estado.aberto = null; };
  caixaFiltros.addEventListener("click", (ev) => {
    if (ev.target.closest("#limpar-tudo")) { FILTROS.forEach((f) => estado.sel[f.k].clear()); estado.busca = ""; $id("busca").value = ""; atualizar(); return; }
    const caixa = ev.target.closest(".ms");
    if (!caixa) return;
    const f = FILTROS.find((x) => x.k === caixa.dataset.k);
    if (ev.target.closest(".ms-btn")) {
      const abrir = estado.aberto !== f.k;
      fecharPop();
      if (abrir) { estado.aberto = f.k; caixa.querySelector(".ms-pop").hidden = false; caixa.querySelector("input").value = ""; desenharLista(caixa); caixa.querySelector("input").focus(); }
    } else if (ev.target.closest("[data-limpar]")) { estado.sel[f.k].clear(); atualizar(); }
    else if (ev.target.closest("[data-marcar]")) {
      caixa.querySelectorAll(".ms-lista input").forEach((i) => estado.sel[f.k].add(valorOriginal(f, i.value)));
      atualizar();
    }
  });
  caixaFiltros.addEventListener("change", (ev) => {
    const i = ev.target;
    if (!i.matches(".ms-lista input")) return;
    const f = FILTROS.find((x) => x.k === i.closest(".ms").dataset.k), v = valorOriginal(f, i.value);
    i.checked ? estado.sel[f.k].add(v) : estado.sel[f.k].delete(v);
    atualizar();
  });
  caixaFiltros.addEventListener("input", (ev) => {
    if (ev.target.id === "busca") { estado.busca = ev.target.value; atualizar(); }
    else if (ev.target.closest(".ms-topo")) desenharLista(ev.target.closest(".ms"));
  });
  // clique fora de um filtro fecha a lista (o caminho do evento atravessa o Shadow DOM);
  // os ouvintes do document se desligam sozinhos quando a página sai da tela
  const foraDoFiltro = (ev) => {
    if (!host.isConnected) { document.removeEventListener("click", foraDoFiltro); document.removeEventListener("keydown", esc_); return; }
    if (!ev.composedPath().some((el) => el.classList?.contains("ms"))) fecharPop();
  };
  const esc_ = (ev) => { if (!host.isConnected) return; if (ev.key === "Escape") fecharPop(); };
  document.addEventListener("click", foraDoFiltro);
  document.addEventListener("keydown", esc_);

  $id("chips").addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-k]");
    if (!b) return;
    const f = FILTROS.find((x) => x.k === b.dataset.k);
    estado.sel[f.k].delete(valorOriginal(f, b.dataset.v));
    atualizar();
  });

  /* ---------- resumo por mês ---------- */
  $id("resumo").addEventListener("click", (ev) => {
    const linha = ev.target.closest("tr[data-mes]");
    if (!linha) return;
    const s = estado.sel.mes, m = linha.dataset.mes;
    s.has(m) ? s.delete(m) : s.add(m);
    atualizar();
  });
  const tabelaResumo = (l) => {
    const meses = [...new Set(l.map((r) => r.mes))].sort();
    const linha = (rot, g, attrs = "") => {
      const ex = g.filter((r) => r.mk === "Export"), it = g.filter((r) => r.mk === "Domestic");
      const q = soma(g, "sc"), fx = soma(g.filter(ehFixado), "sc"), pct = q ? fx / q : 0;
      const dE = diffMedio(ex), dI = diffMedio(it);
      return `<tr${attrs}><td>${rot}</td><td class="n">${g.length}</td><td class="n">${n0(soma(ex, "sc"))}</td><td class="n">${n0(soma(it, "sc"))}</td><td class="n">${n0(q)}</td>
        <td class="n">${n0(fx)}</td><td class="n">${n0(soma(g.filter((r) => r.fix === "Unfixed"), "sc"))}</td><td><span class="barra"><i style="width:${(pct * 100).toFixed(1)}%"></i></span>${Math.round(pct * 100)}%</td>
        <td class="n">${n2(soma(g, "la"))}</td><td class="n${dE < 0 ? " neg" : ""}">${dE == null ? "" : n2(dE)}</td><td class="n${dI < 0 ? " neg" : ""}">${dI == null ? "" : n2(dI)}</td>
        <td class="n">${g.filter((r) => r.pf != null).length}</td><td class="n">${g.filter((r) => r.sit === "Late").length || ""}</td></tr>`;
    };
    return `<thead><tr><th>Month</th><th class="n">Contracts</th><th class="n">Export bags</th><th class="n">Domestic bags</th><th class="n">Total bags</th><th class="n">Fixed (bags)</th><th class="n">Unfixed (bags)</th><th>% fixed</th><th class="n">Lots to fix</th><th class="n">Avg diff export</th><th class="n">Avg diff domestic</th><th class="n">Priced</th><th class="n">Late</th></tr></thead>
      <tbody>${meses.map((m) => linha(rotMes(m), l.filter((r) => r.mes === m), ` data-mes="${m}"${estado.sel.mes.has(m) ? ' class="sel"' : ""}`)).join("")}</tbody>
      <tfoot>${linha("Total", l)}</tfoot>`;
  };

  /* ---------- contratos (drill-down por mês) ---------- */
  $id("contratos").addEventListener("click", (ev) => {
    const g = ev.target.closest("tr[data-grupo]");
    if (g) { const m = g.dataset.grupo; estado.abertos.has(m) ? estado.abertos.delete(m) : estado.abertos.add(m); atualizar(); return; }
    const th = ev.target.closest("thead th[data-k]");
    if (!th) return;
    estado.ord = { col: th.dataset.k, desc: estado.ord.col === th.dataset.k ? !estado.ord.desc : false };
    atualizar();
  });
  $id("abrir-todos").onclick = () => { filtrar().forEach((r) => estado.abertos.add(r.mes)); atualizar(); };
  $id("fechar-todos").onclick = () => { estado.abertos.clear(); atualizar(); };
  const ordenar = (l) => {
    const c = COLS.find((x) => x.k === estado.ord.col) ?? COLS[0], d = estado.ord.desc ? -1 : 1;
    return [...l].sort((a, b) => {
      const va = c.v(a), vb = c.v(b);
      if (va == null || va === "") return 1;
      if (vb == null || vb === "") return -1;
      const r = typeof va === "number" ? va - vb : naturais(va, vb);
      return (r || naturais(a.mk, b.mk) || naturais(a.cli || "", b.cli || "") || naturais(a.c, b.c)) * d;
    });
  };
  const celula = (c, r) => {
    const v = c.v(r);
    if (c.h) return `<td class="${c.cl || ""}">${c.h(r)}</td>`;
    if (c.n != null) return `<td class="n${v < 0 ? " neg" : ""}">${c.n ? n2(v) : n0(v)}</td>`;
    return `<td class="${c.cl || ""}">${esc(v)}</td>`;
  };
  // uma linha por mês com os totais; clicando, abre os contratos do mês
  // (com um mês só no filtro, ou procurando um contrato, já abre direto)
  const linhasPorMes = (l) => {
    const meses = [...new Set(l.map((r) => r.mes))].sort();
    const abreTudo = meses.length === 1 || !!estado.busca.trim();
    const iSacas = COLS.findIndex((c) => c.k === "sc");
    return meses.map((m) => {
      const g = l.filter((r) => r.mes === m), aberto = abreTudo || estado.abertos.has(m);
      const q = soma(g, "sc"), pct = q ? soma(g.filter(ehFixado), "sc") / q : 0;
      const ex = g.filter((r) => r.mk === "Export").length, it = g.length - ex;
      const cab = `<tr class="grupo${aberto ? " aberto" : ""}" data-grupo="${m}"><td colspan="${iSacas}"><div class="g-cab">
          <span class="g-seta">▶</span><span class="g-mes">${rotMes(m)}</span>
          <span class="pill">${plural(g.length, "Contract")}</span>${ex ? `<span class="pill exp">${n0(ex)} Export</span>` : ""}${it ? `<span class="pill dom">${n0(it)} Domestic</span>` : ""}</div></td>
        ${COLS.slice(iSacas).map((c) => c.k === "fix" ? `<td><span class="g-fix"><span class="barra"><i style="width:${(pct * 100).toFixed(1)}%"></i></span>${Math.round(pct * 100)}% Fixed</span></td>`
          : c.soma ? `<td class="n">${c.n ? n2(soma(g, c.k)) : n0(soma(g, c.k))}</td>` : "<td></td>").join("")}</tr>`;
      return cab + (aberto ? ordenar(g).map((r) => `<tr class="item">${COLS.map((c) => celula(c, r)).join("")}</tr>`).join("") : "");
    }).join("");
  };
  const tabelaContratos = (l) => {
    const o = estado.ord;
    return `<thead><tr>${COLS.map((c) => `<th data-k="${c.k}" class="${c.n != null ? "n " : ""}${o.col === c.k ? "ord" + (o.desc ? " desc" : "") : ""}">${esc(c.rot)}</th>`).join("")}</tr></thead>
      <tbody>${linhasPorMes(l) || `<tr><td colspan="${COLS.length}" class="muted">No contracts match these filters.</td></tr>`}</tbody>
      <tfoot><tr>${COLS.map((c, i) => (i === 0 ? `<td>Total</td>` : c.soma ? `<td class="n">${c.n ? n2(soma(l, c.k)) : n0(soma(l, c.k))}</td>` : `<td></td>`)).join("")}</tr></tfoot>`;
  };

  /* ---------- CSV ---------- */
  $id("csv").onclick = () => {
    const l = ordenar(filtrar());
    const cel = (c, r) => { const v = c.csv ? c.csv(r) : c.v(r); if (v == null) return ""; if (typeof v === "number") return String(v).replace(".", ","); return `"${String(v).replace(/"/g, '""')}"`; };
    const txt = [COLS.map((c) => `"${c.rot}"`).join(";"), ...l.map((r) => COLS.map((c) => cel(c, r)).join(";"))].join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + txt], { type: "text/csv;charset=utf-8" }));
    a.download = `Sales to deliver ${(BASE.carga || "").slice(0, 10).replace(/\//g, "-")}.csv`;
    root.appendChild(a); a.click(); a.remove();
  };

  /* ---------- tudo ---------- */
  function atualizar() {
    const l = filtrar();
    for (const f of FILTROS) {
      const caixa = caixaFiltros.querySelector(`.ms[data-k="${f.k}"]`);
      caixa.classList.toggle("ativo", estado.sel[f.k].size > 0);
      caixa.querySelector(".ms-btn span").textContent = rotuloBotao(f);
      if (estado.aberto === f.k) desenharLista(caixa);
    }
    $id("chips").innerHTML = FILTROS.flatMap((f) => [...estado.sel[f.k]].sort(f.ord || naturais).map((v) =>
      `<span class="chip">${esc(f.rot)}: <b>${esc(f.fmt ? f.fmt(v) : v)}</b><button type="button" data-k="${f.k}" data-v="${esc(v)}" title="Remove">×</button></span>`)).join("");
    const q = soma(l, "sc"), fx = soma(l.filter(ehFixado), "sc"), af = soma(l.filter((r) => r.fix === "Unfixed"), "sc");
    const ex = l.filter((r) => r.mk === "Export"), it = l.filter((r) => r.mk === "Domestic");
    const atr = l.filter((r) => r.sit === "Late");
    const dE = diffMedio(ex), dI = diffMedio(it);
    $id("kpis").innerHTML = [
      ["Contracts", n0(l.length), `${ex.length} export · ${it.length} domestic`],
      ["Bags to deliver", n0(q), `${n0(soma(ex, "sc"))} export · ${n0(soma(it, "sc"))} domestic`],
      ["Fixed", n0(fx), q ? `${Math.round((fx / q) * 100)}% of bags` : ""],
      ["Unfixed", n0(af), `${n2(soma(l, "la"))} lots to fix`],
      ["Avg diff", dE == null ? "—" : n2(dE), `export · domestic: ${dI == null ? "—" : n2(dI)}`],
      ["Late", n0(atr.length), atr.length ? `${n0(soma(atr, "sc"))} bags` : "none"],
    ].map(([a, b, c]) => `<div class="kpi"><small>${a}</small><strong>${b}</strong><em>${c}</em></div>`).join("");
    $id("resumo").innerHTML = tabelaResumo(l);
    $id("tit-contratos").textContent = `Contracts (${l.length})`;
    $id("contratos").innerHTML = tabelaContratos(l);
  }

  fonte();
  montarFiltros();
  atualizar();

  // corretores das vendas (Dashboard Brokers): contrato → nomes. Sem acesso, segue sem eles.
  ctx.api.corretoresDigisul?.().then((j) => {
    const mapa = new Map();
    for (const r of j.linhas ?? []) {
      if (r.tipo !== "SALE" || !r.nome) continue;
      const k = chaveCtr(r.contrato);
      (mapa.get(k) ?? mapa.set(k, new Set()).get(k)).add(r.nome);
    }
    corretores = mapa;
    corretoresQuando = j.consultadoEm ? new Date(j.consultadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "";
    for (const r of D) {
      const k = chaveCtr(r.c), s = mapa.get(k) || mapa.get(k.replace(/^(BR[A-Z]+-\d+\/\d{2}).*$/, "$1"));
      r.cors = s ? [...s] : null;
    }
  }).catch(() => { corretores = null; }).finally(() => {
    corretoresStatus = "done";
    if (!host.isConnected) return;
    definir();
    fonte();
    montarFiltros();
    atualizar();
  });
}
