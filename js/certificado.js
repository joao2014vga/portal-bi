// Certificados: página nativa do portal com a posição long/short de um
// certificado (começando pelo C.A.F.E. Practices) e os contratos certificados.
// Base: todas as compras e exportações gravadas pela sincronização com o Digisul
// (position-calc.js, certificadosDaApi) + ajustes manuais em bi_cert_ajustes —
// contratos encerrados que o Digisul não deixa mais editar.
//
// Páginas (link cadastrado em bi_dashboards):
//   portal:cert-cp   C.A.F.E. Practices
//   portal:cert-4c   4C
import { esc, $, $$, icon, toast, modal, confirmar, tempoRelativo, cabecalho as cabecalhoPagina } from "./ui.js";
import { fmtN, fmtMes, fmtData, ligarSegmentos, vigiarNegativos, carregarXlsx } from "./position.js";
import { t as traduzir, LOCALE } from "./i18n.js";

export const ehPainelCert = (link) => /^portal:cert-/.test(link ?? "");
// "C.A.F.E. Practices (CP)"; quando o nome já é o código, só "4C"
const nomeCert = (c) => (c.nome === c.codigo ? c.nome : `${c.nome} (${c.codigo})`);

// Contrato entra quando o certificador tem o certificado, mesmo junto com outros
// ("RAINFOREST ALIANCE,EUDR,CAFE PRATICES"). Até 30/10/2026 a exportação não trazia o
// CP do Digisul, então a venda emitida até essa data também entra pelo cliente no
// Alertas ou na qualidade (`cliente`) ou pelo certificado escrito na descrição da
// qualidade (`descricao`, ex.: "C.A.F.E. PRACTICES VERIFIED") — regra conferida
// contra o Power BI. As emitidas depois contam só pela certificação.
const CERTS = {
  "portal:cert-cp": {
    // o controle começa em nov/26 com a sobra da planilha (aba By producer) como saldo inicial
    codigo: "CP", nome: "C.A.F.E. Practices", inicio: "2026-11",
    re: /\bCP\b|PRATIC|PRACTIC/i,
    // produtor que já passou do volume que pode ser usado: a sobra não entra no saldo
    // inicial e as compras dele não contam (dá para incluir uma a uma, se precisar)
    bloqueado: { re: /ALL?YSSON/i, nome: "Allysson" },
    // a regra vale para os contratos emitidos até `ate`: em 30/10/2026 o Digisul passou a
    // trazer a certificação das exportações, e os contratos novos contam só por ela
    venda: { cliente: /STARBUCK|\bSBUX\b|\bSTBX\b/i, descricao: /C\.?\s?A\.?\s?F\.?\s?E\.?\s+PRA[CT]?TICES|\bCP\b/i, ate: "2026-10-30" },
  },
  "portal:cert-4c": {
    // sem planilha de controle: o saldo começa na primeira compra 4C do Digisul e soma
    // tudo até hoje ("4C SERVICES GMBH", às vezes com EUDR / Rainforest junto)
    codigo: "4C", nome: "4C", inicio: null,
    re: /\b4\s*C\b/i,
  },
};

