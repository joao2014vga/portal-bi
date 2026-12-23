// Idioma do portal. O código e as telas são escritos em inglês; com
// CONFIG.IDIOMA = "pt" este módulo traduz o que aparece na tela usando o
// dicionário abaixo (e `t()` para os textos desenhados em gráficos).
// Para voltar ao inglês basta CONFIG.IDIOMA = "en" — nada mais muda.
//
// Como a tradução da tela funciona: um observador percorre os textos e os
// atributos placeholder/title/aria-label que entram na página e troca:
//   1. textos exatos do dicionário ("Sign in" → "Entrar");
//   2. frases com números, usando {n} no dicionário ("{n} lots" → "{n} lotes");
//   3. tempo relativo, usando {t} ("Refreshed {t}" → "Atualizado {t}");
//   4. trechos separados por " · ", cada um por conta própria;
//   5. alguns casos especiais com nomes/e-mails (ESPECIAIS).
// O que não está no dicionário fica como está (nomes, contratos, dados).
import { CONFIG } from "./config.js";

// IDIOMA e LOCALE são "let": quem importa enxerga a troca na hora (ligação viva do módulo).
// O idioma do portal vem do CONFIG; uma tela pode pedir o dela com usarIdioma() — a tela
// Shipment é em português para a Qualidade mesmo com o portal em inglês. O app volta ao
// idioma do portal a cada troca de página (rota).
export const IDIOMA_PORTAL = CONFIG.IDIOMA === "pt" ? "pt" : "en";
export let IDIOMA = IDIOMA_PORTAL;
export let LOCALE = IDIOMA === "pt" ? "pt-BR" : "en-US";
let observando = false;
export function usarIdioma(id = IDIOMA_PORTAL) {
  IDIOMA = id === "pt" ? "pt" : "en";
  LOCALE = IDIOMA === "pt" ? "pt-BR" : "en-US";
  document.documentElement.lang = IDIOMA === "pt" ? "pt-BR" : "en";
  // só o que entrar daqui para frente (a página nova) é traduzido; o resto da tela fica como está
  if (IDIOMA === "pt" && !observando) ligarTraducao(document.body, false);
}