const NOMES_MES = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];
// embarque como no Power BI: "NOVEMBER 2026"
const mesExtenso = (iso) => (iso ? `${NOMES_MES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : "—");
const hojeYm = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const abaAberta = new Map(), buscaAberta = new Map();
const mesAnterior = (ym) => { const [y, m] = ym.split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; };
const soma = (rows, k) => rows.reduce((s, r) => s + (r[k] ?? 0), 0);
const contratos = (n) => `${fmtN(n)} ${n === 1 ? "contract" : "contracts"}`;

// mês do movimento: compra pelo vencimento (como no Power BI; base antiga sem vencimento:
// entrega real, senão a prevista); venda pelo mês de embarque
const mesCompra = (r) => (r.vencimento ?? r.entrega ?? r.prev_entrega ?? r.emissao)?.slice(0, 7) ?? null;
const mesVenda = (r) => (r.embarque ?? r.data_bl ?? r.prev_carga ?? r.emissao)?.slice(0, 7) ?? null;
// cliente final da exportação: primeiro trecho do Alertas ("STARBUCKS - PO60029548 - SH101356")
const clienteDoAlerta = (r) => (r.alertas ? r.alertas.split(/\s+-\s+/)[0].trim() : null) || r.importador;

// Junta a base do Digisul com os ajustes manuais. Cada contrato ganha:
//   _auto  o certificado está no Digisul (_regra: pela regra das vendas) · _ajuste inclusão/exclusão manual
//   _conta entra na posição · _sacas quantidade considerada · _mes mês do movimento
function montar(base, ajustes, cert) {
  const aj = new Map(ajustes.map((a) => [`${a.tipo}|${a.contrato}`, a]));
  const usados = new Set();
  const preparar = (lista, tipo) => lista.map((r) => {
    const chave = `${tipo}|${r.contrato}`;
    const a = aj.get(chave) ?? null;
    if (a) usados.add(chave);
    const peloCertificado = cert.re.test(r.certificado ?? "");
    const regra = !peloCertificado && tipo === "venda" && !!cert.venda && (r.emissao ?? "").slice(0, 10) <= cert.venda.ate
      && (cert.venda.cliente.test(`${r.alertas ?? ""} ${r.qualidade ?? ""}`) || cert.venda.descricao.test(r.qualidade ?? ""));
    const bloqueado = tipo === "compra" && !!cert.bloqueado?.re.test(r.fornecedor ?? "");
    const auto = (peloCertificado || regra) && !bloqueado;
    const conta = a ? a.acao === "incluir" : auto;
    return {
      ...r, _tipo: tipo, _auto: auto, _regra: regra, _bloqueado: bloqueado && peloCertificado, _ajuste: a, _conta: conta,
      _sacas: conta && a?.sacas != null ? Number(a.sacas) : r.sacas,
      _mes: tipo === "compra" ? mesCompra(r) : mesVenda(r),
      ...(tipo === "venda" ? { _cliente: clienteDoAlerta(r) } : {}),
    };
  });
  // só contratos do mês de início do controle em diante
  const doInicio = (r) => !cert.inicio || (r._mes ?? "") >= cert.inicio;
  const compras = preparar(base.compras, "compra").filter(doInicio);
  const todasVendas = preparar(base.vendas, "venda");
  const vendas = todasVendas.filter(doInicio);
  // exportações embarcadas antes do controle: não entram na posição, mas podem ser
  // vinculadas às compras (as sacas saem da sobra e do saldo inicial)
  const anteriores = todasVendas.filter((r) => !doInicio(r) && (r._conta || r._ajuste?.acao === "excluir")).map((r) => ({ ...r, _anterior: true }));
  // ajustes de contratos que não vêm mais do Digisul (renomeados ou apagados)
  const orfaos = ajustes.filter((a) => !usados.has(`${a.tipo}|${a.contrato}`));
  return { compras, vendas, anteriores, orfaos };
}

// Histórico das compras BRC com o certificado: as linhas gravadas (importadas da
// planilha ou incluídas pela tela) e, sozinhas, as compras que o Digisul traz a
// partir do início do controle. Sobra = sacas − usado antes do portal − sacas
// vinculadas pela tela. A sobra das compras vencidas antes do início é o saldo
// inicial, menos a do produtor bloqueado; as que vencem depois entram na posição
// pelo Digisul, no mês do vencimento.
function montarHistorico(historico, vinculos, compras, cert) {
  const novos = (vinculos ?? []).map((v) => ({ ...v, sacas: Number(v.sacas) || 0 }));
  const gravadas = (historico ?? []).map((h) => ({ ...h, _chave: `h:${h.id}`, _origem: h.origem ?? "planilha",
    _novos: novos.filter((v) => v.historico_id === h.id) }));
  const nomes = new Set(gravadas.map((h) => h.compra));
  const doDigisul = compras.filter((r) => r._conta && !nomes.has(r.contrato)).map((r) => ({
    compra: r.contrato, fornecedor: r.fornecedor, sacas: r._sacas, usado: 0, vencimento: r.vencimento, vinculos: [],
    _chave: `d:${r.contrato}`, _origem: "digisul", _novos: novos.filter((v) => v.historico_id == null && v.compra === r.contrato) }));
  const linhas = [...gravadas, ...doDigisul].map((h) => {
    const antes = (Number(h.sacas) || 0) - (Number(h.usado) || 0);
    const vinculado = soma(h._novos, "sacas");
    const bloqueado = !!cert.bloqueado?.re.test(h.fornecedor ?? "");
    const vencida = !cert.inicio || (h.vencimento ?? "").slice(0, 7) < cert.inicio;
    return { ...h, _usado: (Number(h.usado) || 0) + vinculado, _sobra: antes - vinculado, _bloqueado: bloqueado, _vencida: vencida,
      _inicial: vencida && !bloqueado && h._origem !== "digisul" ? antes : 0, _produtor: produtor(h.fornecedor) };
  });
  const porProdutor = new Map();
  for (const h of linhas) {
    const p = porProdutor.get(h._produtor) ?? porProdutor.set(h._produtor, { nome: h._produtor, n: 0, sacas: 0, usado: 0, sobra: 0, estoque: 0, futuro: 0, inicial: 0, bloqueado: h._bloqueado }).get(h._produtor);
    p.n++; p.sacas += Number(h.sacas) || 0; p.usado += h._usado; p.sobra += h._sobra; p.inicial += h._inicial;
    if (h._vencida) p.estoque += h._sobra; else p.futuro += h._sobra;
  }
  const produtores = [...porProdutor.values()].sort((a, b) => b.estoque - a.estoque || a.nome.localeCompare(b.nome));
  // sacas de cada exportação que já têm origem: as da planilha e as vinculadas pela tela
  const porVenda = new Map();
  for (const h of linhas) {
    for (const v of h.vinculos ?? []) porVenda.set(v.venda, (porVenda.get(v.venda) ?? 0) + (Number(v.sacas) || 0));
    for (const v of h._novos) porVenda.set(v.venda, (porVenda.get(v.venda) ?? 0) + v.sacas);
  }
  return { linhas, produtores, porVenda, novos, gravadas: gravadas.length, inicial: soma(linhas, "_inicial"),
    excluido: soma(linhas.filter((h) => h._vencida && h._bloqueado), "_sobra") };
}
// mesmo produtor com grafias diferentes ("PRIMAVERA AGRONEGOCIOS" e "… LTDA")
const produtor = (s) => String(s ?? "—").toUpperCase().replace(/[.,]/g, " ").replace(/\b(LTDA|S\s*A|ME|EIRELI|E OUTROS)\b/g, "").replace(/\s+/g, " ").trim() || "—";

// Posição por mês: comprado, vendido e saldo acumulado (a partir do saldo inicial), sem pular meses
function posicaoMensal(compras, vendas, inicial = 0, inicio = null) {
  const meses = new Map();
  const linha = (ym) => meses.get(ym) ?? meses.set(ym, { ym, compras: 0, vendas: 0, nc: 0, nv: 0 }).get(ym);
  for (const r of compras) if (r._mes) { const l = linha(r._mes); l.compras += r._sacas ?? 0; l.nc++; }
  for (const r of vendas) if (r._mes) { const l = linha(r._mes); l.vendas += r._sacas ?? 0; l.nv++; }
  if (inicial && inicio) linha(inicio);
  if (!meses.size) return [];
  const chaves = [...meses.keys()].sort();
  const lista = [];
  let [y, m] = chaves[0].split("-").map(Number);
  const fim = chaves[chaves.length - 1];
  let acum = inicial;
  for (;;) {
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    const l = meses.get(ym) ?? { ym, compras: 0, vendas: 0, nc: 0, nv: 0 };
    l.saldo = l.compras - l.vendas;
    l.abertura = acum;
    acum += l.saldo;
    l.acumulado = acum;
    // compra do mês: quanto a falta cresce neste mês (o mês em que as compras diminuem a falta não pede compra)
    l.comprar = Math.max(0, Math.max(0, -acum) - Math.max(0, -l.abertura));
    lista.push(l);
    if (ym >= fim) break;
    if (++m > 12) { m = 1; y++; }
  }
  return lista;
}

const hojeIso = () => new Date().toISOString().slice(0, 10);
// sobra disponível hoje: compras já vencidas, fora o produtor bloqueado
const disponivel = (h) => h._sobra >= 0.5 && !h._bloqueado && (h.vencimento ?? "") <= hojeIso();

function origem(r) {
  if (r._ajuste?.acao === "excluir") return `<span class="pill pill-critico" title="${esc(quemLancou(r._ajuste))}">Excluded</span>`;
  if (r._ajuste) {
    const parcial = r._ajuste.sacas != null ? ` · ${fmtN(r._ajuste.sacas)} bags` : "";
    return `<span class="pill pill-alerta" title="${esc(quemLancou(r._ajuste))}">Manual${parcial}</span>`;
  }
  return r._regra ? `<span class="pill" title="Export without the certificate in Digisul, counted by the client or quality description">Digisul · rule</span>` : `<span class="pill">Digisul</span>`;
}
const quemLancou = (a) => [a.autor, a.created_at ? fmtData(a.created_at.slice(0, 10)) : null, a.obs].filter(Boolean).join(" · ");

function origemHist(h) {
  if (h._origem === "digisul") return `<span class="pill" title="Purchase with the certificate in Digisul, due from the start of the control">Digisul</span>`;
  const quem = [h.importado_por, h.alterado_por ? `edited by ${h.alterado_por}` : null, h.obs].filter(Boolean).join(" · ");
  return h._origem === "manual" ? `<span class="pill pill-alerta" title="${esc(quem)}">Manual</span>`
    : `<span class="pill" ${quem ? `title="${esc(quem)}"` : ""}>Spreadsheet${h.alterado_por ? " · edited" : ""}</span>`;
}

// =====================================================================
// PÁGINA
// =====================================================================
// ctx = { api, gerente (pode lançar ajustes), admin, recarregar }
export async function renderCert(link, alvo, ctx) {
  vigiarNegativos(alvo);
  const cert = CERTS[link];
  if (!cert) { alvo.innerHTML = `<div class="vazio">${icon("alert")}<h3>Unknown certificate page</h3></div>`; return; }
  alvo.innerHTML = `<div class="pos-carregando"><span class="spinner"></span> Loading certificate…</div>`;
  let base, ajustes, historico, vinculos;
  try {
    [base, ajustes, historico, vinculos] = await Promise.all([ctx.api.certBase(), ctx.api.certAjustes(cert.codigo),
      ctx.api.certHistorico(cert.codigo), ctx.api.certVinculos(cert.codigo)]);
  } catch (e) {
    alvo.innerHTML = `<div class="vazio">${icon("lock")}<h3>Certificate data is not available</h3><p>${esc(e.message)}</p></div>`;
    return;
  }
  if (!base) {
    alvo.innerHTML = `<div class="pos"><div class="vazio">${icon("chart")}<h3>No Digisul data yet</h3>
      <p>The purchases and export sales come from the Digisul update, every 2 hours on business days.${ctx.gerente ? " Click “Update now” to load them." : ""}</p>
      ${ctx.gerente ? `<button class="btn btn-primary" id="certSync">${icon("refresh")}<span>Update now</span></button>` : ""}</div></div>`;
    ligarSync(alvo, ctx);
    return;
  }

  const { compras, vendas, anteriores, orfaos } = montar(base, ajustes, cert);
  const cc = compras.filter((r) => r._conta), vc = vendas.filter((r) => r._conta);
  const hist = montarHistorico(historico, vinculos, compras, cert);
  for (const r of [...vendas, ...anteriores]) r._vinculado = hist.porVenda.get(r.contrato) ?? 0;
  const vinculaveis = [...vendas, ...anteriores.filter((r) => r._conta)];
  const inicial = hist.inicial;
  const meses = posicaoMensal(cc, vc, inicial, cert.inicio);
  const atual = hojeYm();
  const ateHoje = meses.filter((l) => l.ym <= atual);
  // saldo hoje: a sobra das compras já vencidas (fora o produtor bloqueado), já sem as
  // sacas vinculadas a exportações; sem histórico, o saldo acumulado até o mês atual
  const saldoHoje = hist.gravadas ? soma(hist.linhas.filter(disponivel), "_sobra")
    : ateHoje.length ? ateHoje[ateHoje.length - 1].acumulado : inicial;
  const saldoFinal = meses.length ? meses[meses.length - 1].acumulado : inicial;
  const fimHistorico = cert.inicio ? fmtMes(mesAnterior(cert.inicio) + "-01") : null;
  // exportações do Digisul, para mostrar embarque e cliente nos vínculos do histórico
  const vendaPorContrato = new Map(base.vendas.map((r) => [r.contrato, { mes: mesVenda(r), cliente: clienteDoAlerta(r), sacas: r.sacas }]));

  // a aba fica a mesma quando a página recarrega depois de salvar algo
  let aba = ["exportacoes", "compras", "produtor"].includes(abaAberta.get(link)) ? abaAberta.get(link) : "posicao";
  let busca = buscaAberta.get(link) ?? "", mes = "";
  let venceDe = "", venceAte = "", filtroExp = "", filtroBrc = "", produtorBrc = "";
  const abertos = new Set(), expAbertas = new Set(), brcAbertas = new Set();
  // produtores fora da soma "Selected": começa sem o produtor bloqueado
  const desmarcados = new Set(hist.produtores.filter((x) => x.bloqueado).map((x) => x.nome));
  const editar = ctx.gerente && vinculos !== null;

  // Contratos atrás de um número do Long / short: compras do mês (pelo vencimento),
  // vendas do mês (pelo embarque) ou as compras da planilha que formam o estoque inicial.
  // yms "*" = todos os meses (rodapé)
  const abrirContratosMes = (col, yms) => {
    const doMes = (r) => yms === "*" || r._mes === yms;
    const quando = yms && yms !== "*" ? fmtMes(yms + "-01") : "all months";
    const dataCurta = (iso) => (iso ? fmtData(iso.slice(0, 10)) : "—");
    const tabela = (cab, linhas, total, colTotal) => `<div class="tabela-wrap pos-tabela"><table class="tabela tabela-num">
        <thead><tr>${cab.map(([t, n]) => `<th${n ? ' class="num"' : ""}>${esc(t)}</th>`).join("")}</tr></thead>
        <tbody>${linhas.length ? linhas.join("") : `<tr><td colspan="${cab.length}" class="vazio-td">No contracts.</td></tr>`}</tbody>
        ${linhas.length ? `<tfoot><tr class="total"><th scope="row" colspan="${colTotal}">Total</th>${total}</tr></tfoot>` : ""}
      </table></div>`;
    const resumo = (n, sacas) => `<div class="pos-alt-resumo"><span><span>Contracts</span>: <strong>${fmtN(n)}</strong></span>
      <span><span>Bags</span>: <strong class="pos-alt-ef">${fmtN(sacas)}</strong></span></div>`;
    let titulo, corpo;
    if (col === "compra") {
      const lista = cc.filter(doMes).sort((a, b) => String(a.vencimento ?? "").localeCompare(String(b.vencimento ?? "")) || (b._sacas ?? 0) - (a._sacas ?? 0));
      titulo = `${cert.codigo} purchases · ${quando}`;
      corpo = resumo(lista.length, soma(lista, "_sacas")) + tabela(
        [["Contract"], ["Supplier"], ["City"], ["Quality"], ["Due date"], ["Bags", true], ["Source"]],
        lista.map((r) => `<tr><td>${esc(r.contrato)}</td><td>${esc(r.fornecedor ?? "—")}</td><td>${esc(r.cidade ?? "—")}</td>
          <td>${esc(r.padrao ?? "—")}</td><td>${esc(dataCurta(r.vencimento))}</td>${num(r._sacas ?? 0, true)}<td>${origem(r)}</td></tr>`),
        `${num(soma(lista, "_sacas"), true)}<td></td>`, 5);
    } else if (col === "venda") {
      abrirVendasMeses(yms, resumo, tabela);
      return;
    } else {
      const lista = hist.linhas.filter((h) => h._inicial >= 0.5).sort((a, b) => b._inicial - a._inicial);
      titulo = `Opening stock · end of ${fimHistorico ?? ""}`;
      corpo = `<p class="muted pos-nota">Leftover of the BRC purchases in the history spreadsheet that were due before the control started${cert.bloqueado ? ` (without ${esc(cert.bloqueado.nome)})` : ""}.</p>`
        + resumo(lista.length, soma(lista, "_inicial")) + tabela(
        [["BRC contract"], ["Producer"], ["Farm"], ["Due date"], ["Bags", true], ["Used", true], ["Leftover", true]],
        lista.map((h) => `<tr><td>${esc(h.compra)}</td><td>${esc(h.fornecedor ?? "—")}</td><td>${esc(h.fazenda ?? "—")}</td>
          <td>${esc(dataCurta(h.vencimento))}</td>${num(Number(h.sacas) || 0)}${num(Number(h.usado) || 0)}${num(h._inicial, true)}</tr>`),
        `${num(soma(lista.map((h) => ({ s: Number(h.sacas) || 0 })), "s"))}${num(soma(lista.map((h) => ({ u: Number(h.usado) || 0 })), "u"))}${num(soma(lista, "_inicial"), true)}`, 4);
    }
    modal({ titulo, largura: "modal-lg cert-modal-largo", corpo });
    $$(".modal").at(-1)?.classList.add("pos");
  };

  // Vendas de exportação por mês de embarque: começa no mês clicado (ou em todos, pelo
  // rodapé) e dá para marcar outros meses; com mais de um, cada mês ganha uma linha
  // com o nome e o subtotal. "Save image" baixa o que está marcado, em inglês.
  const abrirVendasMeses = (yms, resumo, tabela) => {
    const mesesV = [...new Set(vc.map((r) => r._mes ?? ""))].sort();
    const sel = new Set(yms === "*" ? mesesV : [yms ?? ""]);
    const rotMes = (ym) => (ym ? fmtMes(ym + "-01") : "No date");
    const grupos = () => mesesV.filter((m) => sel.has(m)).map((ym) => ({
      ym, linhas: vc.filter((r) => (r._mes ?? "") === ym)
        .sort((a, b) => String(a.embarque ?? "").localeCompare(String(b.embarque ?? "")) || (b._sacas ?? 0) - (a._sacas ?? 0)),
    }));
    const tituloSel = (gs, mes) => `${cert.codigo} export sales · ${!gs.length ? "no month"
      : gs.length === mesesV.length && gs.length > 1 ? "all months" : gs.map((g) => (g.ym ? mes(g.ym) : "No date")).join(", ")}`;
    // colunas como na planilha de vendas: Bags logo depois do contrato e, no fim, From BRC e Source
    const MEIO = 13; // colunas entre Bags e From BRC
    const dataC = (iso) => `<td class="nowrap">${iso ? esc(fmtData(String(iso).slice(0, 10))) : "—"}</td>`;
    const dec = (v, casas) => (v == null || v === "" ? `<td class="num">—</td>` : `<td class="num ${v < 0 ? "neg" : ""}">${fmtN(v, casas ?? (Number.isInteger(Number(v)) ? 0 : 2))}</td>`);
    const conteudo = (gs) => {
      const todas = gs.flatMap((g) => g.linhas);
      const varios = gs.length > 1;
      const linhas = gs.flatMap((g) => [
        ...(varios ? [`<tr class="cert-mes-grupo"><td class="nowrap"><strong>${esc(rotMes(g.ym))}</strong> · ${fmtN(g.linhas.length)} <span>${g.linhas.length === 1 ? "contract" : "contracts"}</span></td>
          ${num(soma(g.linhas, "_sacas"), true)}<td colspan="${MEIO}"></td>${num(soma(g.linhas, "_vinculado"))}<td></td></tr>`] : []),
        ...g.linhas.map((r) => `<tr><td class="nowrap">${esc(r.contrato)}</td>${num(r._sacas ?? 0, true)}<td class="nowrap">${esc(r.referencia || "—")}</td>
          <td class="nowrap">${esc(rotMes(r._mes))}</td>${dataC(r.data_saida)}${dataC(r.data_bl)}${dataC(r.data_fix)}
          <td class="cert-cli">${esc(r.alertas || r._cliente || "—")}</td><td>${esc(r.importador ?? "—")}</td><td>${esc(r.padrao ?? "—")}</td>
          ${dec(r.lotes_a_fixar, 2)}${dec(r.vlr_fixado, 2)}${dec(r.diferencial)}<td>${esc(r.opcao_fix || "—")}</td>
          <td class="cert-qual">${esc(r.qualidade ?? "—")}</td>${num(r._vinculado ?? 0)}<td>${origem(r)}</td></tr>`),
      ]);
      return resumo(todas.length, soma(todas, "_sacas")) + tabela(
        [["Contract"], ["Bags", true], ["Client contract"], ["Shipment"], ["Stuffing date"], ["BL date"], ["Date fix"], ["Final client (alert)"],
          ["Importer"], ["Grade"], ["Lots to fix", true], ["Price fixed", true], ["Diff", true], ["Fixation option"], ["Quality"], ["From BRC", true], ["Source"]],
        linhas, `${num(soma(todas, "_sacas"), true)}<td colspan="${MEIO}"></td>${num(soma(todas, "_vinculado"))}<td></td>`, 1);
    };
    const botoesMes = () => `<button type="button" data-ym="*" class="${sel.size === mesesV.length ? "on" : ""}">All</button>${mesesV.map((m) =>
      `<button type="button" data-ym="${esc(m)}" class="${sel.has(m) ? "on" : ""}" aria-pressed="${sel.has(m)}">${esc(rotMes(m))}</button>`).join("")}`;
    const gs0 = grupos();
    const { form } = modal({
      titulo: tituloSel(gs0, (ym) => fmtMes(ym + "-01")),
      largura: "modal-lg cert-modal-vendas",
      corpo: `<div class="cert-vm-barra">
          <span class="muted">Shipment months</span>
          <div class="seg" id="certVmMeses" role="group" aria-label="Shipment months">${botoesMes()}</div>
          <button type="button" class="btn" id="certVmImagem" title="Download the selected months as an image, in English">${icon("image")}<span>Save image</span></button>
        </div>
        <div id="certVmCorpo">${conteudo(gs0)}</div>`,
    });
    form.classList.add("pos");
    const redesenhar = () => {
      const gs = grupos();
      $("h2", form).textContent = tituloSel(gs, (ym) => fmtMes(ym + "-01"));
      $("#certVmMeses", form).innerHTML = botoesMes();
      $("#certVmCorpo", form).innerHTML = conteudo(gs);
      $("#certVmImagem", form).disabled = !gs.some((g) => g.linhas.length);
    };
    $("#certVmMeses", form).addEventListener("click", (e) => {
      const b = e.target.closest("[data-ym]");
      if (!b) return;
      const ym = b.dataset.ym;
      if (ym === "*") { if (sel.size === mesesV.length) sel.clear(); else mesesV.forEach((m) => sel.add(m)); }
      else if (!sel.delete(ym)) sel.add(ym);
      redesenhar();
    });
    $("#certVmImagem", form).addEventListener("click", (ev) => {
      const gs = grupos();
      salvarImagemVendas(ev.currentTarget, { cert, atualizado: base.atualizado_em, grupos: gs, titulo: tituloSel(gs, mesEn) });
    });
  };

  // Exportações do certificado (as com CP ou pela regra da Starbucks, inclusive as
  // embarcadas antes do controle e as excluídas à mão), com as compras BRC de onde
  // saem as sacas
  const exportacoes = [...vendas.filter((r) => r._conta || r._ajuste?.acao === "excluir"), ...anteriores];
  const usosPorVenda = new Map();
  for (const h of hist.linhas) {
    for (const v of [...h.vinculos, ...h._novos]) {
      if (!usosPorVenda.has(v.venda)) usosPorVenda.set(v.venda, []);
      usosPorVenda.get(v.venda).push({ h, sacas: Number(v.sacas) || 0, quem: h._novos.includes(v) ? quemLancou(v) : null });
    }
  }
  const tetoExp = (r) => Number(r._sacas ?? r.sacas) || 0;
  const faltaExp = (r) => (r._conta ? tetoExp(r) - (r._vinculado ?? 0) : 0);
  const FILTROS_EXP = {
    "": (r) => r._conta,
    posicao: (r) => r._conta && !r._anterior,
    antes: (r) => r._anterior && r._conta,
    falta: (r) => faltaExp(r) >= 0.5,
    excluido: (r) => r._ajuste?.acao === "excluir",
  };

  const desenhar = () => {
    buscaAberta.set(link, busca);
    const t = busca.trim().toLowerCase();
    const abas = `<nav class="cab-abas" role="tablist" id="certAba">${[["posicao", "Long / short"],
      ["exportacoes", `${cert.codigo} exports (${exportacoes.filter((r) => r._conta).length})`], ["compras", `By BRC purchase (${hist.linhas.length})`],
      ["produtor", "By producer"]].map(([k, rot]) =>
      `<button type="button" role="tab" data-k="${k}" class="${k === aba ? "on" : ""}" aria-selected="${k === aba}">${esc(rot)}</button>`).join("")}</nav>`;

    // compra necessária: quanto falta para cobrir as entregas até o mês (o clicado na
    // tabela; sem clique, o primeiro mês daqui em diante que fica short). Compras que
    // vencem antes entram no saldo acumulado e já reduzem a conta.
    const mesNec = mes || meses.find((l) => l.ym >= atual && l.acumulado < 0)?.ym || null;
    const iNec = meses.findIndex((l) => l.ym === mesNec);
    const nec = iNec >= 0 ? Math.max(0, -meses[iNec].acumulado) : 0;
    const necAntes = iNec > 0 ? Math.max(0, -meses[iNec - 1].acumulado) : Math.max(0, -inicial);
    const lMes = meses.find((l) => l.ym === mes);

    // número que abre os contratos dele (só quando há algo atrás)
    const clic = (td, col, yms, title = "Click to see the contracts") => (td.includes('class="zero"') ? td
      : td.replace('<td class="num', `<td data-col="${col}" data-yms="${yms}" title="${esc(title)}" class="pos-cel-clic num`));

    const corpoPosicao = () => `
      <div class="pos-kpis">
        ${cert.inicio ? kpi("Opening stock", fmtN(inicial), `end of <span>${esc(fimHistorico)}</span>${cert.bloqueado && hist.excluido ? ` · excl. <span>${esc(cert.bloqueado.nome)}</span>` : ""}`, "", "inicial") : ""}
        ${kpi("Purchased", fmtN(soma(cc, "_sacas")), contratos(cc.length), "", "compra")}
        ${kpi("Sold (export)", fmtN(-soma(vc, "_sacas")), contratos(vc.length), "", "venda")}
        ${kpi("Balance today", fmtN(saldoHoje), hist.gravadas ? "in stock, after the links" : `up to <span>${esc(fmtMes(atual + "-01"))}</span> · ${saldoHoje < 0 ? "short" : "long"}`, "", "hoje")}
        ${kpi("To buy", nec >= 0.5 ? fmtN(nec) : "–", !mesNec ? "no shortfall ahead"
          : `${nec >= 0.5 ? "to cover up to" : "covered up to"} <span>${esc(fmtMes(mesNec + "-01"))}</span>${nec - necAntes >= 0.5 ? ` · <span>${esc(fmtN(nec - necAntes))}</span> in the month` : ""}`,
          nec >= 0.5 ? "cert-kpi-comprar" : "")}
      </div>

      <div class="pos-card">
        <div class="pos-card-h pos-card-h-linha"><div><h2>Long / short by month</h2>
          <p class="muted">Each month starts with what is left from the previous one, adds the purchases (by due month) and takes out the export sales (by shipment month). A negative end means bags short; “To buy in the month” is only the new shortfall of that month. Click a month to see the total to buy up to it, or a number to see its contracts.</p></div>
          ${lMes ? `<div class="cert-mes-acoes"><strong>${esc(fmtMes(mes + "-01"))}</strong>
            ${lMes.nc ? `<button type="button" class="btn" data-ver-mes="produtor" title="Open the purchases of this month">Purchases (${lMes.nc})</button>` : ""}
            ${lMes.nv ? `<button type="button" class="btn" data-ver-mes="exportacoes" title="Open the export sales of this month">Export sales (${lMes.nv})</button>` : ""}
            <button type="button" class="link" id="certLimparMes">${icon("x")}Clear month</button></div>` : ""}</div>
        <div class="tabela-wrap pos-tabela"><table class="tabela tabela-num">
          <thead><tr><th>Month</th>
            <th class="num" title="What is left from the previous month (the first month starts with the opening stock). Negative = already short">Start of month</th>
            <th class="num" title="CP purchases due in the month">Purchases</th>
            <th class="num" title="CP export sales shipped in the month">Sales</th>
            <th class="num" title="Start of month + purchases − sales. Negative = bags short up to this month">End of month</th>
            <th class="num" title="Bags that this month adds to the shortfall: buy them to cover its shipments">To buy in the month</th></tr></thead>
          <tbody>${meses.length ? meses.map((l, i) => `<tr class="clicavel ${l.ym === mes ? "linha-sel" : ""}" data-mes="${l.ym}" ${l.ym === atual ? `title="Current month"` : ""}>
            <td>${l.ym === atual ? "<strong>" : ""}${esc(fmtMes(l.ym + "-01"))}${l.ym === atual ? "</strong> <span class=\"muted\">· today</span>" : ""}</td>
            ${i === 0 && inicial ? clic(num(l.abertura), "inicial", "", `Opening stock · end of ${fimHistorico ?? ""} · click to see the purchases`) : num(l.abertura)}${clic(num(l.compras), "compra", l.ym)}${clic(num(-l.vendas), "venda", l.ym)}${num(l.acumulado, true)}
            <td class="num ${l.comprar >= 0.5 ? "cert-falta forte" : ""}">${l.comprar >= 0.5 ? esc(fmtN(l.comprar)) : `<span class="zero">–</span>`}</td></tr>`).join("")
            : `<tr><td colspan="6" class="vazio-td">No ${esc(cert.codigo)} contracts yet.</td></tr>`}</tbody>
          ${meses.length ? `<tfoot><tr><td>Total</td>${clic(num(inicial), "inicial", "")}${clic(num(soma(meses, "compras")), "compra", "*")}${clic(num(-soma(meses, "vendas")), "venda", "*")}${num(saldoFinal, true)}<td></td></tr></tfoot>` : ""}
        </table></div>
      </div>`;

    const corpo = { exportacoes: () => corpoExportacoes(t), compras: () => corpoCompras(t), produtor: () => corpoProdutor(t) }[aba] ?? corpoPosicao;
    alvo.innerHTML = `<div class="pos">
      ${cabecalhoPagina({
        titulo: nomeCert(cert),
        data: base.atualizado_em ? new Date(base.atualizado_em).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" }) : "",
        sub: `Digisul data updated <strong>${esc(tempoRelativo(base.atualizado_em))}</strong>
          ${cert.inicio ? `<span>· contracts starting <span>${esc(fmtMes(cert.inicio + "-01"))}</span></span>` : ""}
          <span>· all figures in 60 kg bags</span>`,
        acoes: `<button class="btn" id="certImagem" title="Download the indicators and the long / short table as an image, in English">${icon("image")}<span>Save image</span></button>
          ${ctx.gerente ? `<button class="btn" id="certSync" title="Fetch Digisul now">${icon("refresh")}<span>Update now</span></button>
          <button class="btn btn-primary" id="certIncluir">${icon("plus")}<span>Include contract</span></button>` : ""}`,
        abas,
      })}

      ${orfaos.length ? `<div class="aviso-inline alerta">${icon("alert")}<span>Included or excluded manually but no longer found in Digisul: <strong>${esc(orfaos.map((a) => a.contrato).join(", "))}</strong></span></div>` : ""}
      ${cert.inicio && !hist.gravadas ? `<div class="aviso-inline alerta">${icon("alert")}<span>${historico === null
        ? "The opening stock comes from the history spreadsheet: run section 13 of supabase/schema.sql in the Supabase SQL Editor, then import it in the By producer tab."
        : "No history imported yet, so the position starts at zero. Import the control spreadsheet in the By producer tab."}</span></div>` : ""}
      ${ctx.gerente && historico !== null && vinculos === null ? `<div class="aviso-inline alerta">${icon("alert")}<span>To edit the history and link shipments here, run section 14 of supabase/schema.sql in the Supabase SQL Editor.</span></div>` : ""}

      ${corpo()}
    </div>`;

    ligarSync(alvo, ctx);
    const irPara = (k) => { aba = k; abaAberta.set(link, k); };
    ligarSegmentos(alvo, "certAba", (k) => { irPara(k); desenhar(); });
    const fb = $("#certBusca", alvo);
    fb?.addEventListener("input", () => { busca = fb.value; desenhar(); const n = $("#certBusca", alvo); n.focus(); n.setSelectionRange(busca.length, busca.length); });
    $("#certMes", alvo)?.addEventListener("change", (e) => { mes = e.target.value; desenhar(); });
    $("#certFiltroExp", alvo)?.addEventListener("change", (e) => { filtroExp = e.target.value; desenhar(); });
    $("#certFiltroBrc", alvo)?.addEventListener("change", (e) => { filtroBrc = e.target.value; desenhar(); });
    $("#certProdutorBrc", alvo)?.addEventListener("change", (e) => { produtorBrc = e.target.value; desenhar(); });
    // indicadores: abrem a aba (com o filtro) dos contratos que formam o número
    const IR = {
      inicial: () => { irPara("produtor"); venceDe = ""; venceAte = cert.inicio ? mesAnterior(cert.inicio) : ""; },
      compra: () => { irPara("produtor"); venceDe = cert.inicio ?? ""; venceAte = ""; },
      hoje: () => { irPara("produtor"); venceDe = ""; venceAte = atual; },
      venda: () => { irPara("exportacoes"); filtroExp = "posicao"; },
    };
    $$("[data-ir]", alvo).forEach((k) => {
      const ir = () => {
        IR[k.dataset.ir]?.(); mes = ""; busca = "";
        desenhar();
        $(".cab", alvo)?.scrollIntoView({ behavior: "smooth", block: "start" });
      };
      k.addEventListener("click", ir);
      k.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), ir()));
    });
    $("#certLimparMes", alvo)?.addEventListener("click", () => { mes = ""; desenhar(); });
    // mês clicado: o "To buy" passa a ser até ele; os contratos do mês abrem pelos botões
    $$("[data-mes]", alvo).forEach((tr) => tr.addEventListener("click", () => { mes = mes === tr.dataset.mes ? "" : tr.dataset.mes; desenhar(); }));
    // número da tabela: abre os contratos atrás dele (sem marcar o mês)
    $$(".pos-cel-clic[data-col]", alvo).forEach((td) => td.addEventListener("click", (e) => {
      e.stopPropagation();
      abrirContratosMes(td.dataset.col, td.dataset.yms);
    }));
    $$("[data-ver-mes]", alvo).forEach((b) => b.addEventListener("click", () => {
      irPara(b.dataset.verMes); busca = "";
      if (aba === "produtor") { venceDe = mes; venceAte = mes; mes = ""; } else filtroExp = "posicao";
      desenhar();
    }));
    $("#certVenceDe", alvo)?.addEventListener("change", (e) => { venceDe = e.target.value; if (venceAte && venceDe > venceAte) venceAte = venceDe; desenhar(); });
    $("#certVenceAte", alvo)?.addEventListener("change", (e) => { venceAte = e.target.value; if (venceDe && venceAte && venceDe > venceAte) venceDe = venceAte; desenhar(); });
    $("#certLimparVence", alvo)?.addEventListener("click", () => { venceDe = ""; venceAte = ""; desenhar(); });
    // "+" e "Expand all" nas duas listas (produtores e exportações); botões e caixinhas
    // dentro da linha não abrem nem fecham
    const abrirFechar = (chave, conjunto) => $$(`[data-${chave}]`, alvo).forEach((tr) => tr.addEventListener("click", (e) => {
      if (e.target.closest("button, input, a")) return;
      const n = tr.dataset[chave];
      if (!conjunto.delete(n)) conjunto.add(n);
      desenhar();
    }));
    abrirFechar("produtor", abertos);
    abrirFechar("exp", expAbertas);
    abrirFechar("brc", brcAbertas);
    $("#certAbrirTodos", alvo)?.addEventListener("click", (e) => {
      const [chave, conjunto] = aba === "produtor" ? ["produtor", abertos] : aba === "compras" ? ["brc", brcAbertas] : ["exp", expAbertas];
      if (e.currentTarget.dataset.abrir) $$(`[data-${chave}]`, alvo).forEach((tr) => conjunto.add(tr.dataset[chave])); else conjunto.clear();
      desenhar();
    });
    $$("[data-sel]", alvo).forEach((c) => c.addEventListener("change", () => { if (c.checked) desmarcados.delete(c.dataset.sel); else desmarcados.add(c.dataset.sel); desenhar(); }));
    $("#certSelTodos", alvo)?.addEventListener("change", (e) => {
      const nomes = $$("[data-sel]", alvo).map((c) => c.dataset.sel);
      nomes.forEach((n) => (e.target.checked ? desmarcados.delete(n) : desmarcados.add(n)));
      desenhar();
    });
    $$("[data-desvincular]", alvo).forEach((b) => b.addEventListener("click", () => {
      const [venda, chave] = JSON.parse(b.dataset.desvincular);
      desvincular(venda, hist.linhas.find((h) => h._chave === chave), historico, hist, cert, ctx);
    }));
    $("#certIncluir", alvo)?.addEventListener("click", () => abrirInclusao(compras, vendas, cert, ctx));
    $("#certImportar", alvo)?.addEventListener("click", () => abrirImportacao(cert, ctx, hist.linhas.filter((h) => h._origem === "planilha").length, hist.novos.length));
    $("#certExportar", alvo)?.addEventListener("click", (ev) => exportarExcel(ev.currentTarget, { cert, hist, meses, inicial, fimHistorico, vendaPorContrato }));
    $("#certExportarBrc", alvo)?.addEventListener("click", (ev) => exportarUsoBrc(ev.currentTarget, cert, listaCompras(t), usosDaCompra));
    $("#certVinculosDia", alvo)?.addEventListener("click", () => abrirVinculosDoDia(cert, hist));
    $("#certImagem", alvo)?.addEventListener("click", (ev) => salvarImagem(ev.currentTarget, {
      cert, atualizado: base.atualizado_em, meses, inicial, fimHistorico, atual, saldoFinal, excluido: hist.excluido,
      comprado: soma(cc, "_sacas"), nCompras: cc.length, vendido: soma(vc, "_sacas"), nVendas: vc.length,
      saldoHoje, gravadas: hist.gravadas, nec, necAntes, mesNec,
    }));
    $("#certNovaCompra", alvo)?.addEventListener("click", () => abrirCompra(null, historico, cert, ctx));
    $$("[data-editar-compra]", alvo).forEach((b) => b.addEventListener("click", () => abrirCompra(historico.find((h) => String(h.id) === b.dataset.editarCompra), historico, cert, ctx)));
    $$("[data-remover-compra]", alvo).forEach((b) => b.addEventListener("click", () => removerCompra(hist.linhas.find((h) => String(h.id) === b.dataset.removerCompra), cert, ctx)));
    $$("[data-usar]", alvo).forEach((b) => b.addEventListener("click", () => abrirUso(hist.linhas.find((h) => h._chave === b.dataset.usar), vinculaveis, hist, cert, ctx)));
    $$("[data-vincular]", alvo).forEach((b) => b.addEventListener("click", () => abrirVinculo(vinculaveis.find((r) => r.contrato === b.dataset.vincular), hist, cert, ctx)));
    $$("[data-acao]", alvo).forEach((b) => b.addEventListener("click", () => executarAcao(b.dataset, [...compras, ...vendas, ...anteriores], cert, ctx)));
  };

  // Aba das exportações: cada BRAS com o certificado, quantas sacas já têm compra BRC
  // e quantas faltam; o "+" mostra as compras (com Unlink) e "Link" escolhe as compras
  const corpoExportacoes = (t) => {
    const mesesExp = [...new Set(exportacoes.map((r) => r._mes).filter(Boolean))].sort().reverse();
    const lista = exportacoes.filter(FILTROS_EXP[filtroExp] ?? FILTROS_EXP[""])
      .filter((r) => !mes || r._mes === mes)
      .filter((r) => !t || [r.contrato, r._cliente, r.importador, r.alertas, ...(usosPorVenda.get(r.contrato) ?? []).map((u) => u.h.compra)]
        .some((x) => String(x ?? "").toLowerCase().includes(t)))
      .sort((a, b) => String(b._mes ?? "").localeCompare(String(a._mes ?? "")) || a.contrato.localeCompare(b.contrato, "en", { numeric: true }));
    const todosAbertos = lista.length && lista.every((r) => expAbertas.has(r.contrato));
    const colunas = 9 + (editar ? 1 : 0);
    return `<div class="pos-filtros">
        <label class="busca sm">${icon("search")}<input type="search" id="certBusca" placeholder="Search BRAS, client or BRC purchase…" value="${esc(busca)}"></label>
        <select id="certFiltroExp" aria-label="Filter">
          <option value="">All ${esc(cert.codigo)} exports</option>
          <option value="posicao" ${filtroExp === "posicao" ? "selected" : ""}>In the position</option>
          <option value="antes" ${filtroExp === "antes" ? "selected" : ""}>Before the control</option>
          <option value="falta" ${filtroExp === "falta" ? "selected" : ""}>Missing BRC purchase</option>
          <option value="excluido" ${filtroExp === "excluido" ? "selected" : ""}>Excluded</option></select>
        <select id="certMes" aria-label="Shipment month"><option value="">All months</option>${mesesExp.map((m) =>
          `<option value="${m}" ${m === mes ? "selected" : ""}>${esc(fmtMes(m + "-01"))}</option>`).join("")}</select>
        ${lista.length ? `<button type="button" class="btn" id="certAbrirTodos" data-abrir="${todosAbertos ? "" : "1"}">${todosAbertos ? "Collapse all" : "Expand all"}</button>` : ""}
        ${botaoVinculosDia}
      </div>
      <div class="pos-resumo">
        <span><strong>${fmtN(lista.length)}</strong> ${lista.length === 1 ? "contract" : "contracts"}</span>
        <span><strong>${fmtN(lista.reduce((s, r) => s + tetoExp(r), 0))}</strong> bags</span>
        <span><strong>${fmtN(soma(lista, "_vinculado"))}</strong> from BRC purchases</span>
        <span><strong>${fmtN(lista.reduce((s, r) => s + Math.max(0, faltaExp(r)), 0))}</strong> missing</span>
      </div>
      <div class="tabela-wrap pos-tabela pos-contratos"><table class="tabela tabela-num cert-exportacoes">
        <thead><tr><th>Contract</th><th>Client (alert)</th><th>Importer</th><th>Shipment</th><th class="num">Bags</th><th class="num">From BRC</th><th class="num">Missing</th><th>Status</th><th></th>${editar ? "<th></th>" : ""}</tr></thead>
        <tbody>${lista.length ? lista.map((r) => {
          const us = usosPorVenda.get(r.contrato) ?? [];
          const aberto = expAbertas.has(r.contrato);
          const falta = faltaExp(r);
          return `<tr class="clicavel cert-prod" data-exp="${esc(r.contrato)}" aria-expanded="${aberto}">
              <td><span class="cert-mais">${aberto ? "−" : "+"}</span>${esc(r.contrato)}</td>
              <td title="${esc(r.alertas ?? "")}">${esc(r._cliente ?? "—")}</td><td>${esc(r.importador ?? "—")}</td>
              <td>${esc(r._mes ? fmtMes(r._mes + "-01") : "—")}</td>${num(tetoExp(r))}${num(r._vinculado ?? 0)}
              <td class="num ${falta >= 0.5 ? "cert-falta" : ""}">${falta >= 0.5 ? esc(fmtN(falta)) : falta <= -0.5 ? `<span class="pill pill-critico" title="More bags linked than the export">${esc(fmtN(-falta))} over</span>` : `<span class="zero">–</span>`}</td>
              <td>${r._anterior && r._conta ? `<span class="pill" title="Shipped before the control started: not in the position; the bags it uses come out of the opening stock">Before the control</span>` : origem(r)}</td>
              <td class="cert-acoes">${editar && r._conta ? `<button type="button" class="link" data-vincular="${esc(r.contrato)}" title="Which BRC purchases this export came from">${icon("link")}Link</button>` : ""}</td>
              ${editar ? `<td class="cert-acoes">${acao(r)}</td>` : ""}</tr>
            ${aberto ? (us.length ? us.map(({ h, sacas, quem }) => `<tr class="cert-brc" ${quem ? `title="${esc(`Linked in the portal · ${quem}`)}"` : ""}>
                <td>${esc(h.compra)}${quem ? ` <span class="pill">Portal</span>` : ""}</td><td>${esc(h.fornecedor ?? "—")}</td><td>${esc(h.fazenda ?? "—")}</td>
                <td>${esc(h.vencimento ? fmtData(h.vencimento.slice(0, 10)) : "—")}</td><td></td>${num(sacas)}<td></td><td></td>
                <td class="cert-acoes">${editar ? `<button type="button" class="link" data-desvincular="${esc(JSON.stringify([r.contrato, h._chave]))}" title="Remove this link: the bags go back to the leftover of the purchase">${icon("x")}Unlink</button>` : ""}</td>${editar ? "<td></td>" : ""}</tr>`).join("")
              : `<tr class="cert-brc"><td colspan="${colunas}" class="muted">No BRC purchase linked yet.${editar && r._conta ? " Use “Link” to choose the purchases." : ""}</td></tr>`) : ""}`;
        }).join("") : `<tr><td colspan="${colunas}" class="vazio-td">No exports match these filters.</td></tr>`}</tbody>
      </table></div>`;
  };

  // Excel dos vínculos feitos pelo portal num dia, no formato da planilha de controle (para o e-mail)
  const botaoVinculosDia = vinculos !== null && hist.novos.length
    ? `<button type="button" class="btn" id="certVinculosDia" title="Excel of the links made in the portal on a date, one row per BRC purchase and one column per export">${icon("download")}<span>Links by date</span></button>` : "";

  // usos de uma compra BRC: os BRAS da planilha, os vinculados pelo portal e, se o "usado"
  // da planilha passa da soma dos BRAS dela, a diferença (usada antes do portal, sem BRAS)
  const usosDaCompra = (h) => {
    const daPlanilha = h.vinculos ?? [];
    const us = [...daPlanilha.map((v) => ({ v, quem: null })), ...h._novos.map((v) => ({ v, quem: quemLancou(v) }))].map(({ v, quem }) => {
      const d = vendaPorContrato.get(v.venda);
      return { venda: v.venda, sacas: Number(v.sacas) || 0, cliente: d?.cliente ?? null, mes: d?.mes ?? null, quem, portal: !!quem, autor: quem ? v.autor : null, data: quem ? v.created_at : null };
    });
    const semBras = (Number(h.usado) || 0) - daPlanilha.reduce((s, v) => s + (Number(v.sacas) || 0), 0);
    if (semBras >= 0.5) us.push({ venda: null, sacas: semBras, cliente: null, mes: null, quem: null, portal: false });
    return us;
  };

  // Aba By BRC purchase: cada compra BRC com as sacas do contrato, quanto já foi usado
  // e a sobra; o "+" mostra os BRAS para onde as sacas foram (da planilha e do portal)
  const FILTROS_BRC = {
    "": () => true,
    sobra: (h) => h._sobra >= 0.5,
    usado: (h) => Math.abs(h._sobra) < 0.5,
    passou: (h) => h._sobra <= -0.5,
    sem: (h) => h._usado < 0.5,
  };
  const listaCompras = (t) => hist.linhas.filter(FILTROS_BRC[filtroBrc] ?? FILTROS_BRC[""])
    .filter((h) => !produtorBrc || h._produtor === produtorBrc)
    .filter((h) => !t || [h.compra, h.id_cert, h.fornecedor, h.fazenda, ...usosDaCompra(h).map((u) => u.venda)]
      .some((x) => String(x ?? "").toLowerCase().includes(t)))
    .sort((a, b) => String(a.vencimento ?? "").localeCompare(String(b.vencimento ?? "")) || a.compra.localeCompare(b.compra, "en", { numeric: true }));
  const corpoCompras = (t) => {
    if (!hist.linhas.length) return `<div class="vazio">${icon("file")}<h3>No BRC purchases yet</h3><p>Import the control spreadsheet in the By producer tab.</p></div>`;
    const lista = listaCompras(t);
    const todosAbertos = lista.length && lista.every((h) => brcAbertas.has(h._chave));
    const colunas = 9 + (editar ? 1 : 0);
    return `<div class="pos-filtros">
        <label class="busca sm">${icon("search")}<input type="search" id="certBusca" placeholder="Search BRC, producer or BRAS…" value="${esc(busca)}"></label>
        <select id="certFiltroBrc" aria-label="Filter">
          <option value="">All BRC purchases</option>
          <option value="sobra" ${filtroBrc === "sobra" ? "selected" : ""}>With leftover</option>
          <option value="usado" ${filtroBrc === "usado" ? "selected" : ""}>Fully used</option>
          <option value="passou" ${filtroBrc === "passou" ? "selected" : ""}>Used more than the contract</option>
          <option value="sem" ${filtroBrc === "sem" ? "selected" : ""}>Not used yet</option></select>
        <select id="certProdutorBrc" aria-label="Producer">
          <option value="">All producers</option>${[...new Set(hist.linhas.map((h) => h._produtor))].sort((a, b) => a.localeCompare(b)).map((p) =>
            `<option value="${esc(p)}" ${p === produtorBrc ? "selected" : ""}>${esc(p)}</option>`).join("")}</select>
        ${lista.length ? `<button type="button" class="btn" id="certAbrirTodos" data-abrir="${todosAbertos ? "" : "1"}">${todosAbertos ? "Collapse all" : "Expand all"}</button>
          <button type="button" class="btn" id="certExportarBrc" title="Download this list: one row per BRC purchase and one per export it went to">${icon("download")}<span>Export to Excel</span></button>` : ""}
        ${botaoVinculosDia}
      </div>
      <div class="pos-resumo">
        <span><strong>${fmtN(lista.length)}</strong> ${lista.length === 1 ? "BRC purchase" : "BRC purchases"}</span>
        <span><strong>${fmtN(lista.reduce((s, h) => s + (Number(h.sacas) || 0), 0))}</strong> bags</span>
        <span><strong>${fmtN(soma(lista, "_usado"))}</strong> used in exports</span>
        <span><strong>${fmtN(soma(lista, "_sobra"))}</strong> leftover</span>
      </div>
      <div class="tabela-wrap pos-tabela pos-contratos"><table class="tabela tabela-num cert-exportacoes">
        <thead><tr><th>BRC contract</th><th>Producer</th><th>Farm</th><th>Due date</th><th class="num">Bags</th><th class="num">Used</th><th class="num">Leftover</th><th class="num">Exports</th><th></th>${editar ? "<th></th>" : ""}</tr></thead>
        <tbody>${lista.length ? lista.map((h) => {
          const us = usosDaCompra(h);
          const aberto = brcAbertas.has(h._chave);
          const nBras = new Set(us.filter((u) => u.venda).map((u) => u.venda)).size;
          return `<tr class="clicavel cert-prod ${h._bloqueado ? "cert-bloqueado" : ""}" data-brc="${esc(h._chave)}" aria-expanded="${aberto}">
              <td><span class="cert-mais">${aberto ? "−" : "+"}</span>${esc(h.compra)}${h.id_cert ? ` <span class="muted">· ${esc(h.id_cert)}</span>` : ""}</td>
              <td>${esc(h.fornecedor ?? "—")}${h._bloqueado ? ` <span class="pill pill-critico" title="Over the volume we can use: the leftover is not counted">Over limit</span>` : ""}</td>
              <td>${esc(h.fazenda ?? "—")}</td><td>${esc(h.vencimento ? fmtData(h.vencimento.slice(0, 10)) : "—")}</td>
              ${num(Number(h.sacas) || 0)}${num(h._usado)}
              <td class="num forte ${h._sobra <= -0.5 ? "neg" : ""}">${h._sobra <= -0.5 ? `<span class="pill pill-critico" title="More bags used than the contract">${esc(fmtN(-h._sobra))} over</span>` : Math.abs(h._sobra) < 0.5 ? `<span class="zero">–</span>` : esc(fmtN(h._sobra))}</td>
              <td class="num">${nBras ? fmtN(nBras) : `<span class="zero">–</span>`}</td>
              <td>${h._origem === "planilha" && !h.alterado_por ? "" : origemHist(h)}</td>
              ${editar ? `<td class="cert-acoes">${h._sobra >= 0.5 ? `<button type="button" class="link" data-usar="${esc(h._chave)}" title="Use bags of this leftover in an export">${icon("link")}Use</button>` : ""}</td>` : ""}</tr>
            ${aberto ? (us.length ? us.map((u) => `<tr class="cert-brc" ${u.quem ? `title="${esc(`Linked in the portal · ${u.quem}`)}"` : ""}>
                <td>${u.venda ? `${esc(u.venda)}${u.cliente ? ` <span class="muted">· ${esc(u.cliente)}</span>` : ""}${u.quem ? ` <span class="pill">Portal</span>` : ""}` : `<span class="muted">Used before the portal (no export in the spreadsheet)</span>`}</td>
                <td>${esc(h.fornecedor ?? "—")}</td><td>${esc(h.fazenda ?? "")}</td><td>${esc(u.mes ? fmtMes(u.mes + "-01") : "")}</td><td></td>${num(u.sacas)}<td></td><td></td><td></td>
                ${editar ? `<td class="cert-acoes">${u.venda ? `<button type="button" class="link" data-desvincular="${esc(JSON.stringify([u.venda, h._chave]))}" title="Remove this link: the bags go back to the leftover of the purchase">${icon("x")}Unlink</button>` : ""}</td>` : ""}</tr>`).join("")
              : `<tr class="cert-brc"><td colspan="${colunas}" class="muted">Not used in any export yet.</td></tr>`) : ""}`;
        }).join("") : `<tr><td colspan="${colunas}" class="vazio-td">No BRC purchases match these filters.</td></tr>`}</tbody>
        ${lista.length ? `<tfoot><tr><td colspan="4">Total</td>${num(lista.reduce((s, h) => s + (Number(h.sacas) || 0), 0))}${num(soma(lista, "_usado"))}${num(soma(lista, "_sobra"), true)}<td></td><td></td>${editar ? "<td></td>" : ""}</tr></tfoot>` : ""}
      </table></div>`;
  };

  // Aba By producer: as compras BRC do histórico somadas por produtor, no período de
  // vencimento escolhido (vencimento = pagamento do café); o "+" abre as compras dele,
  // com as ações (usar a sobra, editar, remover)
  const corpoProdutor = (t) => {
    const importado = historico?.find((h) => (h.origem ?? "planilha") === "planilha");
    const ferramentas = `${editar ? `<button class="btn" id="certNovaCompra">${icon("plus")}<span>Add purchase</span></button>` : ""}
      ${hist.linhas.length ? `<button class="btn" id="certExportar" title="Download the history, links, producers and monthly position">${icon("download")}<span>Export to Excel</span></button>` : ""}
      ${ctx.gerente ? `<button class="btn" id="certImportar">${icon("upload")}<span>Import spreadsheet</span></button>` : ""}`;
    if (!hist.linhas.length) return `<div class="pos-filtros">${ferramentas}</div>
      <div class="vazio">${icon("file")}<h3>No history imported</h3>
        <p>Import the Controle CAFE Pratices spreadsheet (CONTROLE sheet): each BRC purchase, the exports it went to and the leftover.</p></div>`;
    const ym = (h) => (h.vencimento ?? "").slice(0, 7);
    const mesesVenc = [...new Set(hist.linhas.map(ym).filter(Boolean))].sort();
    const noPeriodo = hist.linhas.filter((h) => (!venceDe || ym(h) >= venceDe) && (!venceAte || (ym(h) && ym(h) <= venceAte)))
      .filter((h) => !t || [h.compra, h.id_cert, h.fornecedor, h.fazenda].some((x) => String(x ?? "").toLowerCase().includes(t)));
    const grupos = new Map();
    for (const h of noPeriodo) (grupos.get(h._produtor) ?? grupos.set(h._produtor, []).get(h._produtor)).push(h);
    const p = [...grupos].map(([nome, hs]) => ({ nome, hs: hs.sort((a, b) => ym(a).localeCompare(ym(b)) || a.compra.localeCompare(b.compra, "en", { numeric: true })),
      sacas: hs.reduce((s, h) => s + (Number(h.sacas) || 0), 0), usado: soma(hs, "_usado"), sobra: soma(hs, "_sobra"), bloqueado: hs.some((h) => h._bloqueado) }))
      .sort((a, b) => b.sobra - a.sobra || a.nome.localeCompare(b.nome));
    const opcoes = (atual) => mesesVenc.map((m) => `<option value="${m}" ${m === atual ? "selected" : ""}>${esc(fmtMes(m + "-01"))}</option>`).join("");
    // com busca, as compras achadas já aparecem abertas
    const aberto = (x) => abertos.has(x.nome) || !!t;
    const todosAbertos = p.length && p.every(aberto);
    const sel = p.filter((x) => !desmarcados.has(x.nome));
    const todosMarcados = sel.length === p.length;
    const colunas = 7 + (editar ? 1 : 0);
    return `<div class="pos-filtros">
        <label class="busca sm">${icon("search")}<input type="search" id="certBusca" placeholder="Search BRC contract or producer…" value="${esc(busca)}"></label>
        <label class="cert-periodo"><span>Due from</span><select id="certVenceDe" aria-label="Due from"><option value="">First</option>${opcoes(venceDe)}</select></label>
        <label class="cert-periodo"><span>to</span><select id="certVenceAte" aria-label="Due to"><option value="">Last</option>${opcoes(venceAte)}</select></label>
        ${venceDe || venceAte ? `<button type="button" class="link" id="certLimparVence">${icon("x")}All due dates</button>` : ""}
        ${p.length ? `<button type="button" class="btn" id="certAbrirTodos" data-abrir="${todosAbertos ? "" : "1"}">${todosAbertos ? "Collapse all" : "Expand all"}</button>` : ""}
        ${ferramentas}
      </div>
      ${importado ? `<p class="muted pos-nota">${esc(["Spreadsheet imported", importado.importado_por, importado.created_at ? fmtData(importado.created_at.slice(0, 10)) : null].filter(Boolean).join(" · "))}</p>` : ""}
      <div class="pos-card">
        <div class="pos-card-h"><h2>By producer</h2><p class="muted">Due date = coffee payment date. Click a producer to see its BRC purchases; tick the ones to add up in “Selected”.</p></div>
        <div class="tabela-wrap pos-tabela"><table class="tabela tabela-num cert-produtores">
          <thead><tr><th class="cert-sel"><input type="checkbox" id="certSelTodos" aria-label="Select all" ${todosMarcados ? "checked" : ""}></th>
            <th>Producer</th><th>Due date</th><th class="num">Contracts</th><th class="num">Bags</th><th class="num">Used in exports</th><th class="num">Leftover</th>${editar ? "<th></th>" : ""}</tr></thead>
          <tbody>${p.length ? p.map((x) => {
            const marcado = !desmarcados.has(x.nome);
            return `<tr class="clicavel cert-prod ${marcado ? "" : "cert-fora"}" data-produtor="${esc(x.nome)}" aria-expanded="${aberto(x)}">
                <td class="cert-sel"><input type="checkbox" data-sel="${esc(x.nome)}" aria-label="${esc(x.nome)}" ${marcado ? "checked" : ""}></td>
                <td><span class="cert-mais">${aberto(x) ? "−" : "+"}</span>${esc(x.nome)}${x.bloqueado ? ` <span class="pill pill-critico" title="Over the volume we can use: the leftover is not counted">Over limit</span>` : ""}</td>
                <td></td><td class="num">${fmtN(x.hs.length)}</td>${num(x.sacas)}${num(x.usado)}${num(x.sobra, true)}${editar ? "<td></td>" : ""}</tr>
              ${aberto(x) ? x.hs.map((h) => `<tr class="cert-brc ${h._bloqueado ? "cert-bloqueado" : ""} ${marcado ? "" : "cert-fora"}"><td></td>
                <td>${esc(h.compra)}${h.id_cert ? ` <span class="muted">· ${esc(h.id_cert)}</span>` : ""}${h.fazenda ? ` <span class="muted">· ${esc(h.fazenda)}</span>` : ""}${h._origem === "planilha" && !h.alterado_por ? "" : ` ${origemHist(h)}`}</td>
                <td>${esc(h.vencimento ? fmtData(h.vencimento.slice(0, 10)) : "—")}</td><td></td>${num(Number(h.sacas) || 0)}${num(h._usado)}${num(h._sobra)}
                ${editar ? `<td class="cert-acoes">${h._sobra >= 0.5 ? `<button type="button" class="link" data-usar="${esc(h._chave)}" title="Use bags of this leftover in an export">${icon("link")}Use</button>` : ""}${h._origem === "digisul" ? acao(compras.find((r) => r.contrato === h.compra) ?? { contrato: h.compra })
                  : `<button type="button" class="link" data-editar-compra="${h.id}">${icon("edit")}Edit</button>${h._origem === "manual" ? `<button type="button" class="link" data-remover-compra="${h.id}">${icon("trash")}Remove</button>` : ""}`}</td>` : ""}</tr>`).join("") : ""}`;
          }).join("") : `<tr><td colspan="${colunas}" class="vazio-td">No purchases match these filters.</td></tr>`}</tbody>
          ${p.length ? `<tfoot>
            <tr class="cert-selecionados"><td></td><td>Selected <span class="muted">(${sel.length} of ${p.length})</span></td><td></td><td class="num">${fmtN(sel.reduce((s, x) => s + x.hs.length, 0))}</td>${num(soma(sel, "sacas"))}${num(soma(sel, "usado"))}${num(soma(sel, "sobra"), true)}${editar ? "<td></td>" : ""}</tr>
            ${todosMarcados ? "" : `<tr><td></td><td>Total</td><td></td><td class="num">${fmtN(noPeriodo.length)}</td>${num(soma(p, "sacas"))}${num(soma(p, "usado"))}${num(soma(p, "sobra"), true)}${editar ? "<td></td>" : ""}</tr>`}</tfoot>` : ""}
        </table></div>
      </div>`;
  };
  desenhar();
}

// `sub` é HTML (o mês fica num elemento à parte, para a tradução da tela)
// `ir` = aba (e filtro) que o clique no indicador abre embaixo
const kpi = (titulo, valor, sub, cls = "", ir = "") => `<div class="pos-kpi pos-kpi-est ${cls} ${ir ? "cert-kpi-link" : ""}" ${ir ? `data-ir="${ir}" role="button" tabindex="0"` : ""}>
  <span class="pos-kpi-t">${esc(titulo)}</span><span class="pos-kpi-v">${esc(valor)}</span><span class="pos-kpi-s">${sub}</span></div>`;
const num = (v, forte = false) => `<td class="num ${v < 0 ? "neg" : ""} ${forte ? "forte" : ""}">${Math.abs(v) < 0.5 ? `<span class="zero">–</span>` : fmtN(v)}</td>`;

// ações por contrato (só quem pode lançar ajustes)
function acao(r) {
  const b = (a, rot, ic) => `<button type="button" class="link" data-acao="${a}" data-contrato="${esc(r.contrato)}">${icon(ic)}${rot}</button>`;
  if (r._ajuste?.acao === "excluir") return b("restaurar", "Restore", "refresh");
  if (r._ajuste) return b("remover", "Remove", "trash");
  return b("excluir", "Exclude", "x");
}