const PT = {
  // ---------------------------------------------------------------- geral / topo
  "BI Portal": "Portal BI", "Home": "Início", "Files": "Arquivos", "Announcements": "Avisos", "Administration": "Administração",
  "Notifications": "Notificações", "No notifications yet.": "Nenhuma notificação ainda.", "Sign out": "Sair", "Back": "Voltar",
  "Full screen": "Tela cheia", "Open in new tab": "Abrir em nova aba", "Close": "Fechar", "Cancel": "Cancelar", "Save": "Salvar",
  "Delete": "Excluir", "Edit": "Editar", "Now": "Agora", "Copy": "Copiar", "Generate": "Gerar", "Upload": "Enviar",
  "Select all": "Selecionar todos", "Clear": "Limpar", "Filter…": "Filtrar…", "{n} of {n} selected": "{n} de {n} selecionados",
  "Dismiss announcement": "Fechar aviso", "Learn more": "Saiba mais", "View all": "Ver todos", "Total": "Total",
  "Demo mode": "Modo demonstração", "Demo mode — sample data stored in this browser only.": "Modo demonstração — dados de exemplo salvos só neste navegador.",
  "Reset data": "Restaurar dados", "Unable to load this page": "Não foi possível carregar esta página",
  "Admin:": "Admin:", "· User:": "· Usuário:", "Password:": "Senha:", "Position": "Posição",
  "Please enable JavaScript to use the portal.": "Ative o JavaScript para usar o portal.",
  "Good morning": "Bom dia", "Good afternoon": "Boa tarde", "Good evening": "Boa noite",

  // ---------------------------------------------------------------- login e senha
  "Corporate Reporting Portal": "Portal Corporativo de Relatórios",
  "Centralized access to management reports, key performance indicators and corporate communications.":
    "Acesso centralizado a relatórios gerenciais, indicadores de desempenho e comunicados corporativos.",
  "Restricted access — authorized personnel only.": "Acesso restrito — somente pessoas autorizadas.",
  "Sign in": "Entrar", "Use the e-mail address registered by the BI team.": "Use o e-mail cadastrado pela equipe de BI.",
  "E-mail": "E-mail", "Password": "Senha", "Forgot your password?": "Esqueceu a senha?", "name@company.com": "nome@empresa.com",
  "Please enter your e-mail and password.": "Informe seu e-mail e senha.",
  "Please contact the portal administrator. They will set a temporary password for you, which you will be asked to change at your next sign-in.":
    "Fale com o administrador do portal. Ele vai definir uma senha provisória, que você deverá trocar no próximo acesso.",
  "Create a new password": "Crie uma nova senha", "Set your password to access the portal.": "Defina sua senha para acessar o portal.",
  "Choose a new password for your account.": "Escolha uma nova senha para sua conta.",
  "For security reasons, please replace your temporary password with a personal one before continuing.":
    "Por segurança, troque a senha provisória por uma senha pessoal antes de continuar.",
  "New password": "Nova senha", "Confirm password": "Confirmar senha", "Minimum of 8 characters.": "Mínimo de 8 caracteres.",
  "Save password": "Salvar senha", "Password set successfully.": "Senha definida com sucesso.",
  "The password must be at least 8 characters long.": "A senha precisa ter pelo menos 8 caracteres.",
  "The passwords do not match.": "As senhas não conferem.",
  "Incorrect e-mail or password.": "E-mail ou senha incorretos.",
  "Your invitation has not been accepted yet. Please check your e-mail.": "Seu convite ainda não foi aceito. Verifique seu e-mail.",
  "The new password must be different from the previous one.": "A nova senha precisa ser diferente da anterior.",
  "A record with this name already exists.": "Já existe um registro com esse nome.",
  "Too many attempts. Please wait a few minutes.": "Muitas tentativas. Aguarde alguns minutos.",
  "Unable to connect to the server.": "Não foi possível conectar ao servidor.",
  "This link has expired. Please request a new one from the administrator.": "Este link expirou. Peça um novo ao administrador.",
  "Profile not found. Please contact the administrator.": "Perfil não encontrado. Fale com o administrador.",
  "Your access has been deactivated. Please contact the administrator.": "Seu acesso foi desativado. Fale com o administrador.",

  // ---------------------------------------------------------------- início, relatórios, avisos
  "Search reports…": "Buscar relatórios…", "Search reports": "Buscar relatórios",
  "{n} reports available to you": "{n} relatórios disponíveis para você", "{n} report available to you": "{n} relatório disponível para você",
  "{n} overdue for refresh": "{n} com atualização atrasada",
  "No reports available yet": "Nenhum relatório disponível ainda", "No reports found": "Nenhum relatório encontrado",
  "Add the first report under Administration.": "Cadastre o primeiro relatório em Administração.",
  "Please ask the BI team to grant you access to the reports you need.": "Peça à equipe de BI acesso aos relatórios de que você precisa.",
  "Add report": "Adicionar relatório", "Other": "Outros", "Integrated system": "Sistema integrado", "New": "Novo", "Attention": "Atenção",
  "Refreshed {t}": "Atualizado {t}", "Refresh overdue": "Atualização atrasada", "Refresh date not provided": "Data de atualização não informada",
  "Hourly": "De hora em hora", "Daily": "Diária", "Weekly": "Semanal", "Monthly": "Mensal", "Manual": "Manual",
  "Communications from the BI team.": "Comunicados da equipe de BI.", "No announcements at this time": "Nenhum aviso no momento",
  "Report unavailable": "Relatório indisponível", "You do not have access to this report, or it has been removed.": "Você não tem acesso a este relatório, ou ele foi removido.",
  "Back to home": "Voltar ao início",

  // ---------------------------------------------------------------- arquivos
  "Spreadsheets and documents shared by the BI team.": "Planilhas e documentos compartilhados pela equipe de BI.",
  "Manage files": "Gerenciar arquivos", "Download": "Baixar", "No files available": "Nenhum arquivo disponível",
  "There are no files shared with you yet.": "Ainda não há arquivos compartilhados com você.",
  "Upload the first file under Manage files.": "Envie o primeiro arquivo em Gerenciar arquivos.",
  "Updated {t}": "Atualizado {t}", "Upload files and choose who can download them.": "Envie arquivos e escolha quem pode baixá-los.",
  "Files are not set up yet": "Os arquivos ainda não estão configurados",
  "Files appear under Files in the top menu for the selected users.": "Os arquivos aparecem em Arquivos, no menu do topo, para os usuários escolhidos.",
  "Upload file": "Enviar arquivo", "File": "Arquivo", "Updated": "Atualizado", "Size": "Tamanho", "Users": "Usuários", "Status": "Situação",
  "Active": "Ativo", "Inactive": "Inativo", "No files uploaded.": "Nenhum arquivo enviado.",
  "Replace with a new version": "Substituir por uma nova versão", "Delete file": "Excluir arquivo",
  "Users will no longer be able to download it.": "Os usuários não poderão mais baixá-lo.",
  "Replace file": "Substituir arquivo", "Edit file": "Editar arquivo", "Upload the new version of": "Envie a nova versão de",
  "Users with access will be notified.": "Quem tem acesso será avisado.", "Title *": "Título *", "e.g. Position Overview": "ex.: Position Overview",
  "Description": "Descrição", "File *": "Arquivo *", "New version *": "Nova versão *", "Replace file (optional)": "Substituir arquivo (opcional)",
  "Excel, PDF or any other file up to 50 MB.": "Excel, PDF ou qualquer outro arquivo de até 50 MB.",
  "Display order": "Ordem de exibição", "File active": "Arquivo ativo", "Who can download": "Quem pode baixar",
  "Administrators can always download.": "Administradores sempre podem baixar.", "No standard users registered.": "Nenhum usuário comum cadastrado.",
  "Please choose a file.": "Escolha um arquivo.", "The file is larger than 50 MB.": "O arquivo tem mais de 50 MB.",
  "Please enter a title.": "Informe um título.", "File uploaded.": "Arquivo enviado.", "File updated.": "Arquivo atualizado.",
  "File deleted.": "Arquivo excluído.", "New version uploaded. Users have been notified.": "Nova versão enviada. Os usuários foram avisados.",
  "is available": "está disponível", "was updated": "foi atualizado", "File ready to download": "Arquivo pronto para baixar",

  // ---------------------------------------------------------------- administração
  "Manage reports, user access and announcements.": "Gerencie relatórios, acessos dos usuários e avisos.",
  "Reports": "Relatórios", "Categories": "Categorias", "Filter reports…": "Filtrar relatórios…", "New report": "Novo relatório",
  "Report": "Relatório", "Category": "Categoria", "Last refresh": "Última atualização", "No reports registered.": "Nenhum relatório cadastrado.",
  "Mark as refreshed now": "Marcar como atualizado agora", "Refresh recorded.": "Atualização registrada.",
  "Refresh recorded. Users have been notified.": "Atualização registrada. Os usuários foram avisados.",
  "Delete report": "Excluir relatório", "The report": "O relatório", "and all access granted to it will be removed.": "e todos os acessos a ele serão removidos.",
  "Report deleted.": "Relatório excluído.", "Edit report": "Editar relatório", "No category": "Sem categoria",
  "Power BI embed link *": "Link de incorporação do Power BI *",
  "In Power BI: File › Embed report › Website or portal (or Publish to web).": "No Power BI: Arquivo › Inserir relatório › Site ou portal (ou Publicar na Web).",
  "Refresh status": "Situação da atualização", "Expected frequency": "Frequência esperada", "Last data refresh": "Última atualização dos dados",
  "Report note": "Nota do relatório", "Text shown on the report (optional)": "Texto exibido no relatório (opcional)",
  "e.g. September figures under review": "ex.: números de setembro em revisão", "Type": "Tipo", "Information / new": "Informação / novidade",
  "Warning": "Alerta", "Critical": "Crítico", "Report active": "Relatório ativo", "Who can view": "Quem pode ver",
  "Administrators automatically see all reports.": "Administradores veem todos os relatórios automaticamente.",
  "Please enter a title.": "Informe um título.", "The link must start with https://": "O link precisa começar com https://",
  "Report added.": "Relatório adicionado.", "Report updated.": "Relatório atualizado.",
  "New category": "Nova categoria", "Order": "Ordem", "No categories.": "Nenhuma categoria.", "Edit category": "Editar categoria",
  "Name *": "Nome *", "Please enter a name.": "Informe um nome.", "Category saved.": "Categoria salva.", "Delete category": "Excluir categoria",
  "Category deleted.": "Categoria excluída.",
  "Filter users…": "Filtrar usuários…", "New user": "Novo usuário", "User": "Usuário", "Role": "Perfil", "Last access": "Último acesso",
  "Administrator": "Administrador", "File manager": "Gestor de arquivos", "All": "Todos", "Never": "Nunca",
  "Password change pending": "Troca de senha pendente", "Invitation pending": "Convite pendente",
  "Set temporary password": "Definir senha provisória", "Define a temporary password for": "Defina uma senha provisória para",
  "They will be required to change it at their next sign-in.": "A pessoa deverá trocá-la no próximo acesso.",
  "Temporary password *": "Senha provisória *", "Password copied.": "Senha copiada.",
  "The temporary password must be at least 8 characters long.": "A senha provisória precisa ter pelo menos 8 caracteres.",
  "If this user also signs in to other systems with the same account (e.g. the Daily Report), the new password applies there too.":
    "Se este usuário também entra em outros sistemas com a mesma conta (ex.: o Daily Report), a nova senha vale lá também.",
  "Delete user": "Excluir usuário",
  "will lose access to the portal (their sign-in to other systems is not affected). To block access temporarily, deactivate the user instead.":
    "perderá o acesso ao portal (o login em outros sistemas não é afetado). Para bloquear temporariamente, desative o usuário.",
  "User deleted.": "Usuário excluído.", "Edit user": "Editar usuário", "Create user": "Criar usuário", "E-mail *": "E-mail *",
  "Access active": "Acesso ativo", "File manager (uploads files)": "Gestor de arquivos (envia arquivos)",
  "Can upload and manage files, without being an administrator": "Pode enviar e gerenciar arquivos sem ser administrador",
  "No e-mail is sent: share this password with the user. They will be required to change it at first sign-in. If the e-mail already has an account (e.g. the Daily Report), access is granted and they keep their current password.":
    "Nenhum e-mail é enviado: repasse esta senha ao usuário. Ele deverá trocá-la no primeiro acesso. Se o e-mail já tiver conta (ex.: o Daily Report), o acesso é liberado e a senha atual é mantida.",
  "Report access": "Acesso aos relatórios", "Administrators see all reports.": "Administradores veem todos os relatórios.",
  "Invalid e-mail address.": "E-mail inválido.", "User updated.": "Usuário atualizado.",
  "Banners appear at the top of every page; board announcements appear on the home page.":
    "Banners aparecem no topo de todas as páginas; avisos do mural aparecem na página inicial.",
  "New announcement": "Novo aviso", "Announcement": "Aviso", "Period": "Período", "Banner": "Banner", "Board": "Mural",
  "Live": "No ar", "Scheduled": "Agendado", "Expired": "Encerrado", "no end date": "sem data de término",
  "No announcements registered.": "Nenhum aviso cadastrado.", "Delete announcement": "Excluir aviso", "Announcement deleted.": "Aviso excluído.",
  "Edit announcement": "Editar aviso", "Display location": "Onde exibir", "Announcement board (home page)": "Mural de avisos (página inicial)",
  "Highlight banner (top of page)": "Banner de destaque (topo da página)", "Level": "Nível", "Information": "Informação",
  "Text": "Texto", "\"Learn more\" link (optional)": "Link \"Saiba mais\" (opcional)", "Image (board only)": "Imagem (só no mural)",
  "Remove image": "Remover imagem", "PNG, JPG or WEBP up to 2 MB.": "PNG, JPG ou WEBP de até 2 MB.", "Start": "Início",
  "End (optional)": "Término (opcional)", "Image is larger than 2 MB.": "A imagem tem mais de 2 MB.",
  "The end date must be after the start date.": "A data de término precisa ser depois da data de início.",
  "The link must start with http:// or https://": "O link precisa começar com http:// ou https://", "Announcement saved.": "Aviso salvo.",

  // ---------------------------------------------------------------- Position: geral
  "Position Overview": "Visão Geral da Posição", "Physical Position": "Posição Física", "Open Contracts": "Contratos em Aberto",
  "Export Sales": "Vendas de Exportação", "Purchases": "Compras", "Export Sale Diffs": "Diferenciais de Exportação",
  "Average sale diff by month and quality, by inclusion date or EOM Ship.":
    "Diferencial médio de venda por mês e qualidade, por data de inclusão ou EOM Ship.",
  "Net position by term month and change vs the previous position — Arabica, Robusta, Exportable and Low Grade.":
    "Posição líquida por mês de vencimento e variação contra a posição anterior — Arábica, Robusta, Exportable e Low Grade.",
  "Net position by term month and change vs the previous position.": "Posição líquida por mês de vencimento e variação contra a posição anterior.",
  "Physical position by month and running balance by quality.": "Posição física por mês e saldo acumulado por qualidade.",
  "Open purchases, export and domestic sales, and inventory, contract by contract.":
    "Compras, vendas de exportação, vendas internas e estoque em aberto, contrato a contrato.",
  "Shipped volume, revenue and sale diff, crop over crop, by client and quality.":
    "Volume embarcado, receita e diferencial de venda, safra contra safra, por cliente e qualidade.",
  "Purchased volume, value and purchase diff, crop over crop, by supplier and quality.":
    "Volume comprado, valor e diferencial de compra, safra contra safra, por fornecedor e qualidade.",
  "Loading Position…": "Carregando a posição…", "Position data is not available": "Os dados da posição não estão disponíveis",
  "No Position uploaded yet": "Nenhuma posição enviada ainda",
  "Upload the daily Position Overview spreadsheet to build these views.": "Envie a planilha diária Position Overview para montar estas visões.",
  "The BI team has not published the Position yet.": "A equipe de BI ainda não publicou a posição.", "Unknown Position view": "Visão desconhecida",
  "Position as of": "Posição de", "· all figures in 60 kg bags": "· valores em sacas de 60 kg", "Upload Position": "Enviar posição",
  "Choose the daily": "Escolha a planilha diária",
  "spreadsheet (.xlsm or .xlsx). It is read in your browser — macros are never run — and the Position views are updated for everyone with access.":
    "(.xlsm ou .xlsx). Ela é lida no seu navegador — as macros nunca são executadas — e as visões da posição são atualizadas para todos que têm acesso.",
  "Spreadsheet *": "Planilha *", "Read and publish": "Ler e publicar", "Please choose the spreadsheet.": "Escolha a planilha.",
  "Position of {n}/{n}/{n} published.": "Posição de {n}/{n}/{n} publicada.",
  "Position is not set up yet: run section 7 of supabase/schema.sql in the Supabase SQL Editor.":
    "A posição ainda não está configurada: rode a seção 7 do supabase/schema.sql no SQL Editor do Supabase.",
  "Only administrators and file managers can upload the Position.": "Só administradores e gestores de arquivos podem enviar a posição.",
  "Unable to load the spreadsheet reader. Check your connection.": "Não foi possível carregar o leitor de planilhas. Verifique sua conexão.",
  "No data available — you may not have access, or the Position needs to be uploaded again.":
    "Sem dados — talvez você não tenha acesso, ou a posição precise ser enviada novamente.",
  "Arabica": "Arábica", "Robusta": "Robusta", "Exportable": "Exportable", "Low Grade": "Low Grade", "Conilon": "Conilon",
  "bags (60 kg)": "sacas (60 kg)", "bags": "sacas", "lots": "lotes", "contracts": "contratos",

  // ---------------------------------------------------------------- Position Overview
  "net outright": "posição outright", "Net outright": "Posição outright", "Net diff position": "Posição de diferencial",
  "Net diff position {n}": "Posição de diferencial {n}", "No change vs previous": "Sem variação vs anterior", "▲ {n} vs previous": "▲ {n} vs anterior",
  "▼ {n} vs previous": "▼ {n} vs anterior", "Net position by term month": "Posição líquida por mês de vencimento",
  "Bars: physical position (purchases and inventory above zero, sales below). Line: net diff position.":
    "Barras: posição física (compras e estoque acima de zero, vendas abaixo). Linha: posição de diferencial.",
  "Term month": "Mês de vencimento", "Cash": "Físico", "Fixed": "Fixado", "PTBF": "PTBF", "Inventory": "Estoque", "Sales": "Vendas",
  "Exp sales": "Vendas exp.", "Int sales": "Vendas int.", "Futures": "Futuros", "Switch exp.": "Switch exp.",
  "Change vs previous position": "Variação vs posição anterior", "Previous": "Anterior",
  "No new trades or fixations in this position.": "Nenhum negócio ou fixação nova nesta posição.",
  "Expected (previous + changes)": "Esperado (anterior + variações)", "Current position": "Posição atual", "Difference": "Diferença",
  "A difference usually comes from physical adjustments — e.g. a contract of 3,667 bags that shipped 3,600.":
    "Diferenças costumam vir de ajustes físicos — ex.: um contrato de 3.667 sacas que embarcou 3.600.",
  "The Variation sheet has no block for this group.": "A aba Variation não tem bloco para este grupo.",
  "Net outright over time": "Posição outright ao longo do tempo",
  "The history builds up with each daily upload — this chart appears from the second Position onwards.":
    "O histórico se forma a cada envio diário — este gráfico aparece a partir da segunda posição.",
  "⊞ opens the fixed and PTBF breakdown of purchases and sales.": "⊞ abre o detalhamento de fixado e PTBF das compras e das vendas.",
  "By exchange month": "Por mês da bolsa", "Exchange month": "Mês da bolsa", "Sales (export + domestic)": "Vendas (exportação + internas)",
  "Net to fix": "Saldo a fixar", "Export": "Exportação", "Domestic": "Interna",
  "No open contracts for this exchange.": "Nenhum contrato em aberto nesta bolsa.",
  "Open contracts by exchange month (purchases by \"Mês Bolsa\", sales by \"Fixar Mês\"). Sales are shown as positive quantities. Futures: net lots of the TermM (negative = sold). Net to fix = purchases to fix − sales to fix. Past months only appear while they still have lots to fix (marked in red).":
    "Contratos em aberto por mês da bolsa (compras pelo \"Mês Bolsa\", vendas pelo \"Fixar Mês\"). Vendas aparecem como quantidade positiva. Futuros: lotes líquidos da TermM (negativo = vendido). Saldo a fixar = compras a fixar − vendas a fixar. Meses já vencidos só aparecem enquanto tiverem lotes a fixar (marcados em vermelho).",
  // ---------------------------------------------------------------- O que mudou desde a posição anterior
  "What changed since the previous position": "O que mudou desde a posição anterior",
  "The comparison appears from the next position onwards (each version keeps a snapshot of the contracts).":
    "A comparação aparece a partir da próxima posição (cada versão guarda um retrato dos contratos).",
  "What changed since {n}/{n}/{n}": "O que mudou desde {n}/{n}/{n}",
  "What changed since the last update ({n}/{n}/{n}, {n}:{n})": "O que mudou desde a última atualização ({n}/{n}/{n}, {n}:{n})",
  "Since the previous day": "Desde o dia anterior", "Since the last update": "Desde a última atualização",
  "Contracts and lots that changed against the previous update, and the effect on the physical position (bags).":
    "Contratos e lotes que mudaram em relação à atualização anterior, e o efeito na posição física (sacas).",
  "Contracts and lots that changed against the last position of the previous day, and the effect on the physical position (bags).":
    "Contratos e lotes que mudaram em relação à última posição do dia anterior, e o efeito na posição física (sacas).",
  "Show details": "Mostrar detalhes", "Hide details": "Ocultar detalhes", "Physical effect": "Efeito na posição física",
  "Purchase:": "Compras:", "Export sale:": "Vendas exp.:", "Domestic sale:": "Vendas int.:", "Inventory:": "Estoque:", "Fixations:": "Fixações:",
  "No changes.": "Nenhuma mudança.", "Purchase": "Compra", "Export sale": "Venda exportação", "Domestic sale": "Venda interna",
  "Counterparty": "Parceiro", "Before": "Antes", "What happened": "O que aconteceu", "Net": "Líquido",
  "New purchase": "Compra nova", "Delivered / closed": "Entregue / encerrado", "Delivery": "Entrega", "Increase": "Aumento",
  "New sale": "Venda nova", "Shipped / closed": "Embarcado / encerrado", "Shipment": "Embarque",
  "New lot": "Lote novo", "Lot out": "Lote baixado", "Lot reduced": "Lote reduzido", "Lot increased": "Lote aumentado",
  "Fixation": "Fixação", "More to fix": "Mais a fixar", "Inventory by quality": "Estoque por qualidade",
  "Lots in": "Lotes que entraram", "Lots out": "Lotes que saíram", "Lots changed": "Lotes alterados",
  "To fix before": "A fixar antes", "To fix now": "A fixar agora",
  "Hover a number to see the lots. Lot changes are usually reprocessing, blends, deliveries and shipments.":
    "Passe o mouse no número para ver os lotes. Mudanças de lote costumam ser rebeneficiamento, ligas, entregas e embarques.",
  "Movement": "Movimento", "Effect": "Efeito", "Exportable:": "Exportável:", "Low Grade:": "Low Grade:", "Conilon:": "Conilon:",
  "Other qualities:": "Outras qualidades:", "Outright": "Outright", "Lot movements": "Movimentação de lotes",
  "delivery of {n} sc": "entrega de {n} sc", "{n} new lots in inventory": "{n} lotes novos no estoque",
  "new purchase contract": "contrato de compra novo", "new export sale": "venda de exportação nova", "new domestic sale": "venda interna nova",
  "shipment of {n} sc": "embarque de {n} sc", "increase of {n} sc": "aumento de {n} sc",
  "{n} lots out or reduced": "{n} lotes saíram ou diminuíram", "{n} lots in or increased": "{n} lotes entraram ou aumentaram",
  "fixed {n} sc": "fixou {n} sc", "{n} sc more to fix": "{n} sc a mais a fixar",
  "Purchases {n}": "Compras {n}", "Inventory {n}": "Estoque {n}",
  "Click to see the contracts and lots": "Clique para ver os contratos e lotes", "Accumulated position up to": "Posição acumulada até", "Remainders under half a bag": "Resíduos de menos de meia saca",
  "Sum of the lines: {n} bags.": "Soma das linhas: {n} sacas.", "No contracts or lots in this cell.": "Nenhum contrato ou lote nesta célula.",
  "Upload the Position again (or update from Digisul) to see what makes up each number.":
    "Envie a posição de novo (ou atualize pelo Digisul) para ver o que forma cada número.",
  // nova operação de futuros (e-mail da corretora → OpenFutures)
  "New futures trade": "Nova operação de futuros", "Paste the broker confirmation e-mail": "Cole o e-mail de confirmação da corretora",
  "Confirmation e-mail": "E-mail de confirmação", "Read e-mail": "Ler e-mail", "Copy row": "Copiar linha", "Save and recalculate": "Salvar e recalcular",
  "Recalculating from Digisul…": "Recalculando pelo Digisul…", "Entered in the portal": "Lançadas pelo portal",
  "Date (A) *": "Data (A) *", "Exchange (B) *": "Bolsa (B) *", "Type (C) *": "Tipo (C) *", "Month (D) *": "Mês/Ano (D) *", "Lots (E) *": "Lotes (E) *",
  "Price (F) *": "Valor (F) *", "Broker (G) *": "Corretora (G) *", "Notes (H) *": "Notas (H) *", "Book (I) *": "Book (I) *", "Currency (J) *": "Moeda (J) *",
  "Alloc (K)": "Alloc (K)", "Trade No. (L) *": "Trade No. (L) *", "Price": "Valor", "Notes": "Notas", "Trade No.": "Trade No.", "Alloc": "Alloc",
  "Row for the spreadsheet (A–L):": "Linha para a planilha (A–L):", "New futures or FX trade": "Nova operação de futuros ou câmbio",
  "FX trade (NDF): in the spreadsheet it goes in the Currency Data sheet, not in OpenFutures. The portal keeps it for the FX views to come; also paste the row in Currency Data.":
    "Operação de câmbio (NDF): na planilha vai na aba Currency Data, não na OpenFutures. O portal guarda para as telas de câmbio que virão; cole também a linha na Currency Data.",
  "Save FX trade": "Salvar câmbio", "FX trade saved": "Câmbio salvo", "FX trade removed.": "Câmbio removido.", "Remove the FX trade": "Remover o câmbio",
  "Trade No. already in Currency Data": "Esse Trade No. já está na Currency Data",
  "Fill in date, rate, BRL amount, fixing, maturity, bank and Trade No.": "Preencha data, taxa, valor em R$, fixing, vencimento, banco e Trade No.",
  "Futures entered in the portal": "Futuros lançados pelo portal", "FX entered in the portal": "Câmbio lançado pelo portal",
  "Rate": "Taxa", "Fixing": "Fixing", "Maturity": "Vencimento",
  "trade(s) entered in the portal are not in the sheet": "operação(ões) lançada(s) pelo portal não estão na aba", "and were kept": "e foram mantidas",
  "Add them to the spreadsheet.": "Inclua na planilha.",
  "Upload the full Position spreadsheet once before adding trades in the portal.": "Envie a planilha completa da Position uma vez antes de lançar operações pelo portal.",
  "Date (A)": "Date (A)", "Rate USD/BRL (B)": "Rate USD/BRL (B)", "Equivalent BRL (C)": "Equivalent BRL (C)", "Fixing Date (D)": "Fixing Date (D)",
  "Book (E)": "Book (E)", "Maturity Date (F)": "Maturity Date (F)", "Premio (G)": "Premio (G)", "Bank/Acc (H)": "Bank/Acc (H)", "Fix (I)": "Fix (I)",
  "Notes (J)": "Notes (J)", "Contract (K)": "Contract (K)", "Trade No. (L)": "Trade No. (L)",
  "Row for the Currency Data sheet (A–L):": "Linha para a aba Currency Data (A–L):",
  "Row copied: paste it in the spreadsheet's Currency Data.": "Linha copiada: cole na aba Currency Data da planilha.",
  "FX e-mail read. Check Notes and fill in the Contract.": "Li o e-mail de câmbio. Confira Notes e complete o Contract.",
  "Paste the broker confirmation e-mail and click “Read e-mail”.": "Cole o e-mail de confirmação da corretora e clique em “Ler e-mail”.",
  "Check the fields, fill in Notes, Book and Alloc, and save: the trade joins the futures used by the Digisul update.":
    "Confira os campos, complete Notas, Book e Alloc e salve: a operação entra nos futuros usados pela atualização do Digisul.",
  "Also paste the row in the spreadsheet's OpenFutures (“Copy row”).": "Cole também a linha na aba OpenFutures da planilha (“Copiar linha”).",
  "Not found in the e-mail": "Não achei no e-mail", "All e-mail fields read. Fill in Notes, Book and Alloc.": "Li todos os campos do e-mail. Complete Notas, Book e Alloc.",
  "Row copied: paste it in the spreadsheet's OpenFutures.": "Linha copiada: cole na aba OpenFutures da planilha.",
  "Could not copy — select the row and copy it by hand.": "Não deu para copiar — selecione a linha e copie à mão.",
  "Fill in all the fields marked with *.": "Preencha todos os campos com *.", "Futures trade saved": "Operação de futuros salva",
  "Trade No. already in the futures": "Esse Trade No. já está nos futuros",
  "The same reference can have more than one row (one per allocation).": "A mesma referência pode ter mais de uma linha (uma por alocação).",
  "Remove the futures trade": "Remover a operação de futuros", "Futures trade removed. Recalculating from Digisul…": "Operação removida. Recalculando pelo Digisul…",
  "Upload the full Position spreadsheet once before adding futures in the portal.": "Envie a planilha completa da Position uma vez antes de lançar futuros pelo portal.",
  // contratos atrás de cada número do "por mês da bolsa"
  "Click to see the contracts": "Clique para ver os contratos", "Click a number to see the contracts.": "Clique num número para ver os contratos.",
  "all months": "todos os meses", "No contracts.": "Nenhum contrato.",
  "Purchases to fix minus sales to fix (sales count as negative).": "Compras a fixar menos vendas a fixar (as vendas entram negativas).",
  // Dashboard Purchases
  "Dashboard Purchases": "Dashboard de Compras", "Dashboard Purchases & Domestic Sales": "Dashboard de Compras e Vendas Internas",
  "Purchases and domestic sales: bags by month, suppliers and clients, brokers, average diffs per quality, bags to receive and to deliver, and fixations.":
    "Compras e vendas internas: sacas por mês, fornecedores e clientes, corretores, diferencial médio por qualidade, sacas a receber e a entregar, e fixações.",
  "Purchases Overview": "Visão geral das compras", "Fixations": "Fixações",
  "Open purchase contracts, any issue date": "Contratos de compra em aberto, de qualquer data de emissão",
  "Fix by = First Notice Day (FND) of the exchange month: 7 business days before the month in NY, 4 in London (holidays not counted).":
    "Fixar até = First Notice Day (FND) do mês da bolsa: 7 dias úteis antes do mês em NY, 4 em Londres (sem contar feriados).",
  "Past the FND": "FND vencido", "To receive and to fix": "A receber e a fixar", "Dollar to fix": "Dólar a fixar", "Fixed price": "Preço fixado",
  "bags still to receive in contracts with lots to fix": "sacas ainda a receber em contratos com lotes a fixar",
  "Lots to fix by exchange month": "Lotes a fixar por mês da bolsa", "Ordered by the fixation deadline (FND).": "Em ordem do prazo de fixação (FND).",
  "Ordered by the fixation deadline (FND). ⊞ opens the contracts of the month with their due date.":
    "Em ordem do prazo de fixação (FND). ⊞ abre os contratos do mês com o vencimento de cada um.",
  "Contracts to fix": "Contratos a fixar", "Every open purchase with lots still to fix on the exchange, nearest deadline first.":
    "Todas as compras em aberto com lotes ainda a fixar na bolsa, do prazo mais próximo para o mais longe.",
  "Contracts with the exchange price already fixed, coffee still to receive and no USD/BRL rate in Digisul. Earliest due date first.":
    "Contratos com a bolsa já fixada, café ainda a receber e sem dólar (USD/BRL) no Digisul. Do vencimento mais próximo para o mais longe.",
  "No lots to fix for these filters.": "Nenhum lote a fixar com esses filtros.", "No dollar to fix for these filters.": "Nenhum dólar a fixar com esses filtros.",
  "Digisul data could not be loaded:": "Não foi possível carregar os dados do Digisul:", "Digisul data unavailable.": "Dados do Digisul indisponíveis.",
  "Loading from Digisul…": "Carregando do Digisul…", "none": "nenhum", "Bags to receive": "Sacas a receber", "To receive": "A receber",
  "Supplier / quality / screen": "Fornecedor / qualidade / peneira", "Search contract…": "Buscar contrato…", "Low grade": "Low grade",
  "Balance above the contract": "Saldo acima do contrato", "contract": "contrato", "Contracted": "Contratado", "Over the contract": "Acima do contrato",
  "All delivered, balance left": "Tudo entregue, ainda com saldo",
  "delivered + to deliver is more than the contracted bags. Check in Digisul whether an increase or a delivery was posted by mistake: the balance counts in the physical position.":
    "entregue + a entregar passa das sacas contratadas. Confira no Digisul se um aumento ou uma entrega foi lançado por engano: o saldo entra na posição física.",
  "Purchases by contract issue date. The filters above apply to every view; click a month, a supplier, a quality, a broker or a quality bar to filter the other views; Ctrl+click to pick more than one.":
    "Compras pela data de emissão do contrato. Os filtros acima valem para todas as visualizações; clique num mês, num fornecedor, numa qualidade, num corretor ou numa barra de qualidade para filtrar as outras; Ctrl+clique para escolher mais de um.",
  "Domestic sales by contract issue date. The filters above apply to every view; click a month, a client, a quality, a broker or a quality bar to filter the other views; Ctrl+click to pick more than one.":
    "Vendas internas pela data de emissão do contrato. Os filtros acima valem para todas as visualizações; clique num mês, num cliente, numa qualidade, num corretor ou numa barra de qualidade para filtrar as outras; Ctrl+clique para escolher mais de um.",
  "Purchases by contract issue date. Click a supplier, a quality, a broker or a quality bar to filter the page; Ctrl+click to pick more than one.":
    "Compras pela data de emissão do contrato. Clique num fornecedor, numa qualidade, num corretor ou numa barra de qualidade para filtrar a página; Ctrl+clique para escolher mais de um.",
  "Diffs by screen category (GTLB, MTGB, LG) are not available from Digisul yet: the query brascof_pesq_diferencial_peneira must be created there.":
    "Os diferenciais por categoria de peneira (GTLB, MTGB, LG) ainda não vêm do Digisul: é preciso criar lá a consulta brascof_pesq_diferencial_peneira.",
  "Diff bica": "Diff bica", "Past due date": "Vencimento já passou", "Due ahead": "A vencer", "Accumulated": "Acumulado", "accumulated": "acumulado", "Avg rate": "% média",
  "Top suppliers": "Top fornecedores", "Top brokers": "Top corretores", "Top contracts": "Top contratos", "Top contract": "Maior contrato",
  "Brokerage R$": "Corretagem R$", "Avg brokerage": "Corretagem média", "Brokers unavailable.": "Corretores indisponíveis.",
  "Loading brokers…": "Carregando corretores…", "Loading brokers from Digisul…": "Carregando os corretores do Digisul…",
  "Brokers could not be loaded from Digisul:": "Não foi possível carregar os corretores do Digisul:",
  "Direct (no broker)": "Direto (sem corretor)", "No purchases for these filters.": "Nenhuma compra com esses filtros.",
  "No brokers for these filters.": "Nenhum corretor com esses filtros.",
  "Purchases by month": "Compras por mês", "Avg price Arabica · R$/bag": "Preço médio Arábica · R$/saca",
  "¢/lb · NY · weighted by bags": "¢/lb · NY · ponderado pelas sacas", "London · weighted by bags": "Londres · ponderado pelas sacas",
  "Bags by contract issue month, Arabica and Conilon, with the running total of the period.":
    "Sacas pelo mês de emissão do contrato, Arábica e Conilon, com o acumulado do período.",
  "Bags by contract issue month, Arabica and Conilon, with the running total of the period. Click a month to see only its purchases on the whole page.":
    "Sacas pelo mês de emissão do contrato, Arábica e Conilon, com o acumulado do período. Clique num mês para ver só as compras dele na página inteira.",
  "Purchases by contract issue date. Click a month, a supplier, a quality, a broker or a quality bar to filter the page; Ctrl+click to pick more than one.":
    "Compras pela data de emissão do contrato. Clique num mês, num fornecedor, numa qualidade, num corretor ou numa barra de qualidade para filtrar a página; Ctrl+clique para escolher mais de um.",
  "Show the whole period": "Mostrar o período inteiro",
  "Purchases by contract issue date. Click a supplier, a broker or a quality bar to filter the page; Ctrl+click to pick more than one.":
    "Compras pela data de emissão do contrato. Clique num fornecedor, num corretor ou numa barra de qualidade para filtrar a página; Ctrl+clique para escolher mais de um.",
  "A contract with two brokers counts for both. Brokerage = final value × rate registered in Digisul (estimate).":
    "Contrato com dois corretores conta para os dois. Corretagem = valor final × % cadastrada no Digisul (estimativa).",
  "Only contracts already fully delivered. A contract with two brokers counts for both. Brokerage = final value × rate registered in Digisul (estimate).":
    "Só contratos já entregues por inteiro. Contrato com dois corretores conta para os dois. Corretagem = valor final × % cadastrada no Digisul (estimativa).",
  "Not counted (still to be delivered):": "Fora da conta (ainda a entregar):",
  // Dashboard Purchases, aba Domestic Sales (vendas internas)
  "Domestic Sales": "Vendas internas", "Top clients": "Top clientes", "Client / quality / screen": "Cliente / qualidade / peneira",
  "Domestic sales by month": "Vendas internas por mês", "No domestic sales for these filters.": "Nenhuma venda interna com esses filtros.",
  "Bags per client · month by month": "Sacas por cliente · mês a mês", "Bags sold in each month.": "Sacas vendidas em cada mês.",
  "Domestic sales by contract issue date. Click a month, a client, a quality, a broker or a quality bar to filter the page; Ctrl+click to pick more than one.":
    "Vendas internas pela data de emissão do contrato. Clique num mês, num cliente, numa qualidade, num corretor ou numa barra de qualidade para filtrar a página; Ctrl+clique para escolher mais de um.",
  "Bags by contract issue month, Arabica and Conilon, with the running total of the period. Click a month to see only its sales on the whole page.":
    "Sacas pelo mês de emissão do contrato, Arábica e Conilon, com o acumulado do período. Clique num mês para ver só as vendas dele na página inteira.",
  "The domestic sales history is not available yet: update the Position from Digisul (Update now) to build this tab.":
    "O histórico das vendas internas ainda não está disponível: atualize o Position pelo Digisul (Atualizar agora) para montar esta aba.",
  "Domestic sales brokers are not available from Digisul yet.": "Os corretores das vendas internas ainda não vêm do Digisul.",
  "The largest contracts of the period.": "Os maiores contratos do período.",
  "Bags per supplier · month by month": "Sacas por fornecedor · mês a mês",
  "Running total since the first month of the period.": "Acumulado desde o primeiro mês do período.", "Bags purchased in each month.": "Sacas compradas em cada mês.",
  "Upload the Position again (or update from Digisul) to build this view — it needs every purchase contract.":
    "Envie o Position de novo (ou atualize pelo Digisul) para montar esta visão — ela precisa de todos os contratos de compra.",
  // Dashboard Commercial
  "selected": "selecionados", "Search…": "Buscar…", "Search": "Buscar",
  "The filters above apply to every view. Click a client, any line of To be shipped or a quality bar to filter the other views; Ctrl+click to pick more than one.":
    "Os filtros acima valem para todas as visualizações. Clique num cliente, numa linha do To be shipped ou numa barra de qualidade para filtrar as outras; Ctrl+clique para escolher mais de um.",
  "Dashboard Commercial": "Dashboard Comercial", "Dashboard Sales": "Dashboard de Vendas", "Last contract:": "Último contrato:",
  "Sales Overview": "Visão geral das vendas", "By client": "Por cliente", "First contract:": "Primeiro contrato:",
  "Bags delivered": "Sacas entregues", "Per quality": "Por qualidade", "Quality · screen": "Qualidade · peneira", "Quality description": "Descrição da qualidade", "% of bags": "% das sacas",
  "Bags per quality": "Sacas por qualidade", "Delivered and to be delivered.": "Entregue e a entregar.",
  "To be delivered": "A entregar", "Clear quality": "Limpar qualidade",
  "Every contract with this client, by BC and screen. ⊞/⊟ opens or closes the screens.":
    "Todos os contratos com este cliente, por BC e peneira. ⊞/⊟ abre ou fecha as peneiras.",
  "Pick one client. Click a quality bar or a BC line to filter the numbers; Ctrl+click to pick more than one.":
    "Escolha um cliente. Clique numa barra de qualidade ou numa linha de BC para filtrar os números; Ctrl+clique para escolher mais de um.",
  "⊞ opens the quality and the screen.": "⊞ abre a qualidade e a peneira.", "No contracts for this client.": "Nenhum contrato com este cliente.",
  "Nothing left to ship for this client.": "Nada a embarcar para este cliente.", "No sales yet.": "Nenhuma venda ainda.", "Variety": "Espécie", "Clear filters": "Limpar filtros",
  "Total contracts": "Total de contratos", "Total bags": "Total de sacas", "Avg diff Arabica": "Diff médio Arábica", "Avg diff Conilon": "Diff médio Conilon",
  "Bags to be delivered": "Sacas a entregar", "Bags per client": "Sacas por cliente", "To be shipped": "A embarcar",
  "Avg diff per quality": "Diff médio por qualidade", "Historical diff": "Diff histórico", "By month of the inclusion date.": "Pelo mês da data de inclusão.",
  "Click a client to filter the page.": "Clique num cliente para filtrar a página.",
  "⊞ opens the quality group, the quality and the screen.": "⊞ abre o grupo de qualidade, a qualidade e a peneira.",
  "Simple average of the contract lines; Conilon diffs ÷ 100.":
    "Média simples das linhas de contrato; diferencial do Conilon ÷ 100.",
  "Nothing left to ship for these filters.": "Nada a embarcar com esses filtros.", "No contracts included in this period.": "Nenhum contrato incluído nesse período.",
  "Upload the Position again (or update from Digisul) to build this view — it needs every row of the ExpSales sheet.":
    "Envie a posição de novo (ou atualize pelo Digisul) para montar esta visão — ela usa todas as linhas da aba ExpSales.",
  "Show breakdown": "Mostrar detalhamento", "Hide breakdown": "Ocultar detalhamento", "vs previous": "vs anterior",

  // ---------------------------------------------------------------- Estufados / aguardando embarque
  "Stuffed, pending stock exit ({n})": "Estufado, pendente de saída do estoque ({n})", "Days": "Dias",
  "BL date": "Data do BL", "BL pending": "BL pending", "BL pending (ETD before yesterday)": "BL pending (ETD anterior a ontem)",
  "Full container delivered": "Contêiner cheio entregue", "Pending stock exit": "Pendente de saída do estoque",
  "Loaded over 7 days ago": "Carregado há mais de 7 dias",
  "Export contracts with an estimated loading date before today and bags still without exit from stock in Digisul. From the Digisul API, updated every 2 hours.":
    "Contratos de exportação com Prev. Carga anterior a hoje e saldo ainda sem saída do estoque no Digisul. Vem da API do Digisul, atualizada de 2 em 2 horas.",
  "Stuffed / awaiting shipment ({n})": "Estufado / aguardando embarque ({n})", "Stuffed": "Estufado", "Invoice issued": "NF emitida",
  "Full container": "Contêiner cheio", "ETD": "ETD", "Vessel": "Navio", "Stuffing site": "Local de estufagem", "Terminal": "Terminal",
  "Containers": "Contêineres", "Awaiting shipment": "Aguardando embarque", "Stuffed (full container delivered)": "Estufado (contêiner cheio entregue)",
  "ETD passed, no exit in Digisul": "ETD vencido, sem saída no Digisul", "ETD today": "ETD hoje",
  "Search contract, vessel…": "Buscar contrato, navio…", "Full container date is after the ETD": "A data do contêiner cheio é depois do ETD",
  "Export contracts with bags still to ship in Digisul and a full container delivered or an export invoice issued, by ETD (departure from Brazil). From the Digisul API, updated every 2 hours.":
    "Contratos de exportação com saldo ainda sem saída no Digisul e contêiner cheio entregue ou NF de exportação emitida, pelo ETD (saída do Brasil). Vem da API do Digisul, atualizada de 2 em 2 horas.",

  // ---------------------------------------------------------------- Position pela API do Digisul
  "Spreadsheet": "Planilha", "Digisul API": "API do Digisul", "official": "oficial", "Update now": "Atualizar agora", "Updating…": "Atualizando…",
  "No Digisul update yet": "Nenhuma atualização do Digisul ainda",
  "Click “Update now” to build these views from Digisul. The spreadsheet must have been uploaded once (its formulas and futures are used).":
    "Clique em “Atualizar agora” para montar estas visões a partir do Digisul. A planilha precisa ter sido enviada uma vez (as fórmulas e os futuros dela são usados).",
  "Futures are not in Digisul: when only the futures changed, a file with just the": "Os futuros não estão no Digisul: quando só os futuros mudarem, basta um arquivo apenas com a aba",
  "sheet is enough.": ".",
  "Position of {n}/{n}/{n} updated from Digisul.": "Posição de {n}/{n}/{n} atualizada pelo Digisul.",
  "Position updated from Digisul.": "Posição atualizada pelo Digisul.",
  "Contracts updated from Digisul.": "Contratos atualizados pelo Digisul.",
  "Futures updated: {n} trades. Recalculating from Digisul…": "Futuros atualizados: {n} operações. Recalculando pelo Digisul…",
  "Upload the full Position spreadsheet once before sending only the futures.": "Envie a planilha completa da posição uma vez antes de mandar só os futuros.",
  "Spreadsheet × Digisul API": "Planilha × API do Digisul",
  "Check while both sources run in parallel. Differences come from what changed in Digisul between the spreadsheet extraction and the API update.":
    "Conferência enquanto as duas fontes rodam em paralelo. As diferenças vêm do que mudou no Digisul entre a extração da planilha e a atualização pela API.",
  "No spreadsheet uploaded yet.": "Nenhuma planilha enviada ainda.", "No Digisul update yet — click “Update now”.": "Nenhuma atualização do Digisul ainda — clique em “Atualizar agora”.",
  "The spreadsheet formulas and futures have not been saved yet — upload the full spreadsheet once.":
    "As fórmulas e os futuros da planilha ainda não foram guardados — envie a planilha completa uma vez.",
  "Official source:": "Fonte oficial:", "Official source: Spreadsheet.": "Fonte oficial: Planilha.", "Official source: Digisul API.": "Fonte oficial: API do Digisul.",
  "Make Digisul API the official source": "Tornar a API do Digisul a fonte oficial", "Make Spreadsheet the official source": "Tornar a planilha a fonte oficial",
  "Official Position source": "Fonte oficial da posição", "Use Digisul API": "Usar a API do Digisul", "Use Spreadsheet": "Usar a planilha",
  "Everyone will see the Position from": "Todos verão a posição pela",
  ", updated every {n} hours on business days. Keep uploading the spreadsheet (or just the OpenFutures sheet) when futures change.":
    ", atualizada a cada {n} horas nos dias úteis. Continue enviando a planilha (ou só a aba OpenFutures) quando os futuros mudarem.",
  ". The views will only change when the spreadsheet is uploaded.": ". As visões só mudam quando a planilha for enviada.",
  "The Digisul update is not set up yet: run section 9 of supabase/schema.sql in the Supabase SQL Editor.":
    "A atualização pelo Digisul ainda não está configurada: rode a seção 9 do supabase/schema.sql no SQL Editor do Supabase.",
  "Unable to reach the update service. Please try again.": "Não foi possível falar com o serviço de atualização. Tente novamente.",
  "The update failed ({n}).": "A atualização falhou ({n}).", "The Digisul update is not available in demo mode.": "A atualização pelo Digisul não existe no modo demonstração.",
  "Upload the Position spreadsheet once in the portal: its formulas and futures are needed.":
    "Envie a planilha da posição uma vez no portal: as fórmulas e os futuros dela são necessários.",
  "Only portal administrators and file managers can do this.": "Só administradores e gestores de arquivos do portal podem fazer isso.",
  "Sign in to the BI Portal first.": "Entre no Portal BI primeiro.",
  "New Purchases": "Novas compras", "New Int Sales": "Novas vendas internas", "New Exp Sales": "Novas vendas de exportação",
  "Fix Purchases": "Fixação de compras", "Fix Int Sales": "Fixação de vendas internas", "Fix Exp Sales": "Fixação de vendas de exportação",
  "Guias": "Guias",

  // ---------------------------------------------------------------- Physical Position
  "Physical position by month": "Posição física por mês",
  "Bars: inventory, purchases and sales (export + domestic) of each month. Line: running net physical position.":
    "Barras: estoque, compras e vendas (exportação + mercado interno) de cada mês. Linha: posição física acumulada.",
  "Month": "Mês", "Domestic sales": "Vendas internas", "Net (running)": "Saldo acumulado", "Running position by quality": "Posição acumulada por qualidade",
  "Cumulative balance per month for each quality.": "Saldo acumulado por mês para cada qualidade.", "long": "comprado", "short": "vendido",
  "Including purchases": "Com compras", "Without purchases": "Sem compras",
  "The spreadsheet has no term-month breakdown for Exportable — only the total below. The month-by-month view is in Physical Position.":
    "A planilha não abre Exportable por mês de vencimento — só o total abaixo. A visão mês a mês está em Posição Física.",
  "The spreadsheet has no term-month breakdown for Low Grade — only the total below. The month-by-month view is in Physical Position.":
    "A planilha não abre Low Grade por mês de vencimento — só o total abaixo. A visão mês a mês está em Posição Física.",

  // ---------------------------------------------------------------- Open Contracts
  "Contracts unavailable": "Contratos indisponíveis", "Export sales": "Vendas de exportação",
  "Purchases ({n})": "Compras ({n})", "Export sales ({n})": "Vendas de exportação ({n})", "Domestic sales ({n})": "Vendas internas ({n})",
  "Inventory ({n})": "Estoque ({n})", "Search contract, supplier…": "Buscar contrato, fornecedor…",
  "All species": "Todas as espécies", "All qualities": "Todas as qualidades", "All screens": "Todas as peneiras", "All months": "Todos os meses", "Species": "Espécie",
  "Quality": "Qualidade", "Exchange month": "Mês da bolsa", "Fixation": "Fixação",
  "All contracts": "Todos os contratos", "With lots to fix": "Com lotes a fixar", "Overdue or due within {n} days": "Vencidos ou a vencer em até {n} dias",
  "Due within {n} days": "Vencem em até {n} dias", "Fully fixed": "Totalmente fixados", "To fix": "A fixar", "{n} lots": "{n} lotes",
  "{n} contracts": "{n} contratos", "{n} contract": "{n} contrato", "{n} bags": "{n} sacas", "{n}% of the lots fixed": "{n}% dos lotes fixados",
  "No lots in these contracts": "Sem lotes nestes contratos", "Past first notice day": "Passou do primeiro aviso",
  "{n} lots to fix": "{n} lotes a fixar", "Due in {n}–{n} days": "Vencem em {n}–{n} dias",
  "Fix by = estimated first notice day of the exchange month: NY 7 and London 4 business days before the first business day of the month (holidays not counted). Counts are for the filters above.":
    "Prazo = primeiro dia de aviso (FND) estimado do mês da bolsa: NY 7 e Londres 4 dias úteis antes do 1º dia útil do mês (feriados não considerados). Os números seguem os filtros acima.",
  "Upload the Position again to see the fixation indicators and alerts.": "Envie a posição de novo para ver os indicadores e alertas de fixação.",
  "Fixation alert:": "Alerta de fixação:",
  "{n} contract ({n} lots) past the first notice day": "{n} contrato ({n} lotes) após o primeiro dia de aviso",
  "{n} contracts ({n} lots) past the first notice day": "{n} contratos ({n} lotes) após o primeiro dia de aviso",
  "{n} contract ({n} lots) due within {n} days": "{n} contrato ({n} lotes) vence em até {n} dias",
  "{n} contracts ({n} lots) due within {n} days": "{n} contratos ({n} lotes) vencem em até {n} dias",
  "{n} in purchases": "{n} em compras", "{n} in export sales": "{n} em vendas de exportação", "{n} in domestic sales": "{n} em vendas internas",
  "contracts": "contratos", "lots": "lotes", "bags to deliver": "sacas a entregar", "bags to ship": "sacas a embarcar", "bags bags": "sacas",
  "All lots in stock.": "Todos os lotes em estoque.",
  "Open contracts only (to deliver/ship, to fix or to pay/receive).": "Só contratos em aberto (a entregar/embarcar, a fixar ou a pagar/receber).",
  "No contracts match these filters.": "Nenhum contrato com esses filtros.",
  "Contract": "Contrato", "Supplier": "Fornecedor", "Bags": "Sacas", "To deliver": "A entregar", "Delivery": "Entrega", "Exchange": "Bolsa",
  "Diff": "Diferencial", "Fixed by": "Quem fixa", "Lots": "Lotes", "Lots fixed": "Lotes fixados", "Lots to fix": "Lotes a fixar",
  "Fix by (FND)": "Prazo (FND)", "Price R$/bag": "Preço R$/saca", "To pay R$": "A pagar R$", "Certificate": "Certificado",
  "Importer": "Importador", "To ship": "A embarcar", "Est. loading": "Prev. carga", "Shipment": "Embarque", "Final price": "Preço final",
  "Unit": "Unidade", "Incoterm": "Incoterm", "Client": "Cliente", "Est. shipment": "Prev. embarque", "To receive R$": "A receber R$",
  "Lot": "Lote", "Cup": "Bebida", "Screen": "Peneira", "Crop": "Safra", "Warehouse": "Armazém", "Entry": "Entrada", "Cost R$/bag": "Custo R$/saca",
  "Brascof": "Brascof", "today": "hoje", "in {n} d": "em {n} d", "{n} d overdue": "{n} d de atraso",
  "Lots to fix: {s}": "Lotes a fixar: {s}", "Fixation alert": "Alerta de fixação",

  // ---------------------------------------------------------------- Export Sales / Purchases
  "NY (Arabica)": "NY (Arábica)", "London (Robusta)": "Londres (Robusta)", "All clients": "Todos os clientes", "All suppliers": "Todos os fornecedores",
  "Shipped": "Embarcado", "Revenue": "Receita", "Avg final price": "Preço final médio", "Sale diff": "Diferencial de venda",
  "Purchased": "Comprado", "Value R$": "Valor R$", "Avg price": "Preço médio", "Purch diff": "Diferencial de compra",
  "PY: {n}": "Ant.: {n}", "PY": "Ant.", "PY:": "Ant.:", "YOY": "Var.", "Volume": "Volume", "Δ PY": "Δ ant.", "Δ": "Δ",
  "select an exchange": "escolha uma bolsa", "exchange unit": "unidade da bolsa", "Shipped by month": "Embarcado por mês", "Purchased by month": "Comprado por mês",
  "Realized sales: month of the bill of lading (BL); crop from the contract. Crop year July to June.":
    "Vendas realizadas: mês do conhecimento de embarque (BL); safra do contrato. Ano-safra de julho a junho.",
  "Purchases by contract date (issue month); crop from the contract. Crop year July to June.":
    "Compras pela data do contrato (mês de emissão); safra do contrato. Ano-safra de julho a junho.",
  "Report by client": "Por cliente", "Report by quality": "Por qualidade", "Report by quality group": "Por grupo de qualidade",
  "Report by supplier": "Por fornecedor", "Report by type": "Por modalidade", "Quality group": "Grupo de qualidade", "%": "%",
  "No data for these filters.": "Sem dados para esses filtros.", "full crop": "safra completa",
  "same period, before the crop year": "mesmo período, antes do ano-safra", "Compared with {n}/{n}": "Comparado com {n}/{n}",
  "Earlier": "Antes", "Later": "Depois", "(no client)": "(sem cliente)",
  "Upload the Position again to see the screens — the data on the portal was saved before screens were read from the spreadsheet.":
    "Envie a posição de novo para ver as peneiras — os dados do portal foram gravados antes de as peneiras serem lidas da planilha.",
  "Open balance to ship only": "Só saldo a embarcar", "To ship": "A embarcar", "Est. value": "Valor estimado",
  "Balance still to ship · by estimated loading month": "Saldo ainda a embarcar · por mês de previsão de carga",
  "Upload the Position again to see the open balance to ship.": "Envie a posição de novo para ver o saldo a embarcar.",
  "To ship by month": "A embarcar por mês", "Share of the open balance to ship.": "Participação no saldo a embarcar.",
  "Open balance (Saldo) by estimated loading month (Prev. Carga, or the shipment month when there is no estimate); crop from the contract. Value estimated at the final price.":
    "Saldo a embarcar por mês de previsão de carga (Prev. Carga, ou o mês de embarque quando não há previsão); safra do contrato. Valor estimado pelo preço final.",
  "No date": "Sem data", "Contracts": "Contratos",
  "{n} contracts ({n} bags) still without a final price — pending fixation.": "{n} contratos ({n} sacas) ainda sem preço final — pendentes de fixação.",
  "{n} contract ({n} bags) still without a final price — pending fixation.": "{n} contrato ({n} sacas) ainda sem preço final — pendente de fixação.",
  "Value and average price consider only priced contracts.": "Valor e preço médio consideram só os contratos com preço.",
  "Search contract…": "Buscar contrato…", "Quality / screen": "Qualidade / peneira", "Report by quality / screen": "Por qualidade / peneira",
  "% of total": "% do total", "% of quality": "% da qualidade", "Revenue R$": "Receita R$", "Revenue R$ · PTAX D-1": "Receita R$ · PTAX D-1",
  "Avg PTAX": "PTAX média",
  "Revenue R$ = revenue US$ × PTAX (buy) of the business day before each BL. Average PTAX: {n}.":
    "Receita R$ = receita US$ × PTAX de compra do dia útil anterior a cada BL. PTAX média: {n}.",
  "Revenue R$ = revenue US$ × PTAX (buy) of the business day before each BL. Average PTAX: —.":
    "Receita R$ = receita US$ × PTAX de compra do dia útil anterior a cada BL. PTAX média: —.",
  "{n} shipments without PTAX — upload the Position again.": "{n} embarques sem PTAX — envie a posição de novo.",
  "{n} shipments without PTAX.": "{n} embarques sem PTAX.",
  "PTAX could not be loaded from the Central Bank — revenue in R$ will be missing for this upload.":
    "Não foi possível buscar a PTAX no Banco Central — a receita em R$ ficará sem valor neste envio.",
  "Upload the Position again to build this view (it needs the full contract history).":
    "Envie a posição de novo para montar esta visão (ela precisa do histórico completo de contratos).",
  "Jul": "Jul", "Aug": "Ago", "Sep": "Set", "Oct": "Out", "Nov": "Nov", "Dec": "Dez", "Jan": "Jan", "Feb": "Fev", "Mar": "Mar",
  "Apr": "Abr", "May": "Mai", "Jun": "Jun",

  // ---------------------------------------------------------------- Posição física (matriz por padrão)
  "ACCUMULATED NET POSITION BY STANDARD – 60 KG BAGS": "POSIÇÃO LÍQUIDA ACUMULADA POR PADRÃO – SACAS DE 60 KG",
  "− 1 month": "− 1 mês", "+ 1 month": "+ 1 mês", "Species": "Espécie", "From month": "Mês inicial", "To month": "Mês final",
  "Upload the Position again to see Conilon by standard.": "Envie a posição de novo para ver o Conilon por padrão.",
  "No data by standard in this Position.": "Esta posição não tem dados por padrão.",
  "Conilon is calculated by the portal from the base sheets (the spreadsheet only builds this matrix for Arabica): purchase breakage goes to BC16, inventory in 60 kg bags, sales by EOM Ship.":
    "O Conilon é calculado pelo portal a partir das abas base (a planilha só monta esta matriz para a Arábica): a quebra das compras vai para o BC16, o estoque em sacas de 60 kg e as vendas pelo EOM Ship.",
  "Inventory, purchases and sales (export + domestic) of each month, and the running net physical position.":
    "Estoque, compras e vendas (exportação + internas) de cada mês, e a posição física líquida acumulada.",
  "Domestic Sales": "Vendas Internas", "MONTH": "MÊS", "Expand": "Expandir", "Collapse": "Recolher", "Components": "Componentes",
  "Upload the Position again to choose the components — this data was saved before they were read separately.":
    "Envie a posição de novo para escolher os componentes — estes dados foram gravados antes de serem lidos separadamente.",

  // ---------------------------------------------------------------- Diferenciais médios das exportações
  "Avg diff": "Diferencial médio", "Inclusion date": "Data de inclusão", "EOM Ship": "EOM Ship", "From": "De", "To": "Até",
  "All EOM Ship": "Todos os EOM Ship", "Qualities": "Qualidades", "Quality groups": "Grupos de qualidade",
  "Months counted by inclusion date.": "Meses contados pela data de inclusão.", "Months counted by EOM Ship.": "Meses contados pelo EOM Ship.",
  "Average weighted by bags; Conilon diffs ÷ 100.": "Média ponderada pelas sacas; diferenciais de Conilon ÷ 100.",
  "{n} rows without a diff left out.": "{n} linhas sem diferencial ficaram de fora.",
  "{n} rows without a date left out.": "{n} linhas sem data ficaram de fora.",
  "Avg diff by month": "Diferencial médio por mês", "Line: average sale diff. Bars: bags.": "Linha: diferencial médio de venda. Barras: sacas.",
  "Avg diff by quality and month": "Diferencial médio por qualidade e mês",
  "Avg diff by quality group and month": "Diferencial médio por grupo de qualidade e mês",
  "Each cell: average diff and, below, the bags. Hover a cell for the exact volume.":
    "Cada célula: diferencial médio e, embaixo, as sacas. Passe o mouse para ver o volume exato.",
  "Export sale diffs unavailable": "Diferenciais de exportação indisponíveis", "Average diff by month": "Diferencial médio por mês",
  "Upload the Position again to build this view — it needs the inclusion date and the EOM Ship from the spreadsheet.":
    "Envie a posição de novo para montar esta visão — ela precisa da data de inclusão e do EOM Ship da planilha.",

  // ---------------------------------------------------------------- Commercial Control (TV) e API do Payments
  "Brascof · TV Dashboard": "Brascof · Painel TV", "Commercial Control": "Controle Comercial", "Due/Loading from": "Vencimento/Carga de",
  "to": "até", "Today": "Hoje", "This week": "Esta semana", "Supplier:": "Fornecedor:", "Search...": "Buscar...",
  "Show all for this supplier": "Ver tudo deste fornecedor", "Broker:": "Corretor:", "All ▾": "Todos ▾", "💾 Save image": "💾 Salvar imagem",
  "Next refresh in": "Próxima atualização em", "📄 Coffee Contracts — due": "📄 Contratos de Café — vencimento",
  "🚢 Exports — estimated loading": "🚢 Exportação — previsão de carga", "Loading...": "Carregando...", "Due date": "Vencimento",
  "Branch": "Filial", "Price/Bag": "Preço/saca", "Delivered": "Entregue", "Est. Loading": "Prev. carga", "BL Date": "Data BL",
  "Total purchases:": "Total compras:", "Total sales:": "Total vendas:", "No contracts due in this period.": "Nenhum contrato vencendo neste período.",
  "No exports scheduled in this period.": "Nenhuma exportação prevista neste período.", "No brokers in this period": "Nenhum corretor neste período",
  "No broker": "Sem corretor", "{n} selected": "{n} selecionados", "Generating...": "Gerando...", "Error fetching data": "Erro ao buscar dados",
  "Paid: R$ {n}": "Pago: R$ {n}", "Outstanding: R$ {n}": "Falta: R$ {n}",
  "Sign in to the BI Portal to view this page.": "Entre no Portal BI para ver esta página.",
  "Your session has expired. Please reload the BI Portal.": "Sua sessão expirou. Recarregue o Portal BI.",
  "You do not have access to this report.": "Você não tem acesso a este relatório.",
  "Unable to check your access right now. Please try again.": "Não foi possível verificar seu acesso agora. Tente novamente.",
  "on {n}/{n}/{n}": "em {n}/{n}/{n}", "between {n}/{n}/{n} and {n}/{n}/{n}": "entre {n}/{n}/{n} e {n}/{n}/{n}",

  // ---------------------------------------------------------------- Certificados (C.A.F.E. Practices)
  "Certificates": "Certificados", "C.A.F.E. Practices (CP)": "C.A.F.E. Practices (CP)",
  "Long/short position of the CP certificate by month, with the certified purchases and export sales, contract by contract.":
    "Posição long/short do certificado CP por mês, com as compras e as vendas de exportação certificadas, contrato a contrato.",
  "Loading certificate…": "Carregando certificado…", "Unknown certificate page": "Página de certificado desconhecida",
  "Certificate data is not available": "Dados do certificado indisponíveis", "No Digisul data yet": "Ainda não há dados do Digisul",
  "The purchases and export sales come from the Digisul update, every 2 hours on business days.":
    "As compras e as vendas de exportação vêm da atualização do Digisul, de 2 em 2 horas nos dias úteis.",
  "The purchases and export sales come from the Digisul update, every 2 hours on business days. Click “Update now” to load them.":
    "As compras e as vendas de exportação vêm da atualização do Digisul, de 2 em 2 horas nos dias úteis. Clique em “Atualizar agora” para carregá-las.",
  "Digisul data updated": "Dados do Digisul atualizados", "· contracts starting": "· contratos a partir de", "Fetch Digisul now": "Buscar no Digisul agora", "Include contract": "Incluir contrato",
  "Included or excluded manually but no longer found in Digisul:": "Incluídos ou excluídos manualmente, mas que não estão mais no Digisul:",
  "Sold (export)": "Vendido (exportação)", "Balance today": "Saldo hoje", "Final balance": "Saldo final", "Lowest balance ahead": "Menor saldo à frente",
  "up to": "até", "after": "depois de", "in": "em",
  "Long / short by month": "Long / short por mês",
  "Purchases by due month": "Compras pelo mês de vencimento", "rule": "regra",
  "Export without the certificate in Digisul, counted by the client or quality description":
    "Exportação sem o certificado no Digisul, contada pelo cliente ou pela descrição da qualidade",
  "export sales by shipment month": "vendas de exportação pelo mês de embarque",
  "running balance. Click a month to see its contracts.": "saldo acumulado. Clique em um mês para ver os contratos dele.",
  "Show all months": "Mostrar todos os meses", "Running balance": "Saldo acumulado", "Current month": "Mês atual",
  "Start of month": "Início do mês", "End of month": "Fim do mês", "To buy in the month": "Comprar no mês",
  "Click to see the contracts": "Clique para ver os contratos", "all months": "todos os meses", "From BRC": "De compras BRC",
  "Leftover of the BRC purchases in the history spreadsheet that were due before the control started": "Sobra das compras BRC da planilha de histórico que venceram antes do início do controle",
  "What is left from the previous month (the first month starts with the opening stock). Negative = already short": "O que sobrou do mês anterior (o primeiro mês começa com o estoque inicial). Negativo = já está faltando",
  "CP purchases due in the month": "Compras CP que vencem no mês", "CP export sales shipped in the month": "Vendas de exportação CP embarcadas no mês",
  "Start of month + purchases − sales. Negative = bags short up to this month": "Início do mês + compras − vendas. Negativo = sacas faltando até este mês",
  "Bags that this month adds to the shortfall: buy them to cover its shipments": "Sacas que este mês acrescenta à falta: compre para cobrir os embarques dele",
  "Each month starts with what is left from the previous one, adds the purchases (by due month) and takes out the export sales (by shipment month). A negative end means bags short; “To buy in the month” is only the new shortfall of that month. Click a month to see the total to buy up to it, or a number to see its contracts.": "Cada mês começa com o que sobrou do anterior, soma as compras (pelo mês de vencimento) e tira as vendas de exportação (pelo mês de embarque). Fim negativo = sacas faltando; “Comprar no mês” é só a falta nova daquele mês. Clique num mês para ver o total a comprar até ele, ou num número para ver os contratos.",
  "No CP contracts yet.": "Ainda não há contratos CP.", "Search contract, supplier, client…": "Buscar contrato, fornecedor, cliente…",
  "Source": "Origem", "Digisul + manual": "Digisul + manual", "Digisul only": "Só Digisul", "Included manually": "Incluídos manualmente",
  "Excluded ({n})": "Excluídos ({n})", "Excluded": "Excluído", "Client (alert)": "Cliente (alerta)", "B/L date": "Data do B/L",
  "Client contract": "Contrato do cliente", "Stuffing date": "Data de estufagem", "Date fix": "Data da fixação", "Final client (alert)": "Cliente final (alerta)",
  "Price fixed": "Preço fixado", "Fixation option": "Opção de fixação",
  "Value US$": "Valor US$", "Alert": "Alerta", "Restore": "Restaurar", "Remove": "Remover", "Exclude": "Excluir",
  "Exclude contract": "Excluir contrato", "Restore contract": "Restaurar contrato", "Remove manual inclusion": "Remover inclusão manual",
  "Remove this contract from the CP position? Digisul still shows the certificate; only the portal changes.":
    "Tirar este contrato da posição CP? O Digisul continua mostrando o certificado; só o portal muda.",
  "Count this contract in the CP position again, as in Digisul?": "Voltar a contar este contrato na posição CP, como no Digisul?",
  "Remove this contract from the CP position?": "Tirar este contrato da posição CP?",
  "Contract excluded from the CP position.": "Contrato excluído da posição CP.", "Contract restored.": "Contrato restaurado.",
  // histórico da planilha de controle
  "History ({n})": "Histórico ({n})", "Opening stock": "Saldo inicial", "end of": "fim de", "excl.": "sem",
  "Leftover of the purchases in the history spreadsheet due before the control starts":
    "Sobra das compras da planilha de histórico vencidas antes do início do controle",
  "The opening stock comes from the history spreadsheet: run section 13 of supabase/schema.sql in the Supabase SQL Editor, then import it in the History tab.":
    "O saldo inicial vem da planilha de histórico: rode a seção 13 do supabase/schema.sql no SQL Editor do Supabase e depois importe a planilha na aba Histórico.",
  "No history imported yet, so the position starts at zero. Import the control spreadsheet in the History tab.":
    "Ainda não há histórico importado, então a posição começa do zero. Importe a planilha de controle na aba Histórico.",
  "Search contract, producer, export…": "Buscar contrato, produtor, exportação…", "Import spreadsheet": "Importar planilha",
  "No history imported": "Nenhum histórico importado",
  "Import the Controle CAFE Pratices spreadsheet (CONTROLE sheet): each BRC purchase, the exports it went to and the leftover.":
    "Importe a planilha Controle CAFE Pratices (aba CONTROLE): cada compra BRC, as exportações para onde ela foi e a sobra.",
  "Spreadsheet imported": "Planilha importada",
  "The leftover of the purchases due before the control starts is the opening stock; later purchases come from Digisul in their due month.":
    "A sobra das compras vencidas antes do início do controle é o saldo inicial; as compras seguintes vêm do Digisul, no mês do vencimento.",
  "By producer": "Por produtor", "Producer": "Produtor", "Used": "Usado", "used": "usadas", "Leftover due": "Sobra vencida",
  "Not due yet": "A vencer", "Over limit": "Acima do limite", "leftover": "de sobra", "Leftover": "Sobra",
  "Over the volume we can use: the leftover is not counted": "Acima do volume que podemos usar: a sobra não conta",
  "BRC contract": "Contrato BRC", "CP ID": "ID CP", "Farm": "Fazenda", "Exports": "Exportações",
  "Not found in Digisul": "Não encontrado no Digisul", "No contracts match the search.": "Nenhum contrato para essa busca.",
  "Import CP history": "Importar histórico CP", "Read and import": "Ler e importar",
  "Choose the Controle CAFE Pratices spreadsheet (.xlsx). The CONTROLE sheet is read in your browser: each BRC purchase, the exports it went to and the leftover.":
    "Escolha a planilha Controle CAFE Pratices (.xlsx). A aba CONTROLE é lida no seu navegador: cada compra BRC, as exportações para onde ela foi e a sobra.",
  "It replaces the {n} contracts imported before. Purchases added on the portal stay.":
    "Ela substitui os {n} contratos importados antes. As compras incluídas pelo portal ficam.",
  "Shipment links made on the portal to spreadsheet contracts are removed with them. You only need to import once: after that, edit the history here.":
    "Os vínculos de embarque feitos pelo portal nos contratos da planilha saem junto. A importação só precisa ser feita uma vez: depois, edite o histórico aqui.",
  // histórico editado pelo portal
  "From BRC": "Das compras BRC", "Link": "Vincular", "Which BRC purchases this export came from": "De quais compras BRC saiu esta exportação",
  "Add purchase": "Incluir compra", "Edit purchase": "Editar compra",
  "To edit the history and link shipments here, run section 14 of supabase/schema.sql in the Supabase SQL Editor.":
    "Para editar o histórico e vincular embarques aqui, rode a seção 14 do supabase/schema.sql no SQL Editor do Supabase.",
  "To say which purchases an export came from, use “Link” on the export in the Export sales tab.":
    "Para dizer de quais compras saiu uma exportação, use “Vincular” na exportação, na aba Vendas de exportação.",
  "Purchase with the certificate in Digisul, due from the start of the control": "Compra com o certificado no Digisul, com vencimento a partir do início do controle",
  "Spreadsheet": "Planilha", "edited": "editada",
  "Changes are recorded with your name.": "As alterações ficam registradas com o seu nome.",
  "A BRC purchase with the C.A.F.E. Practices certificate that is not in the history. Purchases due from the start of the control already come from Digisul.":
    "Uma compra BRC com o certificado C.A.F.E. Practices que não está no histórico. As compras com vencimento a partir do início do controle já vêm do Digisul.",
  "BRC contract *": "Contrato BRC *", "Producer *": "Produtor *", "Bags *": "Sacas *", "Used before the portal": "Usado antes do portal", "Due date *": "Vencimento *",
  "Fill in the contract, producer and due date.": "Preencha o contrato, o produtor e o vencimento.",
  "Bags must be greater than zero.": "As sacas precisam ser maiores que zero.",
  "Used must be between zero and the contract bags.": "O usado precisa ficar entre zero e as sacas do contrato.",
  "Purchase updated.": "Compra atualizada.", "Purchase added to the history.": "Compra incluída no histórico.",
  "Remove purchase": "Remover compra", "Remove this purchase from the CP history?": "Tirar esta compra do histórico CP?",
  "Remove this purchase from the CP history? Its shipment links are removed too.": "Tirar esta compra do histórico CP? Os vínculos de embarque dela saem junto.",
  "Purchase removed from the history.": "Compra removida do histórico.",
  "Link shipment to BRC purchases": "Vincular embarque às compras BRC",
  "Type how many bags of this export come from each BRC purchase. The leftover of each purchase updates when you save.":
    "Digite quantas sacas desta exportação saem de cada compra BRC. A sobra de cada compra se atualiza ao salvar.",
  "Already in the spreadsheet": "Já na planilha", "Search contract or producer…": "Buscar contrato ou produtor…",
  "Available": "Disponível", "Bags from it": "Sacas dela", "No purchase with leftover in the history.": "Nenhuma compra com sobra no histórico.",
  "To buy": "A comprar", "to cover up to": "para cobrir até", "covered up to": "coberto até",
  "no shortfall ahead": "sem falta à frente", "in the month": "no mês",
  "in stock, after the links": "em estoque, já sem os vínculos", "Missing": "Faltam", "Complete": "Completo",
  "Export to Excel": "Exportar para Excel", "Download the history, links, producers and monthly position": "Baixar o histórico, os vínculos, os produtores e a posição por mês",
  "Shipment months": "Meses de embarque", "Download the selected months as an image, in English": "Baixar os meses marcados como imagem, em inglês",
  "Save image": "Salvar imagem", "Download the indicators and the long / short table as an image, in English": "Baixar os indicadores e a tabela long / short como imagem, em inglês",
  "BRC purchases used by the export": "Compras BRC usadas na exportação", "Bags used": "Sacas usadas", "Linked in the portal": "Vinculado pelo portal",
  "Long / short": "Long / short", "By producer ({n})": "Por produtor ({n})", "Clear month": "Limpar mês", "Unlink": "Desvincular", "Unlink export": "Desvincular exportação",
  "Purchases by due month · export sales by shipment month · running balance. Click a month to see what to buy up to it.": "Compras pelo mês de vencimento · vendas de exportação pelo mês de embarque · saldo acumulado. Clique num mês para ver quanto comprar até ele.",
  "Open the purchases of this month": "Abrir as compras deste mês", "Open the export sales of this month": "Abrir as vendas de exportação deste mês",
  "Click a producer to see the purchases in the History tab.": "Clique num produtor para ver as compras na aba Histórico.",
  "Import the control spreadsheet in the History tab.": "Importe a planilha de controle na aba Histórico.",
  "Search an export (BRAS) to see which BRC purchases it came from. To link one, use “Link” on the export in the Export sales tab.": "Pesquise uma exportação (BRAS) para ver de quais compras BRC ela saiu. Para vincular, use “Vincular” na exportação, na aba Vendas de exportação.",
  "Remove this link: the bags go back to the leftover of the purchase": "Tirar este vínculo: as sacas voltam para a sobra da compra",
  "Remove this link? The bags go back to the leftover of the purchase.": "Tirar este vínculo? As sacas voltam para a sobra da compra.",
  "Link removed: the bags are back in the leftover.": "Vínculo removido: as sacas voltaram para a sobra.",
  "The link was not removed in the database: your user may not have permission to edit the history. The bags did not go back.": "O vínculo não foi removido no banco: seu usuário pode não ter permissão para editar o histórico. As sacas não voltaram.",
  "Selected": "Selecionados", "({n} of {n})": "({n} de {n})", "Due date = coffee payment date. Click a producer to see its BRC purchases; tick the ones to add up in “Selected”.": "Vencimento = data de pagamento do café. Clique num produtor para ver as compras BRC dele; marque os que entram na soma “Selecionados”.",
  "Reason": "Motivo", "e.g. rejected by the client": "ex.: rejeitado pelo cliente", "Contract excluded from CP.": "Contrato excluído do CP.",
  "Remove this contract from CP? Digisul still shows it; only the portal changes. Its BRC links stay until you unlink them.": "Tirar este contrato do CP? O Digisul continua mostrando; só o portal muda. Os vínculos com compras BRC ficam até você desvincular.",
  "CP exports ({n})": "Exportações CP ({n})", "All CP exports": "Todas as exportações CP", "In the position": "Na posição",
  "By BRC purchase ({n})": "Por compra BRC ({n})", "By BRC purchase": "Por compra BRC", "All BRC purchases": "Todas as compras BRC", "All producers": "Todos os produtores",
  "Links by date": "Vínculos por data", "Download Excel": "Baixar Excel", "Choose a date.": "Escolha uma data.",
  "Recent dates with links (click to choose)": "Datas recentes com vínculos (clique para escolher)", "No links made in the portal yet.": "Nenhum vínculo feito pelo portal ainda.",
  "Links made in the portal on the date, in the control spreadsheet layout: one row per BRC purchase, one column per export, bags where they meet.": "Vínculos feitos pelo portal na data, no formato da planilha de controle: uma linha por compra BRC, uma coluna por exportação e as sacas no cruzamento.",
  "Excel of the links made in the portal on a date, one row per BRC purchase and one column per export": "Excel dos vínculos feitos pelo portal numa data, uma linha por compra BRC e uma coluna por exportação",
  "Fully used": "Totalmente usadas", "Used more than the contract": "Usadas acima do contrato", "Not used yet": "Ainda não usadas",
  "Search BRC, producer or BRAS…": "Buscar BRC, produtor ou BRAS…", "BRC purchase": "compra BRC", "BRC purchases": "compras BRC",
  "used in exports": "usadas em exportações", "Used in exports": "Usado em exportações", "Not used in any export yet.": "Ainda não usada em nenhuma exportação.",
  "Used before the portal (no export in the spreadsheet)": "Usado antes do portal (sem exportação na planilha)",
  "No BRC purchases match these filters.": "Nenhuma compra BRC com esses filtros.", "No BRC purchases yet": "Nenhuma compra BRC ainda",
  "More bags used than the contract": "Mais sacas usadas que o contrato", "BRC bags": "Sacas BRC", "Bags used": "Sacas usadas",
  "Download this list: one row per BRC purchase and one per export it went to": "Baixar esta lista: uma linha por compra BRC e uma por exportação para onde foi",
  "Missing BRC purchase": "Faltando compra BRC", "from BRC purchases": "das compras BRC", "missing": "faltando", "{n} over": "{n} a mais",
  "Search BRAS, client or BRC purchase…": "Buscar BRAS, cliente ou compra BRC…", "Search BRC contract or producer…": "Buscar contrato BRC ou produtor…",
  "More bags linked than the export": "Mais sacas vinculadas que a exportação", "No exports match these filters.": "Nenhuma exportação com esses filtros.",
  "No purchases match these filters.": "Nenhuma compra com esses filtros.", "Shipment month": "Mês de embarque", "Filter": "Filtro",
  "Before the control": "Antes do controle", "No BRC purchase linked yet.": "Nenhuma compra BRC vinculada ainda.",
  "No BRC purchase linked yet. Use “Link” to choose the purchases.": "Nenhuma compra BRC vinculada ainda. Use “Vincular” para escolher as compras.",
  "Shipped before the control started: not in the position; the bags it uses come out of the opening stock": "Embarcada antes do início do controle: não entra na posição; as sacas que usa saem do saldo inicial",
  "Shipped before the control started: the bags come out of the opening stock": "Embarcada antes do início do controle: as sacas saem do saldo inicial",
  "Due from": "Vencimento de", "Due to": "Vencimento até", "First": "Primeiro", "Last": "Último", "All due dates": "Todos os vencimentos",
  "Expand all": "Abrir todos", "Collapse all": "Fechar todos", "Used in exports": "Usado nas exportações", "No purchases due in this period.": "Nenhuma compra vence neste período.",
  "Due date = coffee payment date. Click a producer to see its BRC purchases.": "Vencimento = data de pagamento do café. Clique num produtor para ver as compras BRC dele.",
  "Unable to load the image generator. Check your connection.": "Não foi possível carregar o gerador de imagem. Verifique sua conexão.",
  "Chart unavailable. Check your connection.": "Gráfico indisponível. Verifique sua conexão.",
  "History": "Histórico", "Links": "Vínculos", "Due": "Vencida", "Yes": "Sim", "Linked by": "Lançado por", "Date": "Data", "Portal": "Portal",
  "With leftover": "Com sobra", "Available today": "Disponível hoje",
  "In the opening stock": "No saldo inicial", "Balance today:": "Saldo hoje:",
  "Exports already shipped but not linked, or links to exports still to ship":
    "Exportações já embarcadas sem vínculo, ou vínculos de exportações que ainda vão embarcar",
  "Use": "Usar", "Use bags of this leftover in an export": "Usar sacas desta sobra numa exportação",
  "Use leftover in an export": "Usar sobra numa exportação", "{n} bags left": "{n} sacas de sobra",
  "Choose the export these bags go to. An export that is not in the CP position yet is included with the bags you link.":
    "Escolha a exportação para onde vão estas sacas. Uma exportação que ainda não está na posição CP entra com as sacas vinculadas.",
  "No export with bags still without a BRC purchase.": "Nenhuma exportação com sacas ainda sem compra BRC.",
  "Without BRC": "Sem compra BRC", "Not in CP": "Fora do CP",
  "Not in the position yet: it is included with the bags you link": "Ainda fora da posição: entra com as sacas vinculadas",
  "Choose an export from the list.": "Escolha uma exportação da lista.",
  "Only {n} bags left in this purchase.": "Esta compra só tem {n} sacas de sobra.",
  "This export has only {n} bags without a BRC purchase.": "Esta exportação só tem {n} sacas sem compra BRC.",
  "Shipment links saved and export included in CP.": "Vínculos salvos e exportação incluída no CP.",
  "Shipment links saved.": "Vínculos do embarque salvos.", "Shipment links removed.": "Vínculos do embarque removidos.",
  "Linked": "Vinculado", "of": "de", "More than the export": "Mais que a exportação", "Save links": "Salvar vínculos",
  "Bags cannot be negative.": "As sacas não podem ser negativas.",
  "The links add up to more than the {n} bags of the export.": "Os vínculos somam mais que as {n} sacas da exportação.",
  "Editing the certificate history is not set up yet: run section 14 of supabase/schema.sql in the Supabase SQL Editor.":
    "A edição do histórico de certificados ainda não foi instalada: rode a seção 14 do supabase/schema.sql no SQL Editor do Supabase.",
  "History imported: {n} purchase contracts.": "Histórico importado: {n} contratos de compra.",
  "Sheet CONTROLE not found. Is this the C.A.F.E. Practices control spreadsheet?": "Aba CONTROLE não encontrada. Esta é a planilha de controle do C.A.F.E. Practices?",
  "No BRC purchase contract found in the CONTROLE sheet.": "Nenhum contrato de compra BRC na aba CONTROLE.",
  "The certificate history is not set up yet: run section 13 of supabase/schema.sql in the Supabase SQL Editor.":
    "O histórico de certificados ainda não foi instalado: rode a seção 13 do supabase/schema.sql no SQL Editor do Supabase.",
  "Contract removed from the CP position.": "Contrato retirado da posição CP.", "Contract included in the CP position.": "Contrato incluído na posição CP.",
  "Certificate data updated from Digisul.": "Dados do certificado atualizados pelo Digisul.",
  "Include contract in CP": "Incluir contrato no CP", "Include": "Incluir",
  "For contracts that received the C.A.F.E. Practices certificate after they were closed, when Digisul no longer allows the change. Only the portal changes; the inclusion is recorded with your name.":
    "Para contratos que receberam o certificado C.A.F.E. Practices depois de encerrados, quando o Digisul não deixa mais alterar. Só o portal muda; a inclusão fica registrada com o seu nome.",
  "Type at least 2 characters of the contract, supplier or client.": "Digite pelo menos 2 letras do contrato, fornecedor ou cliente.",
  "No contract found outside the CP position.": "Nenhum contrato encontrado fora da posição CP.",
  "Supplier / client": "Fornecedor / cliente", "Bags (optional)": "Sacas (opcional)", "Whole contract": "Contrato inteiro", "Note": "Observação",
  "e.g. certificate issued after delivery": "ex.: certificado emitido depois da entrega",
  "Choose a contract from the list.": "Escolha um contrato da lista.",
  "Bags must be greater than zero, or leave it empty for the whole contract.": "As sacas precisam ser maiores que zero, ou deixe em branco para o contrato inteiro.",
  "Certificates are not set up yet: run section 11 of supabase/schema.sql in the Supabase SQL Editor.":
    "Os certificados ainda não estão configurados: rode a seção 11 do supabase/schema.sql no SQL Editor do Supabase.",
  "Only administrators and file managers can change the certificate list.": "Só administradores e gestores de arquivos podem alterar a lista do certificado.",

  // ---------------------------------------------------------------- Espelho de corretagem (corretagem/index.html)
  "Brokerage Statement": "Espelho de Corretagem", "Brascof · Brokerage Statement": "Brascof · Espelho de Corretagem",
  "🫘 Brascof · Brokerage Statement": "🫘 Brascof · Espelho de Corretagem",
  "Reference month": "Mês de referência", "↻ Refresh": "↻ Atualizar", "⬇ Export Excel": "⬇ Exportar Excel",
  "By broker": "Por corretor", "Cancelled with commission": "Cancelados com comissão", "How it is calculated": "Como é calculado",
  "Search broker...": "Buscar corretor...", "All statuses": "Todos os status", "Statement pending": "Espelho pendente", "Received": "Recebido",
  "Divergent": "Divergente", "Checked": "Conferido", "Paid": "Pago", "Purchases and sales": "Compras e vendas", 
  "Search contract, broker, supplier or client...": "Buscar contrato, corretor, fornecedor ou cliente...", "Only with warnings": "Só com alerta",
  "Broker": "Corretor", "Base": "Base", "Calculated": "Calculado", "Manual entries": "Lançamentos manuais", "Expected": "Esperado",
  "Statement": "Espelho", "Due / shipped": "Venc. / saída",
  "Supplier / client": "Fornecedor / cliente", "Price/Bag": "Preço/saca", "Brokerage": "Corretagem", "Warnings": "Alertas",
  "Issued": "Emissão", "Commission in Digisul": "Comissão no Digisul", "Add to this month": "Lançar neste mês", "Added": "Lançado",
  "Sale": "Venda", "Non-standard rate": "% fora do padrão", "Individual producer: base × 1.01": "Produtor PF: base × 1,01",
  "Price not fixed": "Preço não fixado", "Non-standard rate or price not fixed": "% fora do padrão ou preço não fixado",
  "Expected brokerage": "Corretagem esperada", "Statements received": "Espelhos recebidos", "Statements total": "Valor dos espelhos",
  "{n} of {n}": "{n} de {n}", "{n} pending": "{n} pendentes", "{n} divergent": "{n} com divergência", "{n} lines": "{n} linhas",
  "Expected for these: {n}": "Esperado para esses: {n}", "Total ({n})": "Total ({n})",
  "No brokerage in this month.": "Nenhuma corretagem neste mês.", "No contracts.": "Nenhum contrato.",
  "No cancelled contracts with commission in the last 18 months.": "Nenhum contrato cancelado com comissão nos últimos 18 meses.",
  "No contracts due in this month for this broker.": "Nenhum contrato deste corretor neste mês.",
  "Contracts cancelled in Digisul that still carry a commission (e.g. washout). They have no due date in Digisul, so they do not enter a month on their own. If the broker charges one in the statement, use “Add to this month”: the contract goes into the broker's list in this month, with the commission registered in Digisul.":
    "Contratos cancelados no Digisul que ainda têm comissão (ex.: washout). Eles não têm vencimento no Digisul, então não entram sozinhos no mês. Se o corretor cobrar no espelho, use “Lançar neste mês”: o contrato entra na lista do corretor neste mês, com a comissão cadastrada no Digisul.",
  "Cancelled (washout)": "Cancelado (washout)", "Cancelled in Digisul with no commission": "Cancelado no Digisul sem comissão",
  "Cancelled in Digisul: the amount is the commission registered there": "Cancelado no Digisul: o valor é a comissão cadastrada lá",
  "Also in manual entries": "Também nos lançamentos manuais",
  "This contract is also in this broker's manual entries: remove one of them": "Este contrato também está nos lançamentos manuais do corretor: tire um dos dois",
  "Manual entry removed — save to confirm.": "Lançamento removido — salve para confirmar.",
  "Statement number": "Nº do espelho", "Statement total (R$)": "Valor total do espelho (R$)", "e.g. ESP-0010/26": "ex.: ESP-0010/26",
  "Contracts in this month": "Contratos do mês", "+ Add entry": "+ Adicionar lançamento", "Export this broker": "Exportar este corretor",
  "Contracts checked": "Contratos conferidos", "Not saved yet.": "Ainda não salvo.", "Check all": "Marcar todos",
  "Tick each contract as you check it against the statement": "Marque cada contrato conforme for conferindo com o espelho",
  "⬇ Export data": "⬇ Exportar dados", "⬇ Excel report": "⬇ Relatório Excel", "⏳ Excel...": "⏳ Excel...",
  "All the data, one row per contract": "Todos os dados, uma linha por contrato",
  "Final report, same layout as the PDF": "Relatório final, no mesmo layout do PDF",
  "Coffee not in Digisul": "Café não está no Digisul",
  "Digisul has no coffee for this contract (e.g. cancelled): it is shown under the broker's main coffee this month":
    "O Digisul não tem o café deste contrato (ex.: cancelado): ele aparece no café principal do corretor neste mês",
  "Before split": "Antes da separação", "Checked before the split by coffee: review and save it in this tab":
    "Conferido antes da separação por café: revise e salve nesta aba",
  "The check per coffee is not set up yet: run section 24 of supabase/schema.sql in the Supabase SQL Editor.":
    "A conferência por café ainda não está configurada: rode a seção 24 do supabase/schema.sql no SQL Editor do Supabase.",
  "Arabica and Conilon are separate: each tab has its own brokers, contracts and check (statement amount, status, ticks and manual entries). The coffee comes from the contract in Digisul.":
    "Arábica e conilon são separados: cada aba tem seus corretores, contratos e conferência (valor do espelho, status, checks e lançamentos). O café vem do contrato no Digisul.",
  "Coffee": "Café", "All coffees": "Todos os cafés", "⬇ PDF report": "⬇ Relatório PDF", "⏳ PDF...": "⏳ PDF...",
  "Moved to another month": "Passados para outro mês", "Moved from": "Saiu de", "Moved to": "Vai para", "Changed by": "Alterado por",
  "Bring to this month": "Trazer para este mês", "Undo": "Desfazer", "Move to another month": "Passar para outro mês", "Move": "Passar",
  "When the whole contract is closed (no month yet)": "Quando o contrato inteiro encerrar (sem mês ainda)",
  "When the whole contract is closed": "Quando o contrato inteiro encerrar",
  "⇄ Broker / month": "⇄ Corretor / mês", "Change broker or move to another month": "Trocar o corretor ou passar para outro mês",
  "The contract leaves this month's list and goes to the chosen month. It uses the notes above as the reason.":
    "O contrato sai da lista deste mês e vai para o mês escolhido. As observações acima ficam como motivo.",
  "Contracts taken out of the month they belong to, e.g. when the broker prefers to bill a partial contract only when the whole contract is closed. “When fully closed” contracts wait here: open the month in which they will be paid and use “Bring to this month”.":
    "Contratos tirados do mês em que venceram, ex.: quando o corretor prefere cobrar um contrato parcial só quando o contrato inteiro encerrar. Os de “quando encerrar” esperam aqui: abra o mês em que serão pagos e use “Trazer para este mês”.",
  "No contracts moved to or from this month.": "Nenhum contrato passado para este mês ou saído dele.",
  "Choose the month.": "Escolha o mês.", "Choose a month other than the current one.": "Escolha um mês diferente do atual.",
  "Moving contracts to another month is not set up yet: run section 23 of supabase/schema.sql in the Supabase SQL Editor.":
    "Passar contrato para outro mês ainda não está configurado: rode a seção 23 do supabase/schema.sql no SQL Editor do Supabase.",
  "Generated on": "Gerado em", "Broker / contract": "Corretor / contrato",
  "Total (R$)": "Total (R$)", "Brokerage (R$)": "Corretagem (R$)", "Manual entry": "Lançamento manual",
  "Total Arabica": "Total arábica", "Total Conilon": "Total conilon", "Grand total": "Total geral", "Page": "Página",
  "“⇄ Broker / month” also moves a contract to another month, or keeps it aside until the whole contract is closed (tab “Moved to another month”).":
    "“⇄ Corretor / mês” também passa um contrato para outro mês, ou deixa separado até o contrato inteiro encerrar (aba “Passados para outro mês”).",
  "Coffee (Arabica / Conilon) comes from the contract in Digisul. With a coffee chosen at the top, the statement total and the difference are hidden, because the broker's statement covers both coffees.":
    "O café (arábica / conilon) vem do contrato no Digisul. Com um café escolhido no topo, o valor do espelho e a diferença ficam ocultos, porque o espelho do corretor cobre os dois cafés.",
  "In statement": "No espelho", "In statement (R$)": "No espelho (R$)", "Typed per contract": "Digitado por contrato", "Brokerage %": "% corretagem",
  "Amount the broker charged for this contract in the statement (optional)": "Valor que o corretor cobrou por este contrato no espelho (opcional)",
  "Optional: in “In statement (R$)” type the amount the broker charged for each contract. The Difference column then shows exactly which contracts do not match.":
    "Opcional: em “No espelho (R$)” digite o valor que o corretor cobrou em cada contrato. A coluna Diferença mostra exatamente quais contratos não batem.", "Amount (R$)": "Valor (R$)", 
  "No manual entries. Use them for contracts from other months, cancelled contracts with commission or agreed adjustments (negative amount for a discount).":
    "Nenhum lançamento. Use para contratos de outros meses, cancelados com comissão ou acertos combinados (valor negativo para desconto).",
  "Not checked yet.": "Ainda não conferido.", "Entry added — save to confirm.": "Lançamento adicionado — salve para confirmar.",
  "Saving...": "Salvando...", "Saved ✓": "Salvo ✓", "Loading Digisul data...": "Carregando dados do Digisul...",
  "Cancelled with commission (washout)": "Cancelado com comissão (washout)",
  "The brokerage table is not set up yet: run section 26 of supabase/schema.sql in the Supabase SQL Editor.":
    "A tabela da corretagem ainda não foi criada: rode a seção 26 do supabase/schema.sql no SQL Editor do Supabase.",
  "You do not have access to the Brokerage Statement.": "Você não tem acesso ao Espelho de Corretagem.",
  "Difference = statement amount − (calculated brokerage + manual entries).": "Diferença = valor do espelho − (corretagem calculada + lançamentos manuais).",
  "Broker and rate come from the Digisul brokerage queries (brascof_pesq_corretagem_compras / _vendas). A contract with two brokers gives one line per broker.":
    "Corretor e % vêm das consultas de corretagem do Digisul (brascof_pesq_corretagem_compras / _vendas). Contrato com dois corretores gera uma linha para cada um.",
  "Purchases enter the month by their due date; the base is the contract total.": "Compras entram no mês pelo vencimento; a base é o total do contrato.",
  "Sales enter the month by their shipping date (Data Saída); the base is the sale total.": "Vendas entram no mês pela data de saída; a base é o total da venda.",
  "Individual producer (CPF): Digisul stores the price divided by 1.01, and brokers charge on the full price, so the base is multiplied by 1.01.":
    "Produtor pessoa física (CPF): o Digisul guarda o preço dividido por 1,01 e o corretor cobra sobre o preço cheio, então a base é multiplicada por 1,01.",
  "Split contracts: only the children (A, B…) count, never the original contract. The duplicate line per branch is removed.":
    "Contratos desdobrados: entram só os filhos (A, B…), nunca o contrato original. A linha repetida por filial é removida.",
  "Brokerage = base × rate registered in Digisul. Lines with a rate other than 0.5% are flagged.":
    "Corretagem = base × % cadastrada no Digisul. Linhas com % diferente de 0,5% recebem alerta.",
  // incluir contrato / trocar corretor
  "+ Include contract": "+ Incluir contrato", "Include contract": "Incluir contrato", "Include selected": "Incluir selecionados",
  "⇄ Broker": "⇄ Corretor", "Change broker": "Trocar corretor", "Broker in Digisul": "Corretor no Digisul",
  "Broker in this statement": "Corretor neste espelho", "Back to Digisul broker": "Voltar ao corretor do Digisul",
  "Remove from this month": "Tirar deste mês", "Remove this contract from this month?": "Tirar este contrato deste mês?",
  "Included manually": "Incluído manualmente", "Broker changed": "Corretor trocado", "Also in {n}/{n}": "Também em {n}/{n}",
  "Month {n}/{n}": "Mês {n}/{n}", "Type a contract number.": "Digite o número do contrato.",
  "Searching Digisul... this can take a few seconds.": "Buscando no Digisul... pode levar alguns segundos.",
  "No contract found with this number.": "Nenhum contrato encontrado com esse número.",
  "Already in this month": "Já está neste mês", "Already included": "Já incluído",
  "Cancelled in Digisul: use the “Cancelled with commission” tab": "Cancelado no Digisul: use a aba “Cancelados com comissão”",
  "e.g. charged in this month's statement": "ex.: cobrado no espelho deste mês",
  "Load the month first: Digisul data is not available.": "Carregue o mês primeiro: os dados do Digisul não estão disponíveis.",
  "The brokerage API has not been updated yet (brascof-api), so contract search is not available.":
    "A API da corretagem ainda não foi atualizada (brascof-api), então a busca de contrato não está disponível.",
  "Included by hand in another month too: check it is not paid twice": "Também incluído à mão em outro mês: confira se não será pago em dobro",
  "Included by hand: in Digisul this contract is due in another month.": "Incluído à mão: no Digisul este contrato vence em outro mês.",
  "Including contracts and changing brokers is not set up yet: run section 22 of supabase/schema.sql in the Supabase SQL Editor.":
    "Incluir contrato e trocar corretor ainda não foram configurados: rode a seção 22 do supabase/schema.sql no SQL Editor do Supabase.",
  "Type the BRC or BRV number (e.g. BRC-0459/26, BRC-0459/26A or BRV-0007/26). The data comes from Digisul and the contract enters this month in the broker's list, even if it is due in another month. Without the letter, all parts of a split contract are listed.":
    "Digite o número do BRC ou BRV (ex.: BRC-0459/26, BRC-0459/26A ou BRV-0007/26). Os dados vêm do Digisul e o contrato entra neste mês na lista do corretor, mesmo vencendo em outro mês. Sem a letra, aparecem todas as partes de um contrato desdobrado.",
  "The contract leaves the current broker's list and goes to the chosen one, in this month only. Use it when a broker with more than one brokerage firm asks to bill the contract through another one.":
    "O contrato sai da lista do corretor atual e vai para o escolhido, só neste mês. Use quando um corretor com mais de uma corretora pede para faturar o contrato por outra.",
  "“+ Include contract” (Contracts tab) brings a contract due in another month into this month, with its data from Digisul. In the contract's own month it then shows the tag “Also in”, so it is not paid twice.":
    "“+ Incluir contrato” (aba Contratos) traz para este mês um contrato que vence em outro, com os dados do Digisul. No mês do próprio contrato aparece então a marca “Também em”, para não ser pago em dobro.",
  "“⇄ Broker” moves a contract to another broker's list in this month (e.g. a broker with more than one brokerage firm). The rate and the amount stay as in Digisul.":
    "“⇄ Corretor” passa um contrato para a lista de outro corretor neste mês (ex.: corretor com mais de uma corretora). A % e o valor continuam os do Digisul.",

  // ---------------------------------------------------------------- price list (a folha e a imagem ficam em inglês)
  "Price List": "Lista de preços", "Price list": "Lista de preços", "Loading prices…": "Carregando preços…", "Price list unavailable": "Lista de preços indisponível",
  "Copy text": "Copiar texto", "Copy image": "Copiar imagem", "Save PDF": "Salvar PDF", "Not saved yet": "Ainda não salva",
  "Copy as text, ready to paste on WhatsApp": "Copiar como texto, pronto para colar no WhatsApp",
  "Copy the image to paste on WhatsApp Web, Teams or e-mail": "Copiar a imagem para colar no WhatsApp Web, Teams ou e-mail",
  "Download as an image (PNG)": "Baixar como imagem (PNG)", "Download as PDF": "Baixar como PDF",
  "Click any text to edit it. Diff by screen: -22, +5 or Level. Enter jumps to the next diff.":
    "Clique em qualquer texto para editar. Dif por peneira: -22, +5 ou Level. Enter vai para o próximo dif.",
  "Add screen": "Incluir peneira", "Remove screen": "Tirar peneira", "Add grade": "Incluir padrão",
  "Another grade for this client, with two screens": "Outro padrão para este cliente, com duas peneiras",
  "New list: adjust it and click Save.": "Lista nova: ajuste e clique em Salvar.", "Unsaved changes": "Alterações não salvas",
  "Discard": "Descartar", "All changes saved": "Tudo salvo", "Discard changes?": "Descartar alterações?",
  "The list goes back to the last saved version.": "A lista volta para a última versão salva.", "Prices saved.": "Preços salvos.",
  "Your unsaved changes were restored.": "Suas alterações não salvas foram recuperadas.",
  "An old unsaved draft was discarded: the list was updated by someone else in the meantime.":
    "Um rascunho antigo, não salvo, foi descartado: a lista foi atualizada por outra pessoa nesse meio tempo.",
  "Not saved": "Não salvo", "Reload": "Recarregar",
  "Someone else saved this list after you opened it. Reload the page to see their version. Your changes here will be lost: use Copy text first if you want to keep them.":
    "Outra pessoa salvou esta lista depois que você a abriu. Recarregue a página para ver a versão dela. Suas alterações aqui serão perdidas: use Copiar texto antes, se quiser guardá-las.",
  "Grade": "Padrão", "Title": "Título",
  "Period (e.g. January to June)": "Período (ex.: January to June)", "Country / group (optional)": "País / grupo (opcional)",
  "Note (optional), e.g. diffs in US¢/lb vs ICE": "Observação (opcional), ex.: diffs in US¢/lb vs ICE",
  "Add client": "Incluir cliente", "Add country / group": "Incluir país / grupo", "Move up": "Subir", "Move down": "Descer",
  "Remove client": "Tirar cliente", "Move group up": "Subir grupo", "Move group down": "Descer grupo", "Remove group": "Tirar grupo",
  "Remove group?": "Tirar o grupo?",
  "Extras": "Extras", "EUDR, RFA, certification… on top of the diff": "EUDR, RFA, certificação… somados ao dif",
  "Extra (e.g. EUDR)": "Extra (ex.: EUDR)", "Value (e.g. 2 cents)": "Valor (ex.: 2 cents)", "Add extra": "Incluir extra",
  "Remove extra": "Tirar extra", "Notes": "Observações",
  "Notes (optional), one per line, e.g. Volume to be confirmed": "Observações (opcional), uma por linha, ex.: Volume to be confirmed",
  "Text copied: paste it on WhatsApp, Teams or e-mail.": "Texto copiado: cole no WhatsApp, Teams ou e-mail.",
  "Image copied: paste it (Ctrl+V) on WhatsApp Web, Teams or e-mail.": "Imagem copiada: cole (Ctrl+V) no WhatsApp Web, Teams ou e-mail.",
  "This browser cannot copy images. Use Save image.": "Este navegador não copia imagens. Use Salvar imagem.",
  "Remember to click Save so everyone sees the new prices.": "Lembre de clicar em Salvar para todos verem os preços novos.",
  "The list is empty: add at least one client.": "A lista está vazia: inclua pelo menos um cliente.",
  "The price list is not set up yet: run section 26 of supabase/schema.sql in the Supabase SQL Editor.":
    "A lista de preços ainda não está configurada: rode a seção 26 do supabase/schema.sql no SQL Editor do Supabase.",
  "Your user cannot change this price list. Ask the administrator for access to it.": "Seu usuário não pode alterar esta lista de preços. Peça acesso ao administrador.",
  "Diffs by client, edited here and shared as an image or PDF on WhatsApp, e-mail or Teams.": "Diffs por cliente, editados aqui e enviados como imagem ou PDF no WhatsApp, e-mail ou Teams.",

  // ---------------------------------------------------------------- shipment (programação de embarque)
  "Loading the shipment schedule…": "Carregando a programação de embarque…", "Fetching the latest data from Digisul…": "Buscando os dados mais recentes do Digisul…",
  "Digisul data is not available": "Dados do Digisul indisponíveis", "Try again": "Tentar de novo", "Digisul data as of": "Dados do Digisul de",
  "· updated daily at 6:00, or now with Refresh · Order, Notes and Warehouse are saved for everyone as you type":
    "· atualizado todo dia às 6h, ou agora pelo Atualizar · Guia, Obs e Local são salvos para todos enquanto você digita",
  "Bring Order, Notes, Warehouse, colours and comments from the Shipment spreadsheet (.xlsx)": "Trazer Guia, Obs, Local, cores e comentários da planilha Shipment (.xlsx, a aba que estava aberta ao salvar)",

  // ---------------------------------------------------------------- buyer bids (base comprador)
  "Buyer Bids": "Base Compradores", "Diffs offered by buyers by quality and screen cleaning, who pays best, and the deals closed.":
    "Diffs oferecidos pelos compradores por qualidade e catação, quem paga melhor e os negócios fechados.",
  "Loading buyer bids…": "Carregando a base dos compradores…", "Buyer bids are not available": "Base dos compradores indisponível",
  "No buyer bids yet": "Ainda não há base dos compradores",
  "Upload the “Base comprador – Negócios realizados” spreadsheet to publish the bids.": "Envie a planilha “Base comprador – Negócios realizados” para publicar a base.",
  "The bids will appear here once the spreadsheet is uploaded.": "A base aparece aqui assim que a planilha for enviada.",
  "Upload spreadsheet": "Enviar planilha", "Read the spreadsheet and update the bids for everyone with access": "Ler a planilha e atualizar a base para todos que têm acesso",
  "Bids up to": "Base até", "sent by {n}": "enviada por {n}",
  "Day": "Dia", "7 days": "7 dias", "30 days": "30 dias", "90 days": "90 dias", "Whole crop": "Safra toda", "Buyer": "Comprador",
  "Previous day with bids": "Dia anterior com base", "Next day with bids": "Próximo dia com base",
  "Bids of {d}": "Base de {d}", "{a} to {b}": "{a} a {b}",
  "Latest bids": "Última base recebida", "{n} bids that day": "{n} cotações nesse dia", "Bids on the day": "Cotações no dia",
  "Bids in the period": "Cotações no período", "from {n} buyers": "de {n} compradores", "{q} diff · {d}": "Diff {q} · {d}",
  "No {q} bid on this day": "Sem cotação de {q} nesse dia", "previous 30 days {v}": "30 dias anteriores {v}", "period average {v}": "média do período {v}",
  "Bags traded": "Sacas negociadas", "{n} deals on the day": "{n} negócios no dia", "{n} deals in the period": "{n} negócios no período",
  "Average diff by quality": "Evolução do diff médio por qualidade",
  "Average of all bids of each day, per quality. The higher the line, the better buyers are paying. Click the legend to show or hide a quality.":
    "Média do diff de todas as cotações do dia, por qualidade. Quanto mais alta a linha, melhor o comprador está pagando. Clique na legenda para mostrar ou esconder uma qualidade.",
  "Average of all bids of each day, per quality, in the 30 days up to {d} (marked line). The higher the line, the better buyers are paying. Click the legend to show or hide a quality.":
    "Média do diff de todas as cotações do dia, por qualidade, nos 30 dias até {d} (linha marcada). Quanto mais alta a linha, melhor o comprador está pagando. Clique na legenda para mostrar ou esconder uma qualidade.",
  "Unable to create the image.": "Não foi possível gerar a imagem.",
  "Download the two line charts as an image (PNG), with the selected period and buyer": "Baixar os dois gráficos de linha como imagem (PNG), com o período e o comprador escolhidos",
  "Day {d} · chart: 30 days up to it": "Dia {d} · gráfico: 30 dias até ele", "Last 7 days": "Últimos 7 dias", "Last 30 days": "Últimos 30 dias",
  "Last 90 days": "Últimos 90 dias", "All buyers": "Todos os compradores",
  "Diff in ¢/lb over NY · average of the bids of each day": "Diff em ¢/lb sobre NY · média das cotações de cada dia",
  "Average of the bids of {e} on each day, per quality. The higher the line, the better {e} is paying. Choose “All” in Buyer to see the whole market.":
    "Média das cotações de {e} em cada dia, por qualidade. Quanto mais alta a linha, melhor {e} está pagando. Escolha “Todos” em Comprador para ver o mercado inteiro.",
  "Average of the bids of {e} on each day, per quality, in the 30 days up to {d} (marked line). The higher the line, the better {e} is paying. Choose “All” in Buyer to see the whole market.":
    "Média das cotações de {e} em cada dia, por qualidade, nos 30 dias até {d} (linha marcada). Quanto mais alta a linha, melhor {e} está pagando. Escolha “Todos” em Comprador para ver o mercado inteiro.",
  "Diff in ¢/lb over NY. Days without a bid for a quality have no point (the line joins the neighbouring days).":
    "Diff em ¢/lb sobre NY. Dias sem cotação de uma qualidade ficam sem ponto (a linha liga os dias vizinhos).",
  "Average diff by quality over time": "Diff médio por qualidade ao longo do tempo", "Diff (¢/lb)": "Diff (¢/lb)",
  "No bids in this period.": "Nenhuma cotação no período.", "No lower-grade bids in this period.": "Nenhuma cotação de café inferior no período.",
  "Who pays best": "Quem paga melhor", "Average diff of each buyer in the period, with the range from the worst to the best bid.":
    "Diff médio de cada comprador no período, com a faixa entre a pior e a melhor cotação.",
  "Average diff": "Diff médio", "Range (worst → best bid)": "Faixa (pior → melhor cotação)", "Market average": "Média do mercado",
  "n = number of bids": "n = nº de cotações", "← worse · better →": "← pior · melhor →", "average": "média",
  "No {q} bids in this period.": "Nenhuma cotação de {q} no período.",
  "{e}: average {m} · worst {min} · best {max} · {n} bids": "{e}: média {m} · pior {min} · melhor {max} · {n} cotações",
  "Lower grades": "Cafés inferiores", "GC 2RD, GC 7/2/1 and Rio have their own chart: the discount is much larger and would flatten the other lines.":
    "GC 2RD, GC 7/2/1 e Rio ficam em gráfico separado: o desconto é bem maior e achataria as outras linhas.",
  "Average diff of the lower grades": "Diff médio dos cafés inferiores",
  "Buyer × quality": "Quadro comprador × qualidade", "Average diff in the period. The colour compares the buyers within each column: darker = pays better for that quality.":
    "Diff médio no período. A cor compara os compradores dentro de cada coluna: mais escuro = paga melhor naquela qualidade.",
  "worse": "pior", "better": "melhor", "Bids": "Cotações",
  "Latest bid per buyer": "Última base de cada comprador", "All bids": "Todas as cotações", "Search buyer": "Buscar comprador",
  "The bids of the day. In green, the best diff of each column.": "As cotações do dia. Em verde, o melhor diff de cada coluna.",
  "The most recent bid of each buyer in the period. In green, the best diff of each column among the bids of the last 7 days; older bids are faded.":
    "A cotação mais recente de cada comprador no período. Em verde, o melhor diff de cada coluna entre as bases dos últimos 7 dias; bases mais antigas aparecem esmaecidas.",
  "{n} bids in the period, most recent first.": "{n} cotações no período, da mais recente para a mais antiga.",
  "No buyer matches the search.": "Nenhum comprador encontrado.", "{n} days ago": "há {n} dias", "Page {a} of {b}": "Página {a} de {b}",
  "‹ Previous": "‹ Anterior", "Next ›": "Próxima ›", "Each cell: diff in ¢/lb (top) and price in R$/bag (bottom).": "Cada célula: diff em ¢/lb (em cima) e preço em R$/saca (embaixo).",
  "Deals closed": "Negócios realizados", "Bags traded by buyer": "Sacas negociadas por comprador",
  "Sum of the bags of the deals closed in the period.": "Soma das sacas dos negócios fechados no período.",
  "Quantity not filled in the spreadsheet": "Quantidade não informada na planilha", "No deals in this period.": "Nenhum negócio no período.",
  "Average diff traded by quality": "Diff médio negociado por qualidade", "Weighted by bags.": "Média ponderada pelas sacas.",
  "Deals": "Negócios", "Average price": "Preço médio", "Deals in the period": "Negócios do período", "{a} deals · {b} bags": "{a} negócios · {b} sacas",
  "Price (R$/bag)": "Preço (R$/sc)",
  "Upload buyer bids": "Enviar base dos compradores", "Read spreadsheet": "Ler planilha",
  "Choose the “Base comprador – Negócios realizados” spreadsheet (.xlsx). It is read in your browser and the bids and deals are updated for everyone with access. The previous uploads are kept.":
    "Escolha a planilha “Base comprador – Negócios realizados” (.xlsx). Ela é lida no seu navegador e a base e os negócios são atualizados para todos que têm acesso. Os envios anteriores ficam guardados.",
  "The spreadsheet has no buyer base sheet (with the Data and Empresa columns).": "A planilha não tem a aba da base dos compradores (com as colunas Data e Empresa).",
  "No quotes found in the buyer base sheet.": "Nenhuma cotação encontrada na aba da base dos compradores.",
  "Publish buyer bids": "Publicar base dos compradores", "Publish": "Publicar",
  "{a} bids from {b} buyers, from {c} to {d}, and {e} deals.": "{a} cotações de {b} compradores, de {c} a {d}, e {e} negócios.",
  "Qualities: {q}": "Qualidades: {q}",
  "The spreadsheet has fewer bids ({a}) than what is published now ({b}). Check that it is the right file.":
    "A planilha tem menos cotações ({a}) do que a base publicada agora ({b}). Confira se é o arquivo certo.",
  "Its latest bid ({a}) is older than the one published now ({b}).": "A última cotação dela ({a}) é mais antiga que a da base publicada agora ({b}).",
  "Buyer bids updated: {n} bids.": "Base dos compradores atualizada: {n} cotações.",
  "Buyer Bids is not set up yet: run section 31 of supabase/schema.sql in the Supabase SQL Editor.":
    "A Base Compradores ainda não está configurada: rode a seção 31 do supabase/schema.sql no SQL Editor do Supabase.",
  "Your user cannot upload the buyer bids spreadsheet. Ask the administrator to allow it.": "Seu usuário não pode enviar a planilha da base dos compradores. Peça ao administrador para liberar.",
  "Excel": "Excel", "Download what is on screen as an Excel file": "Baixar o que está na tela em Excel", "Refresh": "Atualizar",
  "Fetch the latest data from Digisul now (updates it for everyone)": "Buscar agora os dados do Digisul (atualiza para todos)",
  "Contract, client, order or notes": "Contrato, cliente, guia ou obs", "Up to next month": "Até o mês que vem", "Next 3 months": "Próximos 3 meses",
  "All to ship": "Tudo a embarcar", "Service order": "Guia", "No order yet": "Sem guia", "With alerts": "Com alerta",
  "Client ref.": "Referência", "Weight (kg)": "Peso (kg)", "Check": "Conferência", "Exp. loading": "Prev. carga", "Stuffing place": "Local de estufagem",
  "Differential": "Diferencial", "Sample": "Status amostra", "Sample sent": "Envio amostra", "ICO": "OIC", "Coffee deadline": "Dead café",
  "Destination": "Destino", "Booking": "Booking", "Carrier": "Armador", "Nothing for this selection.": "Nada nesta seleção.",
  "Contracts to ship": "Contratos a embarcar", "Loading within 7 days, no order": "Carregam em até 7 dias sem guia", "Checks to look at": "Conferências a olhar",
  "Client of the export contract, from Digisul.": "Cliente do contrato de exportação, vindo do Digisul.",
  "Export contract (BRAS) in Digisul. The number next to it counts the fields that changed in Digisul in the chosen period (New: it entered the list); hover it to see what changed. Changed cells are highlighted.":
    "Contrato de exportação (BRAS) no Digisul. O número ao lado conta os campos que mudaram no Digisul no período escolhido (Novo: entrou na lista); passe o mouse para ver o que mudou. As células alteradas ficam destacadas.",
  "Last 24 hours": "Últimas 24 horas", "Since my last visit": "Desde a minha última visita", "Changes": "Alterações",
  "Changed in Digisul": "Alterados no Digisul", "Changes in Digisul": "Alterações no Digisul",
  "Digisul changes recorded since {d}": "alterações do Digisul registradas desde {d}",
  "Cells that changed in Digisul in this period are highlighted; hover one to see the previous value":
    "As células que mudaram no Digisul neste período ficam destacadas; passe o mouse para ver o valor anterior",
  "Left the Digisul list in this period (renamed, split or cancelled):": "Saíram da lista do Digisul neste período (renomeados, divididos ou cancelados):",
  "Before: {v} (changed {d})": "Antes: {v} (mudou em {d})", "(empty)": "(vazio)", "New contract in the list to ship": "Contrato novo na lista a embarcar",
  "Departure": "Saída", "Arrival": "Chegada", "Lots shipped": "Lotes de saída", "Lot quality": "Padrão do lote", "Lot origin": "Origem do lote",
  "The client's own reference for the contract.": "Referência do próprio cliente para o contrato.",
  "Bags in the contract.": "Sacas do contrato.", "Contract weight in kg.": "Peso do contrato em kg.",
  "Quality standard of the contract (BC3, BC5…). The Check column compares it with the service order.": "Padrão do contrato (BC3, BC5…). A coluna Check compara com o da guia.",
  "Screen size of the contract.": "Peneira do contrato.",
  "Editable. Service order (R-xxx) that prepares the coffee, or the purchase contract (BRC) when it comes straight from a purchase. SEM GUIA, OK and COMPRA BANCO are also accepted.": "Editável. Guia de serviço (R-xxx) que prepara o café, ou o contrato de compra (BRC) quando ele vem direto de uma compra. Também aceita SEM GUIA, OK e COMPRA BANCO.",
  "Editable. Free notes for the team, such as the supplier when the order is a BRC.": "Editável. Observação livre para a equipe, como o fornecedor quando a guia é um BRC.",
  "Editable. Warehouse where the coffee is. When Digisul knows it (order warehouse or stuffing place), the Use button fills it in.": "Editável. Armazém onde o café está. Quando a Digisul sabe (armazém da guia ou local de estufagem), o botão Usar preenche.",
  "Expected loading date in Digisul. Rows whose date has passed are highlighted. Orange: the date changed in Digisul (the comment says from what to what).": "Previsão de carga no Digisul. Linhas com a data já passada ficam destacadas. Laranja: a data mudou no Digisul (o comentário diz de quanto para quanto).",
  "Shipment month of the contract. Orange: the date changed in Digisul (the comment says from what to what).": "Mês de embarque do contrato. Laranja: a data mudou no Digisul (o comentário diz de quanto para quanto).", "Crop year of the coffee.": "Safra do café.",
  "Stuffing place registered in Digisul.": "Local de estufagem cadastrado no Digisul.", "Certification of the contract.": "Certificação do contrato.",
  "Price differential of the contract.": "Diferencial de preço do contrato.", "Sample status in Digisul.": "Status da amostra no Digisul.",
  "Date the sample was sent.": "Data de envio da amostra.", "Quality description of the contract.": "Descrição da qualidade do contrato.",
  "ICO mark of the contract.": "Marca OIC do contrato.", "Coffee deadline registered in Digisul.": "Dead café cadastrado no Digisul.",
  "Destination port.": "Porto de destino.", "Booking number.": "Número do booking.", "Shipping line.": "Armador.", "Vessel.": "Navio.",
  "Vessel. Click it to see why the contract is late or on schedule and where the shipment stands: booking, stuffing, containers, export invoice, DU-E and BL.": "Navio. Clique para ver por que o contrato está atrasado ou em dia e em que ponto está o embarque: booking, estufagem, contêineres, nota fiscal de exportação, DU-E e BL.",
  "Date the contract was issued.": "Data de emissão do contrato.", "Number of containers.": "Quantidade de contêineres.",
  "Compares the service order typed with Digisul.": "Confere a guia digitada com a Digisul.",
  "The order or BRC purchase exists in Digisul and nothing differs.": "A guia ou a compra BRC existe no Digisul e nada difere.",
  "Not found": "Não encontrada", "The order typed does not exist in Digisul. Usually a typo.": "A guia digitada não existe no Digisul. Normalmente é erro de digitação.",
  "Different quality": "Padrão diferente", "The quality of the order, of the lot it produced or of the BRC purchase differs from the contract.": "O padrão da guia, do lote que ela gerou ou da compra BRC é diferente do padrão do contrato.",
  "Short of bags": "Sacas insuficientes", "The order is closed and produced fewer bags than the contracts using it need.": "A guia já fechou e rendeu menos sacas do que os contratos que a usam precisam.",
  "Different warehouse": "Local diferente", "The warehouse typed matches neither the order's warehouse nor the stuffing place in Digisul.": "O LOCAL digitado não bate nem com o armazém da guia nem com o local de estufagem do Digisul.",
  "No order near loading": "Sem guia perto da carga", "Loading is within 7 days and there is still no order. Red when the date has already passed.": "A carga é em até 7 dias e ainda não há guia. Fica vermelho quando a data já passou.",
  "Info only": "Só informação", "For example, a BRC contract not found among purchases. Not counted as a problem.": "Por exemplo, um contrato BRC que não foi encontrado nas compras. Não conta como problema.",
  "Hover a tag in the table to read the full message.": "Passe o mouse na etiqueta da tabela para ler o aviso completo.",
  "Click to show only these": "Clique para ver só estes", "Click again to show all": "Clique de novo para ver todos", "Show all": "Mostrar todos",
  "Closed": "Fechada", "Open": "Aberta", "open": "aberta", "closed": "fechada", "lot": "lote", "Use the warehouse from Digisul": "Usar o local do Digisul",
  "Order {g} not found in Digisul": "Guia {g} não encontrada no Digisul", "Order is {a}, contract is {b}": "Guia é {a}, contrato é {b}",
  "Lot {l} is {a}, contract is {b}": "Lote {l} é {a}, contrato é {b}", "Order gave {a} bags; contracts on it need {b}": "Guia rendeu {a} sc; os contratos nela pedem {b}",
  "Purchase {c} not found in Digisul": "Compra {c} não encontrada no Digisul", "Purchase is {a}, contract is {b}": "Compra é {a}, contrato é {b}",
  "Warehouse differs from Digisul ({x})": "Local diferente do Digisul ({x})", "Loading date passed and no order": "Previsão de carga passou e sem guia",
  "Loads today and no order": "Carrega hoje e sem guia", "Loads in {n} days and no order": "Carrega em {n} dias e sem guia",
  "Changed by {p} {q}": "Alterado por {p} {q}", "Nothing to import: the spreadsheet matches what is saved.": "Nada a importar: a planilha está igual ao que já está salvo.",
  "{n} contracts will get the Order, Notes and Warehouse from the spreadsheet, replacing what is saved for them.":
    "{n} contratos vão receber Guia, Obs e Local da planilha, no lugar do que está salvo para eles.",
  "{n} contracts will get the Order and Notes from the spreadsheet, replacing what is saved for them. The spreadsheet has no Warehouse column: it stays as saved.":
    "{n} contratos vão receber Guia e Obs da planilha, no lugar do que está salvo para eles. A planilha não tem a coluna Local: ele fica como está salvo.",
  "{n} contracts will get the Order and Warehouse from the spreadsheet, replacing what is saved for them. The spreadsheet has no Notes column: they stay as saved.":
    "{n} contratos vão receber Guia e Local da planilha, no lugar do que está salvo para eles. A planilha não tem a coluna Obs: ela fica como está salva.",
  "{n} contracts will get the Order from the spreadsheet, replacing what is saved for them. The spreadsheet has no Notes or Warehouse column: they stay as saved.":
    "{n} contratos vão receber a Guia da planilha, no lugar do que está salvo para eles. A planilha não tem as colunas Obs e Local: elas ficam como estão salvas.",
  "{n} of them are not in the list to ship (already shipped or renamed in Digisul).": "{n} deles não estão na lista a embarcar (já embarcados ou renomeados no Digisul).",
  "Import": "Importar", "{n} contracts imported.": "{n} contratos importados.",
  "No sheet with the Contrato and GUIA columns was found in this file.": "Nenhuma aba com as colunas Contrato e GUIA neste arquivo.",
  "The shipment table is not set up yet: run section 27 of supabase/schema.sql in the Supabase SQL Editor.":
    "A tabela do Shipment ainda não foi criada: rode a seção 27 do supabase/schema.sql no SQL Editor do Supabase.",
  "Your user cannot change the shipment schedule. Ask the administrator for access to it.": "Seu usuário não pode alterar a programação de embarque. Peça acesso ao administrador.",
  "Export contracts to ship, with the service order, notes and warehouse filled in by the team and checked against Digisul.":
    "Contratos de exportação a embarcar, com guia, obs e local preenchidos pelo time e conferidos com o Digisul.",
  // ---------------------------------------------------------------- Dashboard Brokers (js/corretores.js)
  "Dashboard Brokers": "Dashboard Corretores", "Brokers": "Corretores", "Loading brokers from Digisul…": "Carregando os corretores do Digisul…",
  "Brokers are not available": "Corretores indisponíveis", "Brokers updated from Digisul.": "Corretores atualizados pelo Digisul.",
  "Digisul data": "Dados do Digisul", "contracts issued from 2020": "contratos emitidos desde 2020", "Fetch Digisul now": "Buscar no Digisul agora",
  "Issued in": "Emitidos em", "All years": "Todos os anos", "Issue year": "Ano de emissão",
  "Search broker, contract, supplier or client…": "Buscar corretor, contrato, fornecedor ou cliente…",
  "Bags delivered": "Sacas entregues", "Bags to deliver": "Sacas a entregar", "Brokerage (est.)": "Corretagem (est.)",
  "Brokerage paid": "Corretagem paga", "Awaiting payment": "Aguardando pagamento", "paid statements": "espelhos pagos",
  "{n} paid statements": "{n} espelhos pagos", "{n} without amount": "{n} sem valor", "since": "desde",
  "{n} statements received, not paid": "{n} espelhos recebidos, não pagos", "statements unavailable": "espelhos indisponíveis",
  "no paid statement yet": "nenhum espelho pago ainda", "{n} open contracts": "{n} contratos em aberto", "{n} contracts": "{n} contratos",
  "on delivered": "sobre o entregue", "to deliver": "a entregar", "of": "de", "bags": "sacas", "contracts": "contratos",
  "purchases": "compras", "sales": "vendas", "Purchase": "Compra", "Sale": "Venda", "Both": "Os dois",
  "Brokerage (est.) = contract value × rate registered in Digisul, as in the Brokerage Statement. A contract with two brokers counts for both. Paid = statements marked “Paid” in the Brokerage Statement (purchases and sales together).":
    "Corretagem (est.) = valor do contrato × % cadastrada no Digisul, como no Espelho de Corretagem. Contrato com dois corretores conta para os dois. Paga = espelhos marcados como “Pago” no Espelho de Corretagem (compras e vendas juntas).",
  "Brokerage (est.) = contract value × rate registered in Digisul, as in the Brokerage Statement. A contract with two brokers counts for both. Contracts to be fixed that still have a provisional price (under R$ 100/bag) are not counted, as in the Dashboard Purchases. Paid = statements marked “Paid” in the Brokerage Statement (purchases and sales together).":
    "Corretagem (est.) = valor do contrato × % cadastrada no Digisul, como no Espelho de Corretagem. Contrato com dois corretores conta para os dois. Contratos a fixar ainda com preço provisório (abaixo de R$ 100/saca) não entram, como no Dashboard Purchases. Paga = espelhos marcados como “Pago” no Espelho de Corretagem (compras e vendas juntas).",
  "to fix, not counted": "a fixar, fora da conta", "To fix": "A fixar",
  "{n} brokers": "{n} corretores", "{n} broker": "{n} corretor", "Click a column to sort and a broker to open it.": "Clique numa coluna para ordenar e num corretor para abri-lo.",
  "Brokerage (est.) R$": "Corretagem (est.) R$", "Paid R$": "Pago R$", "Next due": "Próximo venc.", "Last contract": "Último contrato",
  "Purchase contracts": "Contratos de compra", "Sale contracts": "Contratos de venda", "Contract value × rate in Digisul": "Valor do contrato × % do Digisul",
  "Bags delivered; the bar is the share of the contracts already delivered": "Sacas entregues; a barra é a parte dos contratos já entregue",
  "Statements marked Paid in the Brokerage Statement": "Espelhos marcados como Pago no Espelho de Corretagem",
  "Earliest due date among the contracts still to deliver": "Vencimento mais próximo entre os contratos a entregar",
  "Issue date of the latest contract": "Data de emissão do último contrato",
  "Due date": "Vencimento", "Futuro date": "Data futuro", "Due date from": "Vencimento de", "Due date to": "Vencimento até",
  "Futuro date from": "Data futuro de", "Futuro date to": "Data futuro até", "Only with bags to deliver": "Só com saldo a entregar",
  "Overdue": "Vencidos", "Next 30 days": "Próximos 30 dias", "Next 60 days": "Próximos 60 dias", "Next 90 days": "Próximos 90 dias",
  "Clear dates": "Limpar datas", "overdue": "vencidos", "shipped": "saída",
  "Purchase: due date in Digisul. Sale: 1st due date (Normal) or estimated shipment (other modalities)":
    "Compra: vencimento do Digisul. Venda: 1º vencimento (Normal) ou prev. embarque (outras modalidades)",
  "The Futuro date of the contract in Digisul": "A data Futuro do contrato no Digisul",
  "Due date passed with bags still to deliver": "Vencimento passou e ainda há saldo a entregar",
  "Due date passed with more than 20% of the contract still to deliver": "Vencimento passou e ainda falta entregar mais de 20% do contrato",
  "Futuro date passed with more than 20% of the contract still to deliver; the due date is the new date":
    "A data futuro passou e ainda falta entregar mais de 20% do contrato; o vencimento é a data nova",
  "The Futuro date passed: the coffee is late and now expected on the due date": "A data futuro passou: o café está atrasado e agora é esperado no vencimento",
  "Rescheduled": "Remarcado", "passed": "passou",
  "{n} overdue: due date passed with more than 20% of the contract still to deliver": "{n} atrasados: vencimento passou e ainda falta entregar mais de 20% do contrato",
  "Overdue: due date passed with bags still to deliver": "Vencido: vencimento passou e ainda há saldo a entregar",
  "Contracts in these dates": "Contratos nessas datas", "By due date. A contract with two brokers appears once for each.":
    "Por vencimento. Contrato com dois corretores aparece uma vez para cada.",
  "Contracts to be fixed with a provisional price in Digisul: their brokerage is not counted until the price is fixed":
    "Contratos a fixar com preço provisório no Digisul: a corretagem deles só entra quando o preço for fixado",
  "broker": "corretor", "brokers": "corretores", "Sort by": "Ordenar por", "Most to deliver": "Mais a entregar", "Most bags": "Mais sacas",
  "Most brokerage": "Mais corretagem", "Most paid": "Mais pago", "Name": "Nome", "No brokers for these filters": "Nenhum corretor com esses filtros",
  "Avg rate": "% média", "next due": "próximo vencimento", "last contract": "último contrato", "All brokers": "Todos os corretores",
  "Brokerage R$": "Corretagem R$", "On delivered": "Sobre o entregue", "On to deliver": "Sobre o a entregar",
  "Still to deliver, by due date.": "Ainda a entregar, por vencimento.", "Most recent first.": "Mais recentes primeiro.",
  "Brokerage = value × rate in Digisul (individual producer: value × 1.01).": "Corretagem = valor × % do Digisul (produtor pessoa física: valor × 1,01).",
  "To deliver ({n})": "A entregar ({n})", "Delivered ({n})": "Entregues ({n})", "Cancelled ({n})": "Cancelados ({n})", "All ({n})": "Todos ({n})",
  "Cancelled": "Cancelado", "Split": "Desdobrado", "Supplier / client": "Fornecedor / cliente", "Due / shipped": "Venc. / saída",
  "Brokerage statements": "Espelhos de corretagem", "From the Brokerage Statement: one per month and coffee. Purchases and sales together.":
    "Do Espelho de Corretagem: um por mês e café. Compras e vendas juntas.",
  "Statement no.": "Nº do espelho", "Amount R$": "Valor R$", "Statements unavailable.": "Espelhos indisponíveis.",
  "No statements for this broker yet.": "Nenhum espelho deste corretor ainda.", "Suppliers and clients": "Fornecedores e clientes",
  "Who this broker brought, by bags.": "Quem este corretor trouxe, por sacas.", "Brokerage statements could not be loaded:": "Não foi possível carregar os espelhos de corretagem:",
  "Purchases and sales": "Compras e vendas", "Total": "Total",
  "Each broker: purchases and sales, bags delivered and still to deliver, estimated brokerage and what was paid.":
    "Cada corretor: compras e vendas, sacas entregues e a entregar, corretagem estimada e o que foi pago.",
};