async function executarAcao({ acao: a, contrato }, todas, cert, ctx) {
  const r = todas.find((x) => x.contrato === contrato);
  if (!r) return;
  try {
    if (a === "excluir") {
      // o motivo fica no ajuste (ex.: embarque rejeitado pelo cliente)
      modal({
        titulo: "Exclude contract",
        botao: "Exclude",
        corpo: `<p><strong>${esc(contrato)}</strong></p>
          <p class="muted">Remove this contract from ${esc(cert.codigo)}? Digisul still shows it; only the portal changes. Its BRC links stay until you unlink them.</p>
          <label class="campo"><span>Reason</span><input type="text" name="obs" maxlength="200" placeholder="e.g. rejected by the client"></label>`,
        async onSubmit(form) {
          await ctx.api.salvarCertAjuste({ certificado: cert.codigo, tipo: r._tipo, contrato, acao: "excluir", obs: form.obs.value.trim() || null });
          toast(`Contract excluded from ${cert.codigo}.`);
          ctx.recarregar();
        },
      });
      return;
    } else {
      const ok = await confirmar(a === "restaurar" ? "Restore contract" : "Remove manual inclusion",
        `<strong>${esc(contrato)}</strong><br>${a === "restaurar" ? `Count this contract in the ${esc(cert.codigo)} position again, as in Digisul?`
          : `Remove this contract from the ${esc(cert.codigo)} position?`}`, a === "restaurar" ? "Restore" : "Remove");
      if (!ok) return;
      await ctx.api.removerCertAjuste(r._ajuste.id);
      toast(a === "restaurar" ? "Contract restored." : `Contract removed from the ${cert.codigo} position.`);
    }
    ctx.recarregar();
  } catch (e) { toast(e.message, "erro"); }
}

function ligarSync(alvo, ctx) {
  $("#certSync", alvo)?.addEventListener("click", async (ev) => {
    const b = ev.currentTarget;
    b.disabled = true;
    b.querySelector("span").textContent = "Updating…";
    try {
      await ctx.api.sincronizarPosition();
      toast("Certificate data updated from Digisul.");
      ctx.recarregar();
    } catch (e) {
      toast(e.message, "erro");
      b.disabled = false;
      b.querySelector("span").textContent = "Update now";
    }
  });
}

// Inclusão manual: busca qualquer compra ou exportação que ainda não conta para o certificado
function abrirInclusao(compras, vendas, cert, ctx) {
  const fora = [...compras, ...vendas].filter((r) => !r._conta);
  let escolhido = null;
  const resultado = (t) => {
    const q = t.trim().toLowerCase();
    if (q.length < 2) return `<p class="muted pos-nota">Type at least 2 characters of the contract, supplier or client.</p>`;
    const achados = fora.filter((r) => [r.contrato, r.fornecedor, r.importador, r.alertas].some((x) => String(x ?? "").toLowerCase().includes(q))).slice(0, 40);
    if (!achados.length) return `<p class="muted pos-nota">No contract found outside the ${esc(cert.codigo)} position.</p>`;
    return `<div class="tabela-wrap pos-tabela cert-lista"><table class="tabela tabela-num">
      <thead><tr><th></th><th>Contract</th><th>Type</th><th>Supplier / client</th><th>Month</th><th class="num">Bags</th><th>Certificate</th></tr></thead>
      <tbody>${achados.map((r) => {
        const id = `${r._tipo}|${r.contrato}`;
        return `<tr class="clicavel" data-escolher="${esc(id)}"><td><input type="radio" name="contrato" value="${esc(id)}" ${escolhido === id ? "checked" : ""} aria-label="${esc(r.contrato)}"></td>
          <td>${esc(r.contrato)}</td><td>${r._tipo === "compra" ? "Purchase" : "Export sale"}</td>
          <td>${esc(r._tipo === "compra" ? r.fornecedor ?? "—" : r._cliente ?? "—")}</td><td>${esc(r._mes ? fmtMes(r._mes + "-01") : "—")}</td>
          <td class="num">${fmtN(r.sacas)}</td><td>${esc(r.certificado ?? "—")}${r._ajuste?.acao === "excluir" ? " · <span class=\"pill pill-critico\">Excluded</span>" : ""}${r._bloqueado ? " · <span class=\"pill pill-critico\">Over limit</span>" : ""}</td></tr>`;
      }).join("")}</tbody></table></div>`;
  };
  modal({
    titulo: `Include contract in ${cert.codigo}`,
    botao: "Include",
    largura: "modal-lg",
    corpo: `<p class="muted">For contracts that received the ${esc(cert.nome)} certificate after they were closed, when Digisul no longer allows the change.
      Only the portal changes; the inclusion is recorded with your name.</p>
      <label class="busca">${icon("search")}<input type="search" id="incBusca" placeholder="Search contract, supplier, client…" autocomplete="off"></label>
      <div id="incResultado">${resultado("")}</div>
      <div class="cert-inc-campos">
        <label class="campo"><span>Bags (optional)</span><input type="number" name="sacas" min="0" step="0.01" placeholder="Whole contract"></label>
        <label class="campo"><span>Note</span><input type="text" name="obs" maxlength="200" placeholder="e.g. certificate issued after delivery"></label>
      </div>`,
    onOpen(form) {
      const box = $("#incResultado", form);
      const marcar = () => $$("[data-escolher]", box).forEach((tr) => tr.addEventListener("click", () => {
        escolhido = tr.dataset.escolher;
        $$("input[name=contrato]", box).forEach((i) => { i.checked = i.value === escolhido; });
      }));
      $("#incBusca", form).addEventListener("input", (e) => { box.innerHTML = resultado(e.target.value); marcar(); });
    },
    async onSubmit(form) {
      if (!escolhido) throw new Error("Choose a contract from the list.");
      const [tipo, contrato] = [escolhido.slice(0, escolhido.indexOf("|")), escolhido.slice(escolhido.indexOf("|") + 1)];
      const sacas = form.sacas.value === "" ? null : Number(form.sacas.value);
      if (sacas != null && !(sacas > 0)) throw new Error("Bags must be greater than zero, or leave it empty for the whole contract.");
      await ctx.api.salvarCertAjuste({ certificado: cert.codigo, tipo, contrato, acao: "incluir", sacas, obs: form.obs.value.trim() || null });
      toast(`Contract included in the ${cert.codigo} position.`);
      ctx.recarregar();
    },
  });
}

// Lê a aba CONTROLE da planilha "Controle CAFE Pratices": uma linha por compra BRC
// (contrato, ID do certificado, fornecedor, fazenda, sacas, vencimento, usado) e,
// nas colunas BRAS-…, as sacas que saíram em cada exportação.
export async function lerHistoricoCert(file) {
  const XLSX = await carregarXlsx();
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array", sheets: ["CONTROLE"], cellFormula: false, cellHTML: false, cellText: false, cellStyles: false });
  const ws = wb.Sheets.CONTROLE;
  if (!ws) throw new Error("Sheet CONTROLE not found. Is this the C.A.F.E. Practices control spreadsheet?");
  const g = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
  const iCab = g.findIndex((l) => l.some((c) => /^contrato$/i.test(String(c ?? "").trim())));
  if (iCab < 0) throw new Error("Header with the “Contrato” column not found in the CONTROLE sheet.");
  const cab = g[iCab].map((c) => String(c ?? "").trim());
  const col = (re) => cab.findIndex((c) => re.test(c));
  const c = { compra: col(/^contrato$/i), id: col(/^id\b/i), forn: col(/^fornecedor/i), sacas: col(/^sacas/i), usado: col(/^usado/i), venc: col(/^vencimento/i) };
  if (c.forn < 0 || c.sacas < 0) throw new Error("Columns “Fornecedor” and “Sacas contrato” not found in the CONTROLE sheet.");
  // exportação rejeitada pelo cliente vem marcada no cabeçalho ("BRAS-0251/26 REJEITADO"):
  // não conta como vínculo e sai do certificado na importação
  const colunasBras = cab.map((t, i) => (/^BRAS-?\s*\d/i.test(t)
    ? { i, venda: contratoBras(t.replace(/[\s-]*REJEIT\w*/i, "")), rejeitada: /REJEIT/i.test(t) } : null)).filter(Boolean);
  const vendas = colunasBras.filter((v) => !v.rejeitada);
  const n = (v) => (typeof v === "number" ? v : Number(String(v ?? "").replace(",", ".")) || 0);
  const iso = (v) => (typeof v === "number" ? new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10) : null);
  const linhas = [];
  for (let r = iCab + 1; r < g.length; r++) {
    const l = g[r], compra = String(l[c.compra] ?? "").trim();
    if (!/^BRC/i.test(compra)) continue;
    const vinculos = vendas.map(({ i, venda }) => ({ venda, sacas: n(l[i]) })).filter((v) => Math.abs(v.sacas) >= 0.5);
    const usado = c.usado >= 0 && l[c.usado] != null ? n(l[c.usado]) : vinculos.reduce((s, v) => s + v.sacas, 0);
    linhas.push({
      ordem: r + 1, compra, id_cert: String(l[c.id] ?? "").trim() || null,
      fornecedor: String(l[c.forn] ?? "").trim() || null, fazenda: String(l[c.forn + 1] ?? "").trim() || null,
      sacas: n(l[c.sacas]), usado, vencimento: c.venc >= 0 ? iso(l[c.venc]) : null, vinculos,
    });
  }
  if (!linhas.length) throw new Error("No BRC purchase contract found in the CONTROLE sheet.");
  linhas.rejeitadas = colunasBras.filter((v) => v.rejeitada).map((v) => v.venda);
  return linhas;
}
// "BRAS-191/26-2" → "BRAS-0191/26-2", como no Digisul
const contratoBras = (s) => s.toUpperCase().replace(/\s+/g, "").replace(/^BRAS-?(\d+)/, (_, d) => `BRAS-${d.padStart(4, "0")}`);