// Tempo relativo produzido por ui.tempoRelativo
const RE_TEMPO = /\b(just now|yesterday|\d+ min ago|\d+ h ago|\d+ days ago)\b/;
function tempo(s) {
  if (IDIOMA !== "pt") return s;
  if (s === "just now") return "agora";
  if (s === "yesterday") return "ontem";
  return s.replace(/^(\d+) min ago$/, "há $1 min").replace(/^(\d+) h ago$/, "há $1 h").replace(/^(\d+) days ago$/, "há $1 dias");
}

const MESES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Casos com nomes, e-mails ou trechos variáveis que não são números
const ESPECIAIS = [
  [/^© (\d{4}) (.+)\. Restricted access — authorized personnel only\.$/, (m) => `© ${m[1]} ${m[2]}. Acesso restrito — somente pessoas autorizadas.`],
  [/^(.+) → no end date$/, (m) => `${m[1]} → sem data de término`],
  [/^(.+), (Arabica|Robusta|Exportable|Low Grade)$/, (m) => (traduzirTexto(m[1]) != null ? `${traduzirTexto(m[1])}, ${PT[m[2]]}` : null)],
  [/^(Shipped|Purchased) by month, this crop and previous crop$/, (m) => `${PT[`${m[1]} by month`]}, safra atual e anterior`],
  [/^(Good morning|Good afternoon|Good evening), (.+)$/, (m) => `${PT[m[1]]}, ${m[2]}`],
  [/^Welcome, (.+)$/, (m) => `Bem-vindo(a), ${m[1]}`],
  [/^· uploaded (.+?)(?: by (.+))?$/, (m) => `· enviada ${tempo(m[1])}${m[2] ? ` por ${m[2]}` : ""}`],
  [/^· updated from Digisul (.+?)( \(manual\))?$/, (m) => `· atualizada pelo Digisul ${tempo(m[1])}${m[2] ? " (manual)" : ""}`],
  [/^Formulas and futures \(([\d.,]+) trades\) from (.+), uploaded (.+?)(?: by (.+))?\.$/,
    (m) => `Fórmulas e futuros (${m[1]} operações) de ${m[2]}, enviados ${tempo(m[3])}${m[4] ? ` por ${m[4]}` : ""}.`],
  [/^The Digisul update could not read this spreadsheet's formulas: (.+)$/,
    (m) => `A atualização pelo Digisul não conseguiu ler as fórmulas desta planilha: ${traduzirTexto(m[1]) ?? m[1]}`],
  [/^Temporary password set for (.+)\. Share it with the user\.$/, (m) => `Senha provisória definida para ${m[1]}. Repasse-a ao usuário.`],
  [/^User created\. Share the temporary password with (.+)\.$/, (m) => `Usuário criado. Repasse a senha provisória para ${m[1]}.`],
  [/^(.+) already had an account: access granted with their existing password\.$/, (m) => `${m[1]} já tinha conta: acesso liberado com a senha atual.`],
  [/^A link from (.+) \(e\.g\. the Daily Report\) becomes an integrated system: it opens with the same sign-in and appears in the top menu\.$/,
    (m) => `Um link de ${m[1]} (ex.: o Daily Report) vira um sistema integrado: abre com o mesmo login e aparece no menu do topo.`],
  [/^Its (\d+) report\(s\) will be moved to "Other"\.$/, (m) => `Seus ${m[1]} relatório(s) irão para "Outros".`],
  [/^(\w{3})–(\w{3}), same period$/, (m) => `${PT[m[1]] ?? m[1]}–${PT[m[2]] ?? m[2]}, mesmo período`],
  [/^(.+) \((\w{3})–(\w{3}), same period\)$/, (m) => `${m[1]} (${PT[m[2]] ?? m[2]}–${PT[m[3]] ?? m[3]}, mesmo período)`],
  [/^Volume share and change vs (.+) \((.+)\)\.(?: (.+))?$/, (m) => `Participação no volume e variação vs ${m[1]} (${traduzirTexto(m[2]) ?? m[2]}).${m[3] ? ` ${traduzirTexto(m[3]) ?? m[3]}` : ""}`],
  [/^Click a (client|supplier) to filter the page\.$/, (m) => `Clique em um ${m[1] === "client" ? "cliente" : "fornecedor"} para filtrar a página.`],
  [/^(.+) unavailable$/, (m) => `${traduzirTexto(m[1]) ?? m[1]} indisponível`],
  [/^Searching all contracts for "(.+)"\.\.\.$/, (m) => `Buscando todos os contratos de "${m[1]}"...`],
  [/^on any date \("(.+)"\)$/, (m) => `em qualquer data ("${m[1]}")`],
  [/^— No broker — \((\d+)\)$/, (m) => `— Sem corretor — (${m[1]})`],
  [/^Error loading Digisul data: (.+)$/, (m) => `Erro ao carregar dados do Digisul: ${traduzirTexto(m[1]) ?? m[1]}`],
  [/^Warning: Digisul query partially failed \((.+)\)\. The data below may be incomplete\.$/,
    (m) => `Aviso: falha parcial ao consultar o Digisul (${m[1]}). Os dados abaixo podem estar incompletos.`],
  [/^PTAX buy rate D-1 \((.+)\): (.+)$/, (m) => `PTAX compra D-1 (${m[1]}): ${m[2]}`],
  [/^Error generating image: (.+)$/, (m) => `Erro ao gerar imagem: ${m[1]}`],
  [/^Error: (.+)$/, (m) => `Erro: ${traduzirTexto(m[1]) ?? m[1]}`],
  [/^"(.+)": (.+)$/, (m) => `"${m[1]}": ${traduzirTexto(m[2]) ?? m[2]}`],
  [/^(\w{3})-(\d{2})$/, (m) => (MESES.includes(m[1]) ? `${PT[m[1]]}/${m[2]}` : null)], // Dec-26 → Dez/26
];