function abrirImportacao(cert, ctx, atuais, nVinculos = 0) {
  modal({
    titulo: `Import ${cert.codigo} history`,
    botao: "Read and import",
    corpo: `<p class="muted">Choose the Controle CAFE Pratices spreadsheet (.xlsx). The CONTROLE sheet is read in your browser:
      each BRC purchase, the exports it went to and the leftover.</p>
      ${atuais ? `<p class="muted">It replaces the ${fmtN(atuais)} contracts imported before. Purchases added on the portal stay.</p>` : ""}
      ${nVinculos ? `<div class="aviso-inline alerta">${icon("alert")}<span>Shipment links made on the portal to spreadsheet contracts are removed with them. You only need to import once: after that, edit the history here.</span></div>` : ""}
      <label class="campo"><span>Spreadsheet *</span><input type="file" name="arquivo" accept=".xlsx,.xlsm" required></label>`,
    async onSubmit(f) {
      const file = f.arquivo.files[0];
      if (!file) throw new Error("Please choose the spreadsheet.");
      const linhas = await lerHistoricoCert(file);
      await ctx.api.importarCertHistorico(cert.codigo, linhas);
      if (linhas.rejeitadas.length) {
        await ctx.api.salvarCertAjuste(linhas.rejeitadas.map((contrato) =>
          ({ certificado: cert.codigo, tipo: "venda", contrato, acao: "excluir", obs: "Rejected (spreadsheet)" })));
      }
      toast(`History imported: ${fmtN(linhas.length)} purchase contracts${linhas.rejeitadas.length ? `; ${linhas.rejeitadas.join(", ")} excluded as rejected` : ""}.`);
      ctx.recarregar();
    },
  });
}

// Inclui ou edita uma compra do histórico (contrato BRC que não veio da planilha, ou correção)
function abrirCompra(h, historico, cert, ctx) {
  const v = (k) => esc(h?.[k] ?? "");
  modal({
    titulo: h ? "Edit purchase" : "Add purchase",
    botao: "Save",
    corpo: `<p class="muted">${h ? "Changes are recorded with your name." : `A BRC purchase with the ${esc(cert.nome)} certificate that is not in the history. Purchases due from the start of the control already come from Digisul.`}</p>
      <div class="cert-form">
        <label class="campo"><span>BRC contract *</span><input type="text" name="compra" required maxlength="40" value="${v("compra")}" placeholder="BRC-0000/26"></label>
        <label class="campo"><span>CP ID</span><input type="text" name="id_cert" maxlength="40" value="${v("id_cert")}"></label>
        <label class="campo"><span>Producer *</span><input type="text" name="fornecedor" required maxlength="120" value="${v("fornecedor")}"></label>
        <label class="campo"><span>Farm</span><input type="text" name="fazenda" maxlength="120" value="${v("fazenda")}"></label>
        <label class="campo"><span>Bags *</span><input type="number" name="sacas" min="0" step="0.01" required value="${v("sacas")}"></label>
        <label class="campo"><span>Used before the portal</span><input type="number" name="usado" min="0" step="0.01" value="${h ? v("usado") : "0"}"></label>
        <label class="campo"><span>Due date *</span><input type="date" name="vencimento" required value="${v("vencimento")}"></label>
        <label class="campo"><span>Note</span><input type="text" name="obs" maxlength="200" value="${v("obs")}"></label>
      </div>`,
    async onSubmit(f) {
      const compra = f.compra.value.trim().toUpperCase(), fornecedor = f.fornecedor.value.trim();
      const sacas = Number(f.sacas.value), usado = f.usado.value === "" ? 0 : Number(f.usado.value);
      if (!compra || !fornecedor || !f.vencimento.value) throw new Error("Fill in the contract, producer and due date.");
      if (!(sacas > 0)) throw new Error("Bags must be greater than zero.");
      if (usado < 0 || usado > sacas) throw new Error("Used must be between zero and the contract bags.");
      const ordem = h?.ordem ?? Math.max(0, ...(historico ?? []).map((x) => x.ordem ?? 0)) + 1;
      await ctx.api.salvarCertCompra({ id: h?.id, certificado: cert.codigo, ordem, compra, id_cert: f.id_cert.value.trim() || null, fornecedor,
        fazenda: f.fazenda.value.trim() || null, sacas, usado, vencimento: f.vencimento.value, obs: f.obs.value.trim() || null });
      toast(h ? "Purchase updated." : "Purchase added to the history.");
      ctx.recarregar();
    },
  });
}

async function removerCompra(h, cert, ctx) {
  if (!h) return;
  const ok = await confirmar("Remove purchase", `<strong>${esc(h.compra)}</strong><br>Remove this purchase from the ${esc(cert.codigo)} history?${h._novos.length ? " Its shipment links are removed too." : ""}`, "Remove");
  if (!ok) return;
  try {
    await ctx.api.removerCertCompra(h.id);
    toast("Purchase removed from the history.");
    ctx.recarregar();
  } catch (e) { toast(e.message, "erro"); }
}

// Desfaz o vínculo de uma exportação com uma compra BRC: as sacas voltam para a sobra.
// O vínculo da planilha sai da linha do histórico (e do "usado"); o feito pela tela,
// de bi_cert_vinculos (os outros vínculos do embarque continuam)
async function desvincular(venda, h, historico, hist, cert, ctx) {
  if (!h) return;
  const daPlanilha = h.vinculos.filter((v) => v.venda === venda);
  const daTela = h._novos.filter((v) => v.venda === venda);
  const tirar = daPlanilha.reduce((s, v) => s + (Number(v.sacas) || 0), 0);
  const sacas = tirar + soma(daTela, "sacas");
  const ok = await confirmar("Unlink export", `<strong>${esc(venda)}</strong> · <strong>${esc(h.compra)}</strong> · ${esc(fmtN(sacas))} bags<br>
    Remove this link? The bags go back to the leftover of the purchase.`, "Unlink");
  if (!ok) return;
  const chave = (v) => (v.historico_id != null ? `h:${v.historico_id}` : `d:${v.compra}`);
  try {
    if (daTela.length) {
      await ctx.api.salvarCertVinculos(cert.codigo, venda, hist.novos.filter((v) => v.venda === venda && chave(v) !== h._chave)
        .map((v) => ({ historico_id: v.historico_id, compra: v.compra, sacas: v.sacas })));
    }
    if (daPlanilha.length) {
      const linha = historico.find((x) => x.id === h.id);
      await ctx.api.desvincularCertHistorico(h.id, {
        vinculos: (linha.vinculos ?? []).filter((v) => v.venda !== venda),
        usado: Math.max(0, (Number(linha.usado) || 0) - tirar),
        obs: [linha.obs, `unlinked ${venda} (${tirar})`].filter(Boolean).join(" · "),
      });
    }
    // confere no banco: quando o RLS barra a alteração, o Supabase não dá erro, só não grava
    const [hs, vs] = await Promise.all([ctx.api.certHistorico(cert.codigo), ctx.api.certVinculos(cert.codigo)]);
    const ficouPlanilha = daPlanilha.length && (hs ?? []).find((x) => x.id === h.id)?.vinculos?.some((v) => v.venda === venda);
    const ficouTela = daTela.length && (vs ?? []).some((v) => v.venda === venda && chave(v) === h._chave);
    if (ficouPlanilha || ficouTela) throw new Error("The link was not removed in the database: your user may not have permission to edit the history. The bags did not go back.");
    toast("Link removed: the bags are back in the leftover.");
    ctx.recarregar();
  } catch (e) { toast(e.message, "erro"); }
}

// Vincula uma exportação às compras BRC de onde saem as sacas (troca os vínculos dela)
function abrirVinculo(r, hist, cert, ctx) {
  if (!r) return;
  const meus = new Map(hist.novos.filter((v) => v.venda === r.contrato).map((v) => [v.historico_id != null ? `h:${v.historico_id}` : `d:${v.compra}`, v.sacas]));
  const daPlanilha = hist.linhas.flatMap((h) => h.vinculos.filter((v) => v.venda === r.contrato).map((v) => ({ compra: h.compra, sacas: Number(v.sacas) || 0 })));
  // origens: compras com sobra (ou já vinculadas a este embarque); bloqueadas no fim
  const fontes = hist.linhas.map((h) => ({ ...h, _disp: h._sobra + (meus.get(h._chave) ?? 0) }))
    .filter((h) => h._disp > 0.5 || meus.has(h._chave))
    .sort((a, b) => a._bloqueado - b._bloqueado || b._vencida - a._vencida || String(a.vencimento ?? "").localeCompare(String(b.vencimento ?? "")));
  const alvoSacas = r._sacas ?? 0;
  const totalPlanilha = soma(daPlanilha, "sacas");
  modal({
    titulo: "Link shipment to BRC purchases",
    botao: "Save links",
    largura: "modal-lg cert-modal-largo",
    corpo: `<p><strong>${esc(r.contrato)}</strong> <span class="muted">${esc(["", r._cliente, r.embarque ? mesExtenso(r.embarque) : null, `${fmtN(alvoSacas)} bags`].filter((x) => x != null).join(" · "))}</span></p>
      <p class="muted">Type how many bags of this export come from each BRC purchase. The leftover of each purchase updates when you save.</p>
      ${daPlanilha.length ? `<p class="muted pos-nota">${esc(["Already in the spreadsheet", ...daPlanilha.map((v) => `${v.compra} ${fmtN(v.sacas)}`)].join(" · "))}</p>` : ""}
      <label class="busca">${icon("search")}<input type="search" id="vinBusca" placeholder="Search contract or producer…" autocomplete="off"></label>
      <div class="tabela-wrap pos-tabela cert-lista cert-lista-alta"><table class="tabela tabela-num">
        <thead><tr><th>BRC contract</th><th>Producer</th><th>Due date</th><th class="num">Available</th><th class="num">Bags from it</th></tr></thead>
        <tbody>${fontes.length ? fontes.map((h) => `<tr data-fonte="${esc(`${h.compra} ${h.fornecedor ?? ""}`.toLowerCase())}" class="${h._bloqueado ? "cert-bloqueado" : ""}">
          <td>${esc(h.compra)}${h._origem === "digisul" ? ` <span class="pill">Digisul</span>` : ""}</td>
          <td>${esc(h.fornecedor ?? "—")}${h._bloqueado ? ` <span class="pill pill-critico">Over limit</span>` : ""}</td>
          <td>${esc(fmtData(h.vencimento))}</td><td class="num">${fmtN(h._disp)}</td>
          <td class="num"><input type="number" class="cert-qtd" min="0" step="0.01" data-chave="${esc(h._chave)}" value="${meus.has(h._chave) ? meus.get(h._chave) : ""}" aria-label="${esc(h.compra)}"></td></tr>`).join("")
          : `<tr><td colspan="5" class="vazio-td">No purchase with leftover in the history.</td></tr>`}</tbody>
      </table></div>
      <p class="pos-nota" id="vinTotal"></p>`,
    onOpen(form) {
      const total = () => {
        const t = $$(".cert-qtd", form).reduce((s, i) => s + (Number(i.value) || 0), 0) + totalPlanilha;
        const falta = alvoSacas - t;
        $("#vinTotal", form).innerHTML = `<span>Linked</span> <strong>${esc(fmtN(t))}</strong> <span>of</span> <strong>${esc(fmtN(alvoSacas))}</strong> <span>bags</span>`
          + (falta >= 0.5 ? ` · <span>Missing</span> <strong class="cert-falta">${esc(fmtN(falta))}</strong>` : falta > -0.5 ? ` · <span class="pill pill-ok">Complete</span>` : ` <span class="pill pill-critico">More than the export</span>`);
      };
      $$(".cert-qtd", form).forEach((i) => i.addEventListener("input", total));
      $("#vinBusca", form).addEventListener("input", (e) => {
        const q = e.target.value.trim().toLowerCase();
        $$("[data-fonte]", form).forEach((tr) => { tr.hidden = !!q && !tr.dataset.fonte.includes(q); });
      });
      total();
    },
    async onSubmit(form) {
      const linhas = [];
      for (const i of $$(".cert-qtd", form)) {
        const sacas = Number(i.value) || 0;
        if (sacas < 0) throw new Error("Bags cannot be negative.");
        if (!sacas) continue;
        const h = fontes.find((x) => x._chave === i.dataset.chave);
        if (sacas > h._disp + 0.5) throw new Error(`${h.compra} has only ${fmtN(h._disp)} bags available.`);
        linhas.push({ historico_id: h._origem === "digisul" ? null : h.id, compra: h.compra, sacas });
      }
      if (soma(linhas, "sacas") + totalPlanilha > alvoSacas + 0.5) throw new Error(`The links add up to more than the ${fmtN(alvoSacas)} bags of the export.`);
      await ctx.api.salvarCertVinculos(cert.codigo, r.contrato, linhas);
      toast(linhas.length ? "Shipment links saved." : "Shipment links removed.");
      ctx.recarregar();
    },
  });
}