// número com separadores; não engole a pontuação do fim ("5,1224." → "5,1224")
const RE_NUM = /[-+−]?\d(?:[\d.,]*\d)?/g;
const RE_NUM_PAR = /\([$R]*\$?\d(?:[\d.,]*\d)?[%kKM]?\)|[-+−]?\d(?:[\d.,]*\d)?/g;

// Tradução de um texto solto da tela; null quando não há tradução
function traduzirTexto(bruto) {
  if (IDIOMA !== "pt" || bruto == null) return null;
  const s = String(bruto).replace(/\s+/g, " ").trim();
  if (!s || !/[A-Za-z]/.test(s)) return null;
  if (PT[s] != null) return PT[s];
  // "·" solto no começo ou no fim (texto que continua em outro elemento)
  const pontas = s.match(/^(· )?(.*?)( ·)?$/);
  if ((pontas[1] || pontas[3]) && pontas[2]) {
    const meio = traduzirTexto(pontas[2]);
    if (meio != null) return `${pontas[1] ?? ""}${meio}${pontas[3] ?? ""}`;
  }
  for (const [re, fn] of ESPECIAIS) {
    const m = s.match(re);
    if (m) { const r = fn(m); if (r != null) return r; }
  }
  // trechos separados por " · ": cada um por conta própria
  if (s.includes(" · ")) {
    const partes = s.split(" · ");
    const tr = partes.map((p) => traduzirTexto(p));
    if (tr.some((x) => x != null)) return partes.map((p, i) => tr[i] ?? p).join(" · ");
  }
  // tempo relativo: "Refreshed 3 min ago" → "Atualizado há 3 min"
  const mt = s.match(RE_TEMPO);
  if (mt) {
    if (s === mt[0]) return tempo(s);
    const chave = s.replace(mt[0], "{t}");
    if (PT[chave] != null) return PT[chave].replace("{t}", tempo(mt[0]));
  }
  // números: "51 contracts" → "{n} contracts" → "{n} contratos"
  const nums = s.match(RE_NUM);
  if (nums) {
    const chave = s.replace(RE_NUM, "{n}");
    if (PT[chave] != null) { let i = 0; return PT[chave].replace(/\{n\}/g, () => nums[i++] ?? ""); }
    // negativo no padrão do Position, "(1.234)": o parêntese faz parte do número
    const negs = s.match(RE_NUM_PAR);
    const chaveNeg = s.replace(RE_NUM_PAR, "{n}");
    if (chaveNeg !== chave && PT[chaveNeg] != null) { let i = 0; return PT[chaveNeg].replace(/\{n\}/g, () => negs[i++] ?? ""); }
  }
  return null;
}