// Usa sacas da sobra de uma compra numa exportação (o mesmo vínculo do "Link", visto
// pelo lado da compra). Exportação que ainda não conta para o certificado passa a
// contar com as sacas vinculadas (inclusão manual).
function abrirUso(h, vendas, hist, cert, ctx) {
  if (!h) return;
  // incluída à mão com parte das sacas: o teto é o contrato inteiro (a inclusão acompanha os vínculos)
  const parcial = (r) => r._ajuste?.acao === "incluir" && r._ajuste.sacas != null;
  const teto = (r) => (r._conta && !parcial(r) ? r._sacas ?? 0 : Number(r.sacas) || 0);
  const faltam = (r) => teto(r) - (r._vinculado ?? 0);
  const desta = (r) => hist.novos.find((v) => v.venda === r.contrato && (v.historico_id != null ? `h:${v.historico_id}` : `d:${v.compra}`) === h._chave)?.sacas ?? 0;
  const opcoes = vendas.filter((r) => faltam(r) >= 0.5 || desta(r) > 0)
    .sort((a, b) => b._conta - a._conta || String(a._mes ?? "").localeCompare(String(b._mes ?? "")) || a.contrato.localeCompare(b.contrato, "en", { numeric: true }));
  let escolhida = null;
  const lista = (q) => {
    const achadas = opcoes.filter((r) => !q || [r.contrato, r._cliente, r.importador, r.alertas].some((x) => String(x ?? "").toLowerCase().includes(q))).slice(0, 60);
    if (!achadas.length) return `<p class="muted pos-nota">No export with bags still without a BRC purchase.</p>`;
    return `<div class="tabela-wrap pos-tabela cert-lista"><table class="tabela tabela-num">
      <thead><tr><th></th><th>Contract</th><th>Client (alert)</th><th>Shipment</th><th class="num">Bags</th><th class="num">Without BRC</th><th></th></tr></thead>
      <tbody>${achadas.map((r) => `<tr class="clicavel" data-escolher="${esc(r.contrato)}">
        <td><input type="radio" name="venda" value="${esc(r.contrato)}" ${escolhida === r.contrato ? "checked" : ""} aria-label="${esc(r.contrato)}"></td>
        <td>${esc(r.contrato)}</td><td>${esc(r._cliente ?? "—")}</td><td>${esc(r._mes ? mesExtenso(r._mes + "-01") : "—")}</td>
        <td class="num">${fmtN(teto(r))}</td><td class="num">${fmtN(faltam(r) + desta(r))}</td>
        <td>${r._anterior ? `<span class="pill" title="Shipped before the control started: the bags come out of the opening stock">Before the control</span>` : r._conta ? "" : `<span class="pill pill-alerta" title="Not in the position yet: it is included with the bags you link">Not in ${esc(cert.codigo)}</span>`}</td></tr>`).join("")}</tbody></table></div>`;
  };
  modal({
    titulo: "Use leftover in an export",
    botao: "Link",
    largura: "modal-lg",
    corpo: `<p><strong>${esc(h.compra)}</strong> <span class="muted">${esc(["", h.fornecedor, `${fmtN(h._sobra)} bags left`].filter((x) => x != null).join(" · "))}</span></p>
      <p class="muted">Choose the export these bags go to. An export that is not in the ${esc(cert.codigo)} position yet is included with the bags you link.</p>
      <label class="busca">${icon("search")}<input type="search" id="usoBusca" placeholder="Search contract, supplier, client…" autocomplete="off"></label>
      <div id="usoLista">${lista("")}</div>
      <div class="cert-inc-campos">
        <label class="campo"><span>Bags *</span><input type="number" name="sacas" min="0" step="0.01" required></label>
      </div>`,
    onOpen(form) {
      const box = $("#usoLista", form);
      const ligar = () => $$("[data-escolher]", box).forEach((tr) => tr.addEventListener("click", () => {
        escolhida = tr.dataset.escolher;
        $$("input[name=venda]", box).forEach((i) => { i.checked = i.value === escolhida; });
        const r = opcoes.find((x) => x.contrato === escolhida);
        form.sacas.value = Math.round(Math.min(h._sobra + desta(r), faltam(r) + desta(r)) * 100) / 100;
      }));
      $("#usoBusca", form).addEventListener("input", (e) => { box.innerHTML = lista(e.target.value.trim().toLowerCase()); ligar(); });
      ligar();
    },
    async onSubmit(form) {
      const r = opcoes.find((x) => x.contrato === escolhida);
      if (!r) throw new Error("Choose an export from the list.");
      const sacas = Number(form.sacas.value) || 0;
      if (!(sacas > 0)) throw new Error("Bags must be greater than zero.");
      if (sacas > h._sobra + desta(r) + 0.5) throw new Error(`Only ${fmtN(h._sobra + desta(r))} bags left in this purchase.`);
      if (sacas > faltam(r) + desta(r) + 0.5) throw new Error(`This export has only ${fmtN(faltam(r) + desta(r))} bags without a BRC purchase.`);
      // os outros vínculos do embarque continuam; o desta compra passa a ser `sacas`
      const linhas = hist.novos.filter((v) => v.venda === r.contrato && (v.historico_id != null ? `h:${v.historico_id}` : `d:${v.compra}`) !== h._chave)
        .map((v) => ({ historico_id: v.historico_id, compra: v.compra, sacas: v.sacas }))
        .concat({ historico_id: h._origem === "digisul" ? null : h.id, compra: h.compra, sacas });
      await ctx.api.salvarCertVinculos(cert.codigo, r.contrato, linhas);
      if (!r._anterior && (!r._conta || parcial(r))) {
        await ctx.api.salvarCertAjuste({ certificado: cert.codigo, tipo: "venda", contrato: r.contrato, acao: "incluir",
          sacas: soma(linhas, "sacas") + (hist.porVenda.get(r.contrato) ?? 0) - soma(hist.novos.filter((v) => v.venda === r.contrato), "sacas"),
          obs: `${cert.codigo} bags from ${linhas.map((l) => l.compra).join(", ")}` });
      }
      toast(r._conta ? "Shipment links saved." : `Shipment links saved and export included in ${cert.codigo}.`);
      ctx.recarregar();
    },
  });
}

// Baixa o histórico em Excel (cópia de segurança e para quem não usa o portal):
// compras com a sobra, um vínculo por linha, resumo por produtor e a posição por mês
async function exportarExcel(botao, { cert, hist, meses, inicial, fimHistorico, vendaPorContrato }) {
  botao.disabled = true;
  try {
    const XLSX = await carregarXlsx();
    const T = (s) => traduzir(s);
    const data = (iso) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`) : null);
    const n = (v) => Math.round((Number(v) || 0) * 100) / 100;
    const origem = (h) => T(h._origem === "digisul" ? "Digisul" : h._origem === "manual" ? "Manual" : "Spreadsheet");
    const aba = (cab, linhas, larguras) => {
      const ws = XLSX.utils.aoa_to_sheet([cab.map(T), ...linhas], { cellDates: true, dateNF: "dd/mm/yyyy" });
      ws["!cols"] = larguras.map((wch) => ({ wch }));
      ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: linhas.length, c: cab.length - 1 } }) };
      return ws;
    };
    const linhas = [...hist.linhas].sort((a, b) => (a.ordem ?? 1e9) - (b.ordem ?? 1e9) || String(a.vencimento ?? "").localeCompare(String(b.vencimento ?? "")));

    const compras = aba(["BRC contract", "CP ID", "Producer", "Farm", "Due date", "Bags", "Used", "Leftover", "Status", "Over limit", "Source", "Note", "Exports"],
      linhas.map((h) => [h.compra, h.id_cert ?? "", h.fornecedor ?? "", h.fazenda ?? "", data(h.vencimento), n(h.sacas), n(h._usado), n(h._sobra),
        T(h._vencida ? "Due" : "Not due yet"), h._bloqueado ? T("Yes") : "", origem(h), h.obs ?? "",
        [...h.vinculos, ...h._novos].map((v) => `${v.venda} (${fmtN(v.sacas)})`).join(", ")]),
      [18, 12, 34, 18, 12, 10, 10, 10, 12, 10, 12, 24, 60]);

    const vinculos = aba(["BRC contract", "Producer", "Export", "Client (alert)", "Shipment", "Bags", "Source", "Linked by", "Date"],
      linhas.flatMap((h) => [
        ...h.vinculos.map((v) => ({ v, quem: null })),
        ...h._novos.map((v) => ({ v, quem: v })),
      ].map(({ v, quem }) => {
        const d = vendaPorContrato.get(v.venda);
        return [h.compra, h.fornecedor ?? "", v.venda, d?.cliente ?? "", d?.mes ? data(`${d.mes}-01`) : null, n(v.sacas),
          T(quem ? "Portal" : "Spreadsheet"), quem?.autor ?? "", quem?.created_at ? data(quem.created_at) : null];
      })),
      [18, 34, 18, 30, 12, 10, 12, 22, 12]);
    // embarque é mês: mostra "nov/2026"
    for (const [ref, c] of Object.entries(vinculos)) if (/^E\d+$/.test(ref) && ref !== "E1" && c.v != null) c.z = "mmm/yyyy";

    const p = hist.produtores;
    const produtores = aba(["Producer", "Contracts", "Bags", "Used", "Leftover due", "Not due yet", "Opening stock", "Over limit"],
      [...p.map((x) => [x.nome, x.n, n(x.sacas), n(x.usado), n(x.estoque), n(x.futuro), n(x.inicial), x.bloqueado ? T("Yes") : ""]),
        [T("Total"), p.reduce((s, x) => s + x.n, 0), n(soma(p, "sacas")), n(soma(p, "usado")), n(soma(p, "estoque")), n(soma(p, "futuro")), n(inicial), ""]],
      [40, 10, 12, 12, 14, 12, 14, 10]);

    const posicao = aba(["Month", "Start of month", "Purchases", "Sales", "End of month", "To buy in the month"],
      meses.map((l) => [fmtMes(`${l.ym}-01`), n(l.abertura), n(l.compras), n(-l.vendas), n(l.acumulado), l.comprar >= 0.5 ? n(l.comprar) : null]),
      [24, 14, 12, 12, 14, 18]);
    for (const ws of [compras, vinculos, produtores, posicao]) {
      for (const [ref, c] of Object.entries(ws)) if (ref[0] !== "!" && c.t === "n" && !/^[A-Z]+1$/.test(ref)) c.z ??= "#,##0;(#,##0)";
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, compras, T("History").slice(0, 31));
    XLSX.utils.book_append_sheet(wb, vinculos, T("Links").slice(0, 31));
    XLSX.utils.book_append_sheet(wb, produtores, T("By producer").slice(0, 31));
    XLSX.utils.book_append_sheet(wb, posicao, T("Position").slice(0, 31));
    XLSX.writeFile(wb, `${cert.codigo} ${T("History")} ${hojeIso()}.xlsx`);
  } catch (e) {
    toast(e.message, "erro");
  } finally {
    botao.disabled = false;
  }
}

// Vínculos feitos pelo portal numa data (a do dia, no fuso do navegador), no formato da
// planilha de controle para responder o e-mail: uma linha por compra BRC (contrato, ID do
// certificado, fornecedor, fazenda) e uma coluna por exportação, com as sacas no cruzamento.
// O "Link" de uma exportação regrava todos os vínculos dela, que passam a ter a data do dia.
const diaLocal = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
function abrirVinculosDoDia(cert, hist) {
  const porDia = new Map();
  for (const h of hist.linhas) for (const v of h._novos) {
    if (!v.created_at) continue;
    const dia = diaLocal(v.created_at);
    const x = porDia.get(dia) ?? porDia.set(dia, { n: 0, vendas: new Set(), sacas: 0 }).get(dia);
    x.n++; x.vendas.add(v.venda); x.sacas += v.sacas;
  }
  const dias = [...porDia.keys()].sort().reverse();
  const hoje = diaLocal(new Date().toISOString());
  modal({
    titulo: "Links by date",
    botao: "Download Excel",
    corpo: `<p class="muted">Links made in the portal on the date, in the control spreadsheet layout: one row per BRC purchase, one column per export, bags where they meet.</p>
      <label class="campo"><span>Date</span><input type="date" name="dia" value="${esc(porDia.has(hoje) || !dias.length ? hoje : dias[0])}" required></label>
      ${dias.length ? `<p class="muted pos-nota">Recent dates with links (click to choose)</p>
        <div class="tabela-wrap pos-tabela cert-lista"><table class="tabela tabela-num">
          <thead><tr><th>Date</th><th class="num">Exports</th><th class="num">Links</th><th class="num">Bags</th></tr></thead>
          <tbody>${dias.slice(0, 10).map((d) => `<tr class="clicavel" data-dia="${d}"><td>${esc(fmtData(d))}</td><td class="num">${fmtN(porDia.get(d).vendas.size)}</td>
            <td class="num">${fmtN(porDia.get(d).n)}</td><td class="num">${fmtN(porDia.get(d).sacas)}</td></tr>`).join("")}</tbody></table></div>`
        : `<p class="muted pos-nota">No links made in the portal yet.</p>`}`,
    onOpen(form) {
      $$("[data-dia]", form).forEach((tr) => tr.addEventListener("click", () => { form.dia.value = tr.dataset.dia; }));
    },
    async onSubmit(form) {
      if (!form.dia.value) throw new Error("Choose a date.");
      await exportarVinculosDoDia(cert, hist, form.dia.value);
    },
  });
}
async function exportarVinculosDoDia(cert, hist, dia) {
  const linhas = hist.linhas.map((h) => ({ h, vs: h._novos.filter((v) => v.created_at && diaLocal(v.created_at) === dia) }))
    .filter((x) => x.vs.length)
    .sort((a, b) => a.h.compra.localeCompare(b.h.compra, "en", { numeric: true }));
  if (!linhas.length) throw new Error(`No links made in the portal on ${fmtData(dia)}.`);
  const vendas = [...new Set(linhas.flatMap((x) => x.vs.map((v) => v.venda)))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const XLSX = await carregarXlsx();
  const n = (v) => Math.round((Number(v) || 0) * 100) / 100;
  const cab = ["CONTRATO", `ID ${cert.nome}`, "FORNECEDOR", "Fazenda", ...vendas];
  const corpo = linhas.map(({ h, vs }) => [h.compra, h.id_cert ?? "", h.fornecedor ?? "", h.fazenda ?? "",
    ...vendas.map((venda) => { const s = vs.filter((v) => v.venda === venda).reduce((t, v) => t + v.sacas, 0); return s ? n(s) : null; })]);
  const ws = XLSX.utils.aoa_to_sheet([cab, ...corpo]);
  ws["!cols"] = [{ wch: 18 }, { wch: 22 }, { wch: 36 }, { wch: 20 }, ...vendas.map(() => ({ wch: 16 }))];
  for (const [ref, c] of Object.entries(ws)) if (ref[0] !== "!" && c.t === "n") c.z = "#,##0";
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, dia.split("-").reverse().join("-"));
  XLSX.writeFile(wb, `${cert.codigo} links ${dia.split("-").reverse().join("-")}.xlsx`);
}

// Excel da aba By BRC purchase (com a busca e o filtro da tela): uma linha por compra
// BRC e uma por exportação para onde as sacas foram
async function exportarUsoBrc(botao, cert, lista, usosDaCompra) {
  botao.disabled = true;
  try {
    const XLSX = await carregarXlsx();
    const T = (s) => traduzir(s);
    const data = (iso) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`) : null);
    const n = (v) => Math.round((Number(v) || 0) * 100) / 100;
    const aba = (cab, linhas, larguras) => {
      const ws = XLSX.utils.aoa_to_sheet([cab.map(T), ...linhas], { cellDates: true, dateNF: "dd/mm/yyyy" });
      ws["!cols"] = larguras.map((wch) => ({ wch }));
      ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: linhas.length, c: cab.length - 1 } }) };
      for (const [ref, c] of Object.entries(ws)) if (ref[0] !== "!" && c.t === "n" && !/^[A-Z]+1$/.test(ref)) c.z ??= "#,##0;(#,##0)";
      return ws;
    };
    const usos = new Map(lista.map((h) => [h, usosDaCompra(h)]));
    const compras = aba(["BRC contract", "CP ID", "Producer", "Farm", "Due date", "Bags", "Used", "Leftover", "Exports", "Over limit"],
      [...lista.map((h) => [h.compra, h.id_cert ?? "", h.fornecedor ?? "", h.fazenda ?? "", data(h.vencimento), n(h.sacas), n(h._usado), n(h._sobra),
        new Set(usos.get(h).filter((u) => u.venda).map((u) => u.venda)).size, h._bloqueado ? T("Yes") : ""]),
        [T("Total"), "", "", "", null, n(lista.reduce((s, h) => s + (Number(h.sacas) || 0), 0)), n(soma(lista, "_usado")), n(soma(lista, "_sobra")), null, ""]],
      [18, 12, 34, 18, 12, 10, 10, 10, 9, 10]);
    const porExportacao = aba(["BRC contract", "Producer", "Farm", "BRC bags", "Export", "Client (alert)", "Shipment", "Bags used", "Source", "Linked by", "Date"],
      lista.flatMap((h) => usos.get(h).map((u) => [h.compra, h.fornecedor ?? "", h.fazenda ?? "", n(h.sacas),
        u.venda ?? T("Used before the portal (no export in the spreadsheet)"), u.cliente ?? "", u.mes ? data(`${u.mes}-01`) : null, n(u.sacas),
        T(u.portal ? "Portal" : "Spreadsheet"), u.autor ?? "", u.data ? data(u.data) : null])),
      [18, 34, 18, 10, 20, 30, 12, 10, 12, 22, 12]);
    // embarque é mês: mostra "nov/2026"
    for (const [ref, c] of Object.entries(porExportacao)) if (/^G\d+$/.test(ref) && ref !== "G1" && c.v != null) c.z = "mmm/yyyy";

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, compras, T("By BRC purchase").slice(0, 31));
    XLSX.utils.book_append_sheet(wb, porExportacao, T("Used in exports").slice(0, 31));
    XLSX.writeFile(wb, `${cert.codigo} ${T("By BRC purchase")} ${hojeIso()}.xlsx`);
  } catch (e) {
    toast(e.message, "erro");
  } finally {
    botao.disabled = false;
  }
}

// Imagem para mandar a posição (como no informativo diário): indicadores e a tabela
// long / short completa, sempre em inglês e no tema claro, qualquer que seja a tela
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

const MES_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const mesEn = (ym) => `${MES_EN[Number(ym.slice(5, 7)) - 1]}-${ym.slice(2, 4)}`;
const COR_IMG = { texto: "#1b2e22", texto2: "#5a7a69", texto3: "#8aab97", borda: "#dde8e2", brand: "#2d4a3e", claro: "#e8f0ec", neg: "#c4291c", alerta: "#a35a00" };
const quandoEn = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const dataEn = (ymd) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`; // dd/mm/yyyy, como o en-GB das outras datas

// Caixa fora da tela → PNG baixado (logo e fontes carregados antes da captura)
async function baixarCaixa(caixa, nome) {
  const capturar = await carregarHtml2canvas();
  document.body.appendChild(caixa);
  await Promise.all([...caixa.querySelectorAll("img")].map((i) => (i.complete ? null : new Promise((ok) => { i.onload = i.onerror = ok; }))));
  await document.fonts?.ready;
  const canvas = await capturar(caixa, { scale: 2, backgroundColor: "#f0f4f2", logging: false, useCORS: true });
  const a = document.createElement("a");
  a.download = nome;
  a.href = canvas.toDataURL("image/png");
  a.click();
}

// Imagem das vendas de exportação dos meses marcados no modal: um bloco por mês
// (nome, contratos e subtotal) e o total geral; em inglês e no tema claro
async function salvarImagemVendas(botao, d) {
  botao.disabled = true;
  const caixa = document.createElement("div");
  try {
    const cor = COR_IMG;
    const n = (v) => Math.round(Number(v) || 0).toLocaleString("en-US");
    const vazio = `<span style="color:${cor.texto3}">–</span>`;
    const P = "padding:7px 8px;vertical-align:top";
    const cel = (v, forte = false) => `<td style="text-align:right;${P};white-space:nowrap;${forte ? "font-weight:700;" : ""}">${Math.abs(v) < 0.5 ? vazio : n(v)}</td>`;
    const txt = (v, extra = "") => `<td style="${P};${extra}">${esc(v || "—")}</td>`;
    const dataTxt = (iso) => txt(iso ? dataEn(String(iso).slice(0, 10)) : "", "white-space:nowrap");
    const dec = (v, casas) => {
      if (v == null || v === "") return txt("", "text-align:right");
      const c = casas ?? (Number.isInteger(Number(v)) ? 0 : 2);
      return `<td style="text-align:right;${P};white-space:nowrap;${v < 0 ? `color:${cor.neg};` : ""}">${Number(v).toLocaleString("en-US", { minimumFractionDigits: c, maximumFractionDigits: c })}</td>`;
    };
    const th = (t, dir = false) => `<th style="text-align:${dir ? "right" : "left"};padding:8px 8px;font-size:10.5px;font-weight:600;color:${cor.texto2};text-transform:uppercase;letter-spacing:.03em;border-bottom:1px solid ${cor.borda};white-space:nowrap;vertical-align:bottom">${t}</th>`;
    const MEIO = 13; // colunas entre Bags e From BRC (as mesmas do modal)
    const varios = d.grupos.length > 1;
    const todas = d.grupos.flatMap((g) => g.linhas);
    const rot = (ym) => (ym ? mesEn(ym) : "No date");
    const corpo = d.grupos.map((g) => `${varios ? `<tr style="background:${cor.claro};border-top:1px solid ${cor.borda}">
        <td style="padding:8px 8px;font-weight:700;color:${cor.brand};white-space:nowrap">${esc(rot(g.ym))} <span style="font-weight:400;color:${cor.texto2}">· ${g.linhas.length} contract${g.linhas.length === 1 ? "" : "s"}</span></td>
        ${cel(soma(g.linhas, "_sacas"), true)}<td colspan="${MEIO}"></td>${cel(soma(g.linhas, "_vinculado"), true)}</tr>` : ""}
      ${g.linhas.map((r) => `<tr style="border-top:1px solid ${cor.borda}">
        ${txt(r.contrato, "white-space:nowrap;font-weight:600")}${cel(r._sacas ?? 0, true)}${txt(r.referencia, "white-space:nowrap")}
        ${txt(rot(r._mes), "white-space:nowrap")}${dataTxt(r.data_saida)}${dataTxt(r.data_bl)}${dataTxt(r.data_fix)}
        ${txt(r.alertas || r._cliente, "font-size:11.5px;width:190px")}${txt(r.importador, "font-size:11.5px")}${txt(r.padrao, "white-space:nowrap")}
        ${dec(r.lotes_a_fixar, 2)}${dec(r.vlr_fixado, 2)}${dec(r.diferencial)}${txt(r.opcao_fix)}
        ${txt(r.qualidade, "font-size:11px;width:330px")}${cel(r._vinculado ?? 0)}</tr>`).join("")}`).join("");
    const resumoMeses = varios ? d.grupos.map((g) => `<span><strong>${esc(rot(g.ym))}</strong> ${n(soma(g.linhas, "_sacas"))}</span>`).join("") : "";

    caixa.setAttribute("data-sem-traducao", "");
    caixa.style.cssText = `position:fixed;left:-10000px;top:0;width:1750px;padding:24px;background:#f0f4f2;color:${cor.texto};font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:13px;line-height:1.4`;
    caixa.innerHTML = `
      <div style="display:flex;align-items:center;gap:14px;margin-bottom:14px">
        <img src="assets/logo_brascof.png" alt="" style="height:40px">
        <div style="flex:1">
          <div style="font-size:19px;font-weight:700;color:${cor.brand}">${esc(nomeCert(d.cert))} · Export sales</div>
          <div style="font-size:12px;color:${cor.texto2}">${esc(d.titulo.replace(/^.*?·\s*/, "Shipment "))} · Digisul data as of ${esc(quandoEn(d.atualizado))} · all figures in 60 kg bags</div>
        </div>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px 22px;margin-bottom:12px;font-size:13.5px;color:${cor.texto2}">
        <span>Contracts: <strong style="color:${cor.texto}">${todas.length}</strong></span>
        <span>Bags: <strong style="color:${cor.texto}">${n(soma(todas, "_sacas"))}</strong></span>
        ${resumoMeses}
      </div>
      <div style="background:#fff;border:1px solid ${cor.borda};border-radius:10px;overflow:hidden">
        <table style="width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums">
          <thead><tr>${th("Contract")}${th("Bags", true)}${th("Client contract")}${th("Shipment")}${th("Stuffing date")}${th("BL date")}${th("Date fix")}
            ${th("Final client (alert)")}${th("Importer")}${th("Grade")}${th("Lots to fix", true)}${th("Price fixed", true)}${th("Diff", true)}${th("Fixation option")}
            ${th("Quality")}${th("From BRC", true)}</tr></thead>
          <tbody>${corpo}</tbody>
          <tfoot><tr style="border-top:2px solid ${cor.borda};font-weight:700;background:#f7faf8"><td style="padding:8px 8px">Total</td>
            ${cel(soma(todas, "_sacas"), true)}<td colspan="${MEIO}"></td>${cel(soma(todas, "_vinculado"), true)}</tr></tfoot>
        </table>
      </div>`;
    const meses = d.grupos.map((g) => rot(g.ym));
    await baixarCaixa(caixa, `${d.cert.codigo} Export sales ${meses.length > 3 ? `${meses[0]} to ${meses.at(-1)}` : meses.join(" ")} ${hojeIso()}.png`);
  } catch (e) {
    toast(e.message, "erro");
  } finally {
    caixa.remove();
    botao.disabled = false;
  }
}

async function salvarImagem(botao, d) {
  botao.disabled = true;
  const caixa = document.createElement("div");
  try {
    const capturar = await carregarHtml2canvas();
    const n = (v) => {
      const txt = Math.round(Math.abs(Number(v) || 0)).toLocaleString("en-US");
      return v < 0 && txt !== "0" ? `(${txt})` : txt;
    };
    const cor = { texto: "#1b2e22", texto2: "#5a7a69", texto3: "#8aab97", borda: "#dde8e2", brand: "#2d4a3e", claro: "#e8f0ec", neg: "#c4291c", alerta: "#a35a00" };
    const td = (v, forte = false) => `<td style="text-align:right;padding:7px 14px;${forte ? "font-weight:700;" : ""}color:${v < 0 ? cor.neg : cor.texto}">${Math.abs(v) < 0.5 ? `<span style="color:${cor.texto3}">–</span>` : n(v)}</td>`;
    const card = (t, v, s, corV = cor.texto) => `<div style="flex:1;background:#fff;border:1px solid ${cor.borda};border-radius:10px;padding:12px 14px">
      <div style="font-size:11px;font-weight:600;color:${cor.texto3};text-transform:uppercase;letter-spacing:.03em">${esc(t)}</div>
      <div style="font-size:24px;font-weight:700;line-height:1.25;color:${corV}">${esc(v)}</div>
      <div style="font-size:11.5px;color:${cor.texto2}">${esc(s)}</div></div>`;
    const contratosEn = (k) => `${k} contract${k === 1 ? "" : "s"}`;
    const quando = d.atualizado ? new Date(d.atualizado).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
    const fim = d.cert.inicio ? mesEn(mesAnterior(d.cert.inicio)) : null;

    const cards = [
      d.cert.inicio ? card("Opening stock", n(d.inicial), `end of ${fim}${d.cert.bloqueado && d.excluido ? ` · excl. ${d.cert.bloqueado.nome}` : ""}`) : "",
      card("Purchased", n(d.comprado), contratosEn(d.nCompras)),
      card("Sold (export)", n(-d.vendido), contratosEn(d.nVendas), d.vendido >= 0.5 ? cor.neg : cor.texto),
      card("Balance today", n(d.saldoHoje), d.gravadas ? "in stock, after the links" : `up to ${mesEn(d.atual)} · ${d.saldoHoje < 0 ? "short" : "long"}`, d.saldoHoje < 0 ? cor.neg : cor.texto),
      card("To buy", d.nec >= 0.5 ? n(d.nec) : "–", !d.mesNec ? "no shortfall ahead"
        : `${d.nec >= 0.5 ? "to cover up to" : "covered up to"} ${mesEn(d.mesNec)}${d.nec - d.necAntes >= 0.5 ? ` · ${n(d.nec - d.necAntes)} in the month` : ""}`,
        d.nec >= 0.5 ? cor.alerta : cor.texto),
    ].join("");

    const th = (t, dir = true) => `<th style="text-align:${dir ? "right" : "left"};padding:8px 14px;font-size:11.5px;font-weight:600;color:${cor.texto2};text-transform:uppercase;letter-spacing:.03em;border-bottom:1px solid ${cor.borda}">${t}</th>`;
    const linhas = d.meses.map((l) => `<tr style="border-top:1px solid ${cor.borda};${l.ym === d.atual ? `background:${cor.claro};` : ""}">
      <td style="padding:7px 14px">${l.ym === d.atual ? `<strong>${mesEn(l.ym)}</strong> <span style="color:${cor.texto2}">· today</span>` : mesEn(l.ym)}</td>
      ${td(l.abertura)}${td(l.compras)}${td(-l.vendas)}${td(l.acumulado, true)}
      <td style="text-align:right;padding:7px 14px;font-weight:700;color:${l.comprar >= 0.5 ? cor.alerta : cor.texto3}">${l.comprar >= 0.5 ? n(l.comprar) : "–"}</td></tr>`).join("");

    caixa.setAttribute("data-sem-traducao", "");
    caixa.style.cssText = `position:fixed;left:-10000px;top:0;width:920px;padding:24px;background:#f0f4f2;color:${cor.texto};font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:13.5px;line-height:1.45`;
    caixa.innerHTML = `
      <div style="display:flex;align-items:center;gap:14px;margin-bottom:16px">
        <img src="assets/logo_brascof.png" alt="" style="height:40px">
        <div style="flex:1">
          <div style="font-size:19px;font-weight:700;color:${cor.brand}">${esc(nomeCert(d.cert))} · Long / short position</div>
          <div style="font-size:12px;color:${cor.texto2}">Digisul data as of ${esc(quando)}${d.cert.inicio ? ` · contracts starting ${mesEn(d.cert.inicio)}` : ""} · all figures in 60 kg bags</div>
        </div>
      </div>
      <div style="display:flex;gap:10px;margin-bottom:16px">${cards}</div>
      <div style="background:#fff;border:1px solid ${cor.borda};border-radius:10px;overflow:hidden">
        <div style="padding:12px 14px 8px"><div style="font-size:15px;font-weight:700">Long / short by month</div>
          <div style="font-size:11.5px;color:${cor.texto2}">Each month starts with what is left from the previous one · purchases by due month · export sales by shipment month · negative end = bags short · to buy in the month = new shortfall of that month</div></div>
        <table style="width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums">
          <thead><tr>${th("Month", false)}${th("Start of month")}${th("Purchases")}${th("Sales")}${th("End of month")}${th("To buy in the month")}</tr></thead>
          <tbody>${linhas}</tbody>
          ${d.meses.length ? `<tfoot><tr style="border-top:2px solid ${cor.borda};font-weight:700;background:#f7faf8"><td style="padding:8px 14px">Total</td>
            ${td(d.inicial, true)}${td(soma(d.meses, "compras"), true)}${td(-soma(d.meses, "vendas"), true)}${td(d.saldoFinal, true)}<td></td></tr></tfoot>` : ""}
        </table>
      </div>`;
    document.body.appendChild(caixa);
    await Promise.all([...caixa.querySelectorAll("img")].map((i) => (i.complete ? null : new Promise((ok) => { i.onload = i.onerror = ok; }))));
    await document.fonts?.ready;
    const canvas = await capturar(caixa, { scale: 2, backgroundColor: "#f0f4f2", logging: false, useCORS: true });
    const a = document.createElement("a");
    a.download = `${d.cert.codigo} Long Short ${hojeIso()}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
  } catch (e) {
    toast(e.message, "erro");
  } finally {
    caixa.remove();
    botao.disabled = false;
  }
}