// Texto para código (gráficos, títulos de janela): traduz e preenche {variáveis}
export function t(texto, vars) {
  let s = (IDIOMA === "pt" && (PT[texto] ?? traduzirTexto(texto))) || texto;
  if (vars) s = s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? `{${k}}`));
  return s;
}

const ATRIBUTOS = ["placeholder", "title", "aria-label"];
const PULAR = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE"]);

function traduzirNoTexto(no) {
  const pai = no.parentElement;
  if (!pai || PULAR.has(pai.tagName) || pai.closest("[data-sem-traducao]")) return;
  const r = traduzirTexto(no.data);
  if (r == null) return;
  // mantém os espaços em volta do texto original
  const ini = no.data.match(/^\s*/)[0], fim = no.data.match(/\s*$/)[0];
  const novo = ini + r + fim;
  if (novo !== no.data) no.data = novo;
}

function traduzirElemento(el) {
  if (el.closest?.("[data-sem-traducao]")) return;
  for (const a of ATRIBUTOS) {
    if (!el.hasAttribute(a)) continue;
    const r = traduzirTexto(el.getAttribute(a));
    if (r != null && r !== el.getAttribute(a)) el.setAttribute(a, r);
  }
}

function traduzirArvore(raiz) {
  if (raiz.nodeType === 3) return traduzirNoTexto(raiz);
  if (raiz.nodeType !== 1 || PULAR.has(raiz.tagName)) return;
  traduzirElemento(raiz);
  const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (n.nodeType === 3) traduzirNoTexto(n); else traduzirElemento(n);
  }
}

// Liga a tradução automática da página (não faz nada em inglês)
export function ligarTraducao(raiz = document.body, jaPresente = true) {
  if (IDIOMA !== "pt" || observando) return;
  observando = true;
  document.documentElement.lang = "pt-BR";
  if (IDIOMA_PORTAL === "pt") document.title = t(document.title);
  if (jaPresente) traduzirArvore(raiz);
  new MutationObserver((mudancas) => {
    if (IDIOMA !== "pt") return; // de volta ao inglês (saiu da tela em português): não traduz nada
    for (const m of mudancas) {
      if (m.type === "characterData") traduzirNoTexto(m.target);
      else m.addedNodes.forEach(traduzirArvore);
    }
  }).observe(raiz, { childList: true, subtree: true, characterData: true });
}
