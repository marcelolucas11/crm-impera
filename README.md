# Impera CRM

CRM da agência: leads do Yay! Forms caindo direto num kanban, alerta de follow-up e login da equipe.
Roda direto no Mac, a partir do SSD externo, sem Docker e sem instalar nada no sistema.
A mesma pasta funciona depois na VPS da Contabo.

**Versão atual: 0.54.0** — o número fica no arquivo `VERSAO` e é o que aparece em **Equipe e integrações → Atualização do CRM**.

**Versão 0.54.0:** **Vários Instagrams no mesmo CRM, cada um analisado à parte, e a mesma Alice em todos os canais.** **Seletor de perfil** no topo da tela Instagram (aparece com 2 ou mais perfis): **Todos** ou um só, com as não lidas de cada um, valendo para Direct, Comentários, Desempenho, Relatórios, Conectar e Ajustes. **Alice por perfil:** com um perfil escolhido, **Ajustes** permite dar a ele quem ela atende, o modo, a apresentação e a entrevista só dele; sem isso, valem os gerais. **Uma pessoa, um atendimento:** quem já é atendido em um Instagram não é atendido no outro; os perfis conectados não são tratados como lead; e, quando a Alice começa com o lead no WhatsApp, a do Direct para e entrega o que já ouviu. **Canais em que a Alice atende**, na tela **IA**: números de WhatsApp e perfis do Instagram lado a lado, com liga/desliga, atendimentos de agora, quem espera a equipe e os últimos 7 dias. **Desempenho** ganhou o quadro **Alice no Direct**. O **relatório semanal** sai um para cada perfil com estatísticas. **Correções vistas com a conta real:** a pasta Geral vem marcada na própria caixa de entrada (saiu a consulta antiga, que dava erro e mostrava um aviso falso); solicitação antiga não entra mais como não lida; lead do formulário que o Instagram escondeu nas Ocultas aparece em **Todas**, conta como não lida e pode ser atendido pela Alice. Banco: migração 040 (zera as não lidas antigas; nenhuma mensagem muda). Prompt do pedido em `docs/prompts/0.54.0-varios-instagrams.md`.

**Versão 0.53.0:** **Direct do Instagram com todas as pastas, 90 dias de histórico e a Alice sabendo quem é cliente.** **Pastas:** a lista do Direct ganhou as abas **Todas, Principal, Geral, Solicitações e Ocultas**, como no app, cada uma com as não lidas (**Todas** junta tudo menos as ocultas). **Histórico:** em vez de até 60 conversas com 5 mensagens, o CRM traz os últimos **90 dias** (ajustável de 7 a 365 em **Ajustes**), aos poucos, em segundo plano; o andamento aparece em **Conectar**, e no topo de cada conversa há **Buscar mais antigas no Instagram**. **Fotos, áudios e posts** que chegavam só como "Fulano enviou um anexo" agora vêm com o conteúdo, inclusive os que já estavam guardados; post, reel e link mostram a miniatura. **Quem é a pessoa:** o CRM procura o @ de quem escreve nas respostas do Yay! Forms e liga a conversa ao lead sozinho (e o contrário, quando o formulário chega depois). **Alice no Direct:** antes da primeira resposta ela confere a conversa inteira no Instagram, vê no kanban se é cliente ou se já está em atendimento e, no novo padrão **Só possíveis clientes**, entende pela mensagem se é lead, cliente, contato pessoal ou outro assunto; só responde lead ou quem apenas cumprimentou, e avisa a equipe em **Aguardando** quando é cliente. Nunca responde nas ocultas. **Modo no Direct** separado do WhatsApp (ex.: copiloto só no Instagram). Abrir uma conversa do Direct não a marca mais como lida: só responder, como no WhatsApp. Banco: migração 039, só acrescenta colunas. Prompt do pedido em `docs/prompts/0.53.0-instagram-pastas-e-triagem.md`.

**Versão 0.52.0:** **O CRM volta sozinho em mais tipos de queda e mostra a causa nos Logs; telefone sem WhatsApp não pausa mais a Alice.** **Alice:** um lembrete de reunião para um telefone sem WhatsApp era tentado de novo a cada 20 segundos, e a cada 3 falhas a IA inteira parava por 30 minutos, inclusive para os leads reais (21 pausas entre 29 e 30/12, por causa de 3 leads de teste). Agora o lembrete é tentado uma vez, aparece na lista de lembretes com o motivo, e o freio de proteção só conta recusas do próprio WhatsApp. O mesmo vale para o follow-up (encerra na hora) e para o primeiro contato. **Quedas:** a checagem por minuto religa o CRM também quando a atualização morre no meio, quando o sistema derruba o serviço por falta de memória e quando só o vigia some; dois comandos ao mesmo tempo não ligam dois CRMs. Desligar com `./parar.sh` continua desligando de verdade. O `./iniciar.sh` não diz mais "já está ligado" quando o CRM não consegue ficar no ar. Porta ocupada por outro programa: o CRM sai e avisa, em vez de seguir ligado por dentro sem abrir a tela. **Causa nos Logs:** ao ligar, o CRM lê o que o vigia anotou no `crm.log` e põe a **causa provável** e o trecho do log no registro da queda, inclusive nas quedas antigas que o `crm.log` ainda alcança. O vigia passou a anotar o código de saída explicado, a memória e o disco livres e se a máquina matou programas por falta de memória. Queda em que o CRM já estava parado antes de a máquina reiniciar ganhou nome próprio (**CRM parou antes de a máquina reiniciar**). **Saúde do CRM** mostra o **Religamento automático** (vigia e checagem por minuto), com aviso nos Logs se um deles parar. **Logs mais limpos:** figurinha favorita vencida é tentada uma vez só e não vira erro; "Telefone do contato sem WhatsApp", "Outro programa está na porta do CRM" e "A VPS não respondeu à Cloudflare (52x)" ganharam nome. Sem mudança no banco. Prompt do pedido em `docs/prompts/0.52.0-quedas-e-lembretes.md`.

**Versão 0.51.0:** **Dia, hora e link das reuniões do formulário vêm direto do Yay! Forms, sem Google Agenda.** O código que o webhook manda no lugar do horário é a chave da reserva no Yay! Forms. Com o **token da API** (o mesmo que busca os nomes dos formulários, em **Configurações → Administração → Yay! Forms**), o CRM pergunta o que é esse código segundos depois do agendamento e a cada 5 minutos, e traz dia, hora, link do Meet, remarcações e cancelamentos (com o motivo). A ligação é pelo código exato: não depende de nome nem de e-mail. Reuniões que já estavam sem horário são completadas ao colar o token ou ao atualizar. O card mostra quantas estão sem horário, a última conferência e o erro, se houver. **Saiu** a tela do Google Agenda da 0.50.0 (ninguém precisa mais criar projeto no Google Cloud). Só leitura: o CRM não muda nada no Yay! Forms. A consulta não está na documentação pública da API; se o Yay! Forms mudar, a reunião continua aparecendo como **Agendou**, sem horário, e o erro vai para os Logs. Banco: migração 038 (apaga a chave do Google, se alguém guardou). Prompt do pedido em `docs/prompts/0.51.0-horario-pelo-yayforms.md`.

**Versão 0.50.0:** **O CRM entende a reunião marcada pelo próprio Yay! Forms.** O formulário agora agenda direto no Google Agenda, mas o webhook manda só um código no lugar do horário. **Pelo webhook:** formulário enviado com o horário escolhido vira reunião no CRM na hora — o lead vai para **Reunião agendada**, o cartão mostra **Agendou**, a Alice sabe que ele agendou (e não inventa o horário), a notificação sai e as estatísticas contam. O código não aparece mais nas respostas. **Pelo Google Agenda** (opcional, em **Configurações → Meu ambiente → Google Agenda**): o CRM lê a agenda a cada 5 min (e segundos depois de cada agendamento) e traz dia, hora, link do Meet, remarcações e cancelamentos; daí em diante lembretes, no-show e a lista de **Reuniões** funcionam como no Calendly. Só leitura; eventos que não são de leads do formulário são ignorados; a chave fica cifrada no servidor. A lista de **Reuniões** ganhou a seção **Agendou, falta o horário**. Quem já tinha agendado por formulário nos últimos 60 dias é recuperado ao atualizar, sem mandar mensagem a ninguém. O Calendly continua funcionando igual. *(Na 0.51.0 o horário passou a vir direto do Yay! Forms.)* Banco: migração 037 (só acrescenta). Prompt do pedido em `docs/prompts/0.50.0-agendamento-yayforms.md`.

**Versão 0.49.1:** **Cada um vê só os grupos e contatos do próprio WhatsApp.** O kanban de grupos ainda mostrava os grupos de todos os números para todo mundo (sobra de antes dos ambientes, 0.43.0). Agora aparecem só os grupos dos números do ambiente aberto: os que o celular participa e os que têm conversa guardada por aquele número. A lista vem do próprio WhatsApp cerca de 20 segundos depois que o número conecta (no máximo uma vez a cada 6 horas), então saem também os grupos antigos em que o celular não está mais e que não têm conversa no CRM. Grupo com dois números da empresa aparece para os dois, cada um com a sua prévia e as suas não lidas, e os comentários da equipe continuam visíveis para quem tem o grupo. O servidor recusa grupo, comentário e arquivo de outro ambiente mesmo chamando a API direto. **Selene e Disparos:** a lista e a busca de grupos, a busca de contatos, a consulta livre ao banco e o nome sugerido para um telefone digitado também ficam presos ao ambiente. Banco: migração 036 (só acrescenta; nenhuma conversa, coluna, tag ou comentário é apagado).

**Versão 0.49.0:** **Direct do Instagram simples, grátis e dentro da VPS.** Aba **Instagram → Conectar**: digite o @ e a senha e o CRM entra na conta, cria o perfil, liga o Direct e importa as conversas sozinho. Se o Instagram pedir código ou confirmação, a página dele aparece na própria aba. A senha não é guardada. O CRM lê a caixa a cada ~45 s e as **solicitações** a cada ~3 min, e você e a Alice respondem texto, foto, vídeo e áudio **sem prazo de 24 h**. **Limpeza:** saiu toda a conexão antiga (app da Meta, chave secreta, webhook, login do Facebook, links públicos de arquivo, busca pela API oficial, proxy e o motor instagrapi) e o cartão "Instagram" de Configurações → Administração. As **estatísticas** (desempenho, comentários, anúncios e relatórios) continuam opcionais e pedem só um token da Meta, no fim da aba Conectar; o que já estava salvo é aproveitado. Saíram também os números que só o webhook trazia (conversa vinda de anúncio e as colunas "no CRM" dos anúncios). Não é oficial: o Instagram pode pedir verificação ou restringir a conta. Veja [Instagram](#instagram).

**Versão 0.48.0:** **Modelos de IA atualizados em todas as telas.** Todas as listas de modelo do CRM (Alice SDR, playbook, follow-up e "Aprender meu jeito", Organizador e "Criar com IA", assistente pessoal com chat, agendados e leitura do CRM, relatórios do Instagram) passam a oferecer **Claude Opus 5.6**, **Claude Sonnet 5.6** e **Claude Fable 5.2**, no lugar de Opus 5.5, Sonnet 5.5 e Fable 5.1. O **Claude Haiku 5.5** continua: é o mais recente da linha econômica. Opus e Sonnet mantêm o preço; o Fable ficou mais barato (US$ 8 / 40 por milhão de tokens, antes US$ 10 / 50). **Não precisa reconfigurar nada:** quem tinha um modelo antigo escolhido passa sozinho para o novo da mesma linha, inclusive nos agendados e no `.env`; o histórico continua mostrando o modelo que foi usado na época. No chat da assistente, o limite de cada resposta dobrou, porque os modelos novos sempre raciocinam antes de responder e isso conta no limite. Nada muda no banco.

**Versão 0.47.0:** **Arquivos nos comentários da equipe.** Na ficha do grupo (WhatsApp → **Grupos**), os comentários ganharam o botão **Anexar arquivo**: PDF, TXT, Word, planilha, imagem ou qualquer outro tipo, até **10 por comentário** e **100 MB cada** (o mesmo limite do WhatsApp, `WHATSAPP_ENVIO_MAX_MB`). Também dá para arrastar o arquivo para a caixa do comentário, e o texto é opcional. O arquivo fica guardado no CRM e **toda a equipe com acesso ao WhatsApp baixa quando quiser**, com o nome original; PDF e imagem também abrem em outra aba ao clicar no nome. O cliente não recebe nada. Apagar um arquivo: quem escreveu o comentário ou o administrador; apagar o comentário apaga os arquivos dele. Ficam em `../arquivos/grupos/` — o backup automático antes de cada atualização copia só o banco, não os arquivos.

**Versão 0.46.0:** **Fim das quedas do WhatsApp a cada 50 minutos, localização do lead e números que batem.** **Quedas:** o WhatsApp passou a entregar os status dos contatos num formato que a biblioteca não conhecia; sem confirmação de recebimento, ele derrubava a conexão a cada 50 minutos. O CRM agora confirma (sem abrir nem guardar os status). Cada queda fica nos **Logs** com os minutos conectado, o último pedido feito ao celular e o motivo, e o número mostra **quedas nas últimas 24 h** comparadas com as 24 h anteriores. **Importação do histórico:** interruptor por número (**Importar histórico automaticamente**); a conversa em que o celular não responde é pulada por 24 h, em vez de travar todas as outras. **A Alice não desiste do lead** quando o número cai no meio do envio: espera reconectar, manda só o que faltou e só passa para a equipe depois de 60 minutos sem conexão. **Lembrete de reunião só depois de 10 minutos de silêncio** na conversa (configurável de 1 a 60 em **IA → Follow-up e lembretes**); se a conversa não parar até a hora, a ficha avisa e oferece **Colocar o link na mensagem**. **Localização do lead** (cidade, estado, país e CEP) que o Yay! Forms registra: junto das UTMs na ficha e, resumida, no cartão. **Formulário incompleto** não aparece mais como completo. **Reunião que chega antes do formulário** não cria mais cartão duplicado; nos pares antigos, a reunião e o e-mail vão para o lead do formulário e o cartão que sobra fica com uma nota (nada é apagado). **Estatísticas:** reuniões contam pela data em que foram marcadas; leads importados em lote contam pela data em que a pessoa entrou e ficam fora do tempo da 1ª resposta; o funil para no ganho e conta No-show e colunas sem papel só por quem passou por elas; no ranking, realizadas e no-show contam pela data da reunião. **Kanban:** **Fechado** e **Perdido** mostram "6 de 12" e o botão **Ver antigos**; os contadores do topo ignoram essas duas colunas e o filtro mostra o mesmo número do botão; a busca acha com ou sem acento e maiúscula; **Editar etapas** abre com a contagem atual. **Também:** o botão voltar do navegador troca de tela dentro do CRM; o aviso "A IA passou um lead" some em 15 segundos e não cobre a caixa de resposta; a Alice recebe as perguntas já respondidas na conversa inteira e não pergunta de novo. Banco: migrações 031, 032 e 033 (só acrescentam). Prompt do pedido em `docs/prompts/0.46.0-auditoria.md`.

**Versão 0.45.0:** **Login seguro: esqueci a senha, dois fatores e olho nas senhas.** **Esqueci minha senha** na tela de entrada: a pessoa digita o e-mail, recebe um **código de 6 dígitos** (vale 10 min, 5 tentativas, até 3 códigos por hora e 8 por dia) e cria a senha nova; os outros aparelhos saem da conta e ela recebe um aviso por e-mail. O código **nunca vai para o navegador** (nem na aba Rede do F12), não aparece em log e no banco fica só o HMAC dele; o envio exige conexão criptografada; só funciona no navegador que fez o pedido; e a resposta é igual para e-mail com e sem conta. **Dois fatores** em **Configurações → Meu ambiente → Minha conta → Dois fatores**: cada pessoa liga o seu com um aplicativo autenticador (QR code) e guarda 8 códigos reserva; 5 erros seguidos bloqueiam por 15 min (dobra a cada bloqueio). Perdeu o celular: o ADM remove em **Administração → Equipe → Acesso**, ou pelo terminal com `./scripts/remover-2fa.sh`. **Olho** no canto direito de todos os campos de senha. **Precisa configurar uma vez:** **Configurações → Administração → E-mail do CRM** (Gmail com senha de app, Hostinger, Titan ou outro SMTP); o CRM confere o login antes de salvar e guarda a senha cifrada. **Equipe:** o botão "Senha" virou **Acesso** (e-mail, senha nova e dois fatores da pessoa); trocar a própria senha ou o próprio e-mail agora sempre pede a senha atual. **Brechas fechadas (F12):** quem não tem nenhuma tela de leads liberada conseguia ler leads, reuniões e telefones chamando a API direto; agora o servidor recusa. A lista da equipe não manda mais o e-mail de login dos colegas para quem não é gestor. Um teste novo chama **todas** as rotas do CRM sem login, com login pela metade e sem permissão, e falha se alguma nascer aberta. Três bibliotecas com falhas conhecidas foram atualizadas (`body-parser`, `ws` e `qs`). Banco: migração 030 (só acrescenta).

**Versão 0.44.1:** **Foto de cada pessoa nos grupos.** Nos áudios de voz de um grupo, a foto ao lado do player era a do grupo para todo mundo; agora é a foto de perfil de quem mandou o áudio (ou as iniciais, se a pessoa não tem foto ou a deixa privada). Vale na aba WhatsApp, no kanban de grupos e na ficha do lead. Participante que chega só pelo identificador interno do WhatsApp (LID) tem a foto buscada também pelo número de telefone, quando o CRM conhece. Nada muda no banco.

**Versão 0.44.0:** **Visual reorganizado: nada cortado ou sobreposto, botões e abas iguais em todas as telas.** Só aparência e posição — nenhum botão mudou o que faz, e servidor e banco não mudaram. **Topo:** as abas ganharam ícone no computador e o lado direito virou um grupo só (ambiente, Modo Live, **botão de engrenagem para as Configurações** — antes só no menu da foto — e a sua foto); no menu da foto, **Sair** fica separado. **Kanban:** a barra virou duas linhas claras — em cima **buscar e filtrar** (busca com lupa, Reuniões, Filtros, Responsável, WhatsApp) e as **ações** à direita (Campos, Selecionar, Editar etapas, Novo lead; em telas menores só o ícone); embaixo a **situação dos leads** (sem resposta, IA chamou você, aguardando o lead/resposta/fechar, nunca contatados, sem contato, com o número em destaque) e a **ordem dos cartões** à direita. Antes eram 2–3 linhas misturadas. No tablet o **Novo lead** fica ao lado da busca. **Cartões:** véu escuro leve no vidro (lê bem por cima do logo 3D, que continua aparecendo), nome em destaque e o resto em peso normal, etiquetas um pouco maiores e selos de reunião/sem resposta com contorno que recorta o cartão de baixo. **Todas as páginas** (IA, Disparos, Estatísticas, Instagram e Configurações) têm o mesmo cabeçalho: título à esquerda e as abas da página à direita, num controle único (antes cada tela tinha um estilo e um tipo de letra). **Botões, chips, abas e campos** com um tamanho só e cantos de quadrado suave; o botão não "incha" mais ao passar o mouse (o texto tremia). **Corrigido:** ficha do lead com "Aguardan…"/"Não comparec…" cortados (agora o nome inteiro; na ficha estreita, ícone em cima); texto de ajuda da caixa de mensagem quebrando em duas linhas; no WhatsApp o botão ⋮ (favoritas, arquivadas, etiquetas, atalhos) sumia pela borda — o cabeçalho da lista virou duas linhas; cartão de contato com nome e telefone grudados; no celular a barra de baixo cortava "Métricas" (e encolhia ao abrir IA/Disparos), "Trocar minha senha" saía do cartão e os períodos das Estatísticas ficavam por cima dos números; no tema claro do WhatsApp, botões, chips e etiquetas com texto claro sumindo no branco. **Leveza:** sombras mais simples em botões, chips e cartões (antes 5–10 camadas por elemento) e sombra de texto só onde há o logo atrás; medido com `scripts/perf/medir.mjs` no mesmo computador, o kanban com o mouse se mexendo gasta ~11% menos processador e as outras telas ficaram iguais. Arquivo novo `web/src/refino.css` (carregado por último). Prompt do pedido em `docs/prompts/0.44.0-visual.md`.

**Versão 0.43.0:** **Ambientes: cada pessoa tem o seu CRM dentro do CRM.** Corrige o problema de a Alice SDR do Marcelo (com o jeito e o contexto dele) atender no WhatsApp do Rodrigo. Agora **cada pessoa tem o seu ambiente**: WhatsApp(s), Alice SDR (apresentação, playbook, diretrizes, horários, modo, travas), follow-up, lembretes, kanban (colunas e leads), organizador, Calendly, Selene e estatísticas. **Regra de ouro: uma IA por número** — cada número de WhatsApp tem **um ambiente dono** e só a Alice dele envia por ele, e só com **"Alice atende neste número"** ligado; a trava é conferida **imediatamente antes de cada envio automático** (Alice, follow-up, lembrete, disparo, Selene) e, se negar, nada sai e o motivo vai para os Logs (**Envio automático bloqueado**). A IA nunca mais usa "qualquer número conectado" como reserva. **Cargos:** **ADM** (Marcelo e Rodrigo, mesmo poder, abrem todos os ambientes), **Gerente** (cadastra funcionários com no máximo as permissões que tem e libera acessos) e **Funcionário** (o próprio ambiente e o que um ADM/gerente liberar). **Seletor de ambiente no topo** (quem abre mais de um): trocar recarrega a aba naquele ambiente — cada aba do navegador pode ficar num ambiente — e uma **faixa azul** avisa "Você está no ambiente de X" com **Voltar para o meu**; abrir o ambiente de outra pessoa fica registrado. **Equipe e integrações** se divide em **Meu ambiente** (minha conta, números de WhatsApp, Calendly e **Base deste ambiente**: começar do modelo base ou copiar de outro ambiente marcando o que trazer) e **Administração** (equipe e cargos; ambientes com arquivar/reativar; **acessos** por ambiente com permissões; **números**: dono, Alice, rodízio e com quem é compartilhado — compartilhar dá atendimento humano, nunca a IA de lá; **perfis do Instagram**: dono e compartilhamento; **distribuição dos leads do Yay! Forms**: WhatsApp fixo, **rodízio** (posição guardada no banco) ou **onde o lead chamou** (espera X minutos e usa a reserva); **modelo base**; **registro de ações**; relatório da separação). **Lead:** botão **Transferir para outro ambiente** (o cartão vai inteiro; a Alice e o follow-up da origem param; opção de a Alice do destino fazer o 1º contato), selo **"Também está no ambiente de X"** quando o mesmo contato é lead em outro ambiente que você abre, e **Conversa anterior** (só leitura) com as mensagens trocadas por números de outro ambiente. Reunião do Calendly de lead que está em outro ambiente gera aviso (nunca move sozinho). **Chave da API:** chave **global** da empresa (ADM) ou **própria do ambiente** (o gasto sai dela). **Estatísticas:** visão do ambiente, de outro ambiente ou **Todos** (soma + **ranking por pessoa**). **Selene:** cada um tem a sua e ela só enxerga o ambiente do dono (inclusive na consulta livre ao banco). **Notificações:** cada pessoa recebe as do seu ambiente; ADM/gerente escolhem de quais outros ambientes querem receber. Grupos e comentários dos grupos continuam da equipe toda. **Pessoa desativada:** o ambiente é arquivado (nada é apagado), a Alice para nos números dela e os leads em aberto podem ir para outro ambiente. Permissão nova **Configurar o ambiente**. **Migração (029, só acrescenta):** cada pessoa ganha o seu ambiente; o do **Marcelo é o principal** e fica com todos os dados de antes; o número do Rodrigo passa a ser do ambiente dele (achado pelo nome do número) com a Alice **desligada**; conversas da Alice, follow-ups e campanhas que usavam número de outro ambiente são **pausados** (lista guardada em `_ambientes_029_canceladas`); as mensagens dos números de outros ambientes deixam de ficar ligadas aos leads do principal (ligações guardadas em `_ambientes_029_ligacoes`); o relatório sai nos Logs (**Ambientes separados**) e em Administração. O Rodrigo começa do zero no ambiente dele. Rotas novas em `/api/ambientes` (lista, `admin`, acessos, `numeros/:id`, `ig-perfis/:id`, `distribuicao`, `modelo`, `aplicar-modelo`, `copiar-de`, `arquivar`/`reativar`, `auditoria`, `relatorio`, `transferir-lead`, `destinos`) e `GET /api/leads/:id/historico-anterior`; `PATCH /api/whatsapp/numeros/:id` aceita `ia_atende` e `rodizio`; `GET /api/auth/me` traz `ambiente`; `GET /api/estatisticas?visao=todos|<id>`. Prompt do pedido em `docs/prompts/0.43.0-ambientes.md`.

**Versão 0.42.0:** **Conversa dentro do kanban de grupos, kanban de cada usuário e visto só ao responder.** **Conversa no kanban de grupos:** clicar no cartão abre a conversa do grupo ali mesmo (ler, ouvir áudios, ver documentos e responder, com tudo do chat: emojis, anexos, áudio, responder citando, menções), com a ficha do grupo ao lado (coluna, tags, comentários, ocultar) — não precisa voltar para a tela de conversas. A ficha recolhe pelo botão do topo do chat (fica lembrado); o botão ↗ abre o grupo na tela de conversas. Em tela média o painel abre por cima do kanban; no celular a conversa ocupa a tela e a ficha abre por cima. **Seletor de WhatsApp no kanban de grupos** (o mesmo da tela de conversas): as não lidas dos cartões são as do número escolhido (antes, num grupo com os dois números, a mensagem contava em dobro) e a conversa responde por ele; com o grupo nos dois números dá para trocar no topo do chat. **Kanban de cada usuário:** colunas, tags, a ordem dos grupos e os ocultos passam a ser de cada pessoa (selo "Só seu" no topo); os **comentários continuam da equipe** (todos veem). Quem já usava recebeu uma cópia do kanban como estava; usuário novo começa só com "Novos grupos". **Visto só ao responder:** abrir a conversa (aba WhatsApp, ficha do lead no kanban ou kanban de grupos), ouvir áudio e abrir documento **não marcam como lida nem mandam o ✓✓ azul**; o "não lida" continua até alguém **enviar uma mensagem** na conversa (texto, arquivo, áudio, figurinha, enquete, contato, localização ou encaminhada) — aí as recebidas **daquele WhatsApp** viram lidas e o contato recebe o ✓✓ azul por ele (o outro número continua com as dele não lidas). "Marcar como lida" no menu ⌄ continua funcionando. Envios automáticos (disparos, IA, lembretes) não marcam. Banco: tabelas novas `wa_gk_colunas`, `wa_gk_cards`, `wa_gk_tags`, `wa_gk_card_tags` (migração 028, copia o kanban antigo para cada usuário e não apaga as tabelas de antes). As rotas de `/api/grupos` são as mesmas, agora por usuário; `GET /api/grupos` traz `numeros` em cada cartão. Prompt do pedido em `docs/prompts/0.42.0-chat-no-kanban-de-grupos-e-visto.md`.

**Versão 0.41.0:** **WhatsApps separados e apagar conversas do CRM.** **Separados:** na aba **WhatsApp** cada número tem as suas conversas — o seletor de número (ao lado de "Conversas") não tem mais "Todos os números": a lista, as mensagens, as não lidas, a busca, as favoritas e os dados do contato/grupo são só do WhatsApp escolhido, e o envio sai sempre por ele (sem escolher número na caixa de mensagem). O seletor mostra quantas conversas não lidas cada número tem (e um contador verde quando o outro número tem novidade). Trocar de número fecha a conversa aberta. Conversa aberta de outra tela (aviso de chamada, IA, kanban de grupos) abre no número em que ela existe. **Correção da mensagem repetida:** com os dois números no mesmo grupo, a mensagem que um mandava aparecia de novo como "recebida" pelo outro na mesma conversa; e a mensagem de um terceiro ficava guardada só para o número que recebeu primeiro. Agora cada número guarda a sua cópia e vê o grupo do seu jeito (reações, edições e "apagada para todos" valem para as duas cópias); ler no número 1 não marca como lida no número 2. A ficha do lead no kanban continua mostrando a conversa de todos os números junta. **Apagar do CRM** (não apaga do celular nem do WhatsApp do contato): **conversa inteira** pelo menu ⋮ do topo da conversa ou pelo menu ⌄ da lista → **Apagar conversa do CRM** (só do número escolhido); **mensagem a mensagem** pelo menu da mensagem → **Apagar do CRM**; **várias** em **Selecionar** → lixeira. Some de vez (mídias também saem do disco), pede confirmação e **não volta pela importação do histórico**; se chegar mensagem nova, a conversa aparece de novo só com ela. "Apagar para mim" continua existindo (só esconde). Permissão nova **Apagar conversas do CRM** (administrador sempre; membros só se liberados). **Correção:** o menu ⋮ do topo da conversa ficava atrás das mensagens e os itens de baixo (Arquivar, Fechar) não recebiam o clique. Banco: índice único da mensagem passa a ser por número (`wa_messages_unico_por_numero`) e tabelas novas `wa_apagadas` e `wa_conversas_apagadas` (migração 027, não apaga dados). Rotas novas: `GET /api/whatsapp/conversas/:chave/numeros`, `POST /api/whatsapp/conversas/:chave/apagar-do-crm`, `POST /api/whatsapp/mensagens/apagar-do-crm`; as leituras da conversa aceitam `?numero=`. Prompt do pedido em `docs/prompts/0.41.0-whatsapps-separados.md`.

**Versão 0.40.0:** **Kanban de grupos do WhatsApp.** Na tela de **WhatsApp**, botão **Grupos** ao lado de "Conversas" (antes do seletor de número): abre um kanban só com os grupos do WhatsApp, para organizar os grupos de clientes. Todo grupo entra sozinho na coluna fixa **Novos grupos** (o de mensagem mais recente primeiro); a equipe cria as próprias colunas (**Nova coluna**), renomeia (clique duplo ou menu ⋯), escolhe a cor, muda a ordem (mover para a esquerda/direita) e exclui (os grupos dela voltam para "Novos grupos", com tags e comentários). Arrastar o cartão leva o grupo para outra coluna e na posição que quiser (no celular, pela ficha → Coluna). Cada cartão mostra foto, nome, não lidas, tags, a última mensagem, o último comentário e quantos comentários tem. **Clicar no cartão abre a ficha do grupo:** botão **Abrir conversa do grupo**, coluna, **tags** (pôr/tirar; criar na hora com nome e cor — paleta pronta ou qualquer cor) e **comentários da equipe** (todos os usuários veem; quem escreveu ou um administrador edita/apaga; Ctrl + Enter envia). Botão **Tags** no topo para renomear, trocar a cor e apagar tags (mostra em quantos grupos cada uma está) e filtro por tag; busca por nome do grupo ou comentário. Grupo que não é de cliente pode ser **ocultado do kanban** (volta pelo botão "ocultos"). Nada disso muda no WhatsApp. Atualiza em tempo real para todos. Exige a permissão de ver o WhatsApp. Banco: tabelas novas `wa_grupo_colunas`, `wa_grupo_cards`, `wa_grupo_tags`, `wa_grupo_card_tags` e `wa_grupo_comentarios` (migração 026, só acrescenta). Rotas novas em `/api/grupos` (`GET /`, colunas, `PUT /cards/:jid/mover`, `PATCH /cards/:jid`, `PUT /cards/:jid/tags`, comentários e tags). Prompt do pedido em `docs/prompts/0.40.0-kanban-de-grupos.md`.

**Versão 0.39.0:** **Logs do sistema e erros com nome em português.** Nova aba **Equipe e integrações → Logs** (ao lado de **Notificações do app**; também no menu da sua foto → **Logs do sistema**), com tudo o que deu errado no CRM: erros, **quedas**, **reinícios** e avisos do WhatsApp, da IA, do Calendly, do Yay! Forms, do Instagram, das notificações, dos disparos e da própria tela. Cada erro ganhou um **nome em português** (catálogo com 75+ erros comuns em `server/src/catalogoErros.js` — ex.: "Timed Out" → **WhatsApp não respondeu a tempo**, "Bad MAC" → **Falha de criptografia do WhatsApp**, "fetch failed" → **Servidor sem acesso à internet**, 502 → **CRM fora do ar**), com **o que significa** e **o que fazer**; clique no registro para ver também a mensagem original, a rota, a pessoa, o código e o detalhe técnico, e **Copiar detalhes** para mandar para correção. O mesmo erro repetido em seguida vira uma linha só com **×N**. No topo, a **saúde do CRM agora** (há quanto tempo está no ar, versão, memória do CRM e da máquina, disco livre, tamanho do banco, status de cada número do WhatsApp), contadores de **erros e avisos nas 24 h** e **quedas e reinícios em 7 dias** (clique para filtrar) e **o que mais se repetiu**. Filtros por período (1 h a 30 dias), tipo (problemas, erros, quedas e reinícios, avisos, tudo), origem e busca (acha também pelo nome em português). Embaixo, o **Guia de erros** com todos os nomes, o que significam e o que fazer. Bolinha vermelha na aba quando chegam erros ou quedas novos. **Quedas:** a cada minuto o CRM grava "estou vivo"; ao ligar, se a execução anterior não se despediu, registra **CRM desligou sem avisar** (falta de memória, processo morto) ou **Servidor (VPS) foi reiniciado**, com a memória no último sinal e quanto tempo ficou fora; erro grave vira **CRM caiu e reiniciou** com a causa; registra também **CRM ligou**, **desligado normalmente** e **atualizado** (de/para), e **Memória alta**. Quedas e reconexões de cada número do WhatsApp também entram (com o código do WhatsApp). **Erros na tela:** a mensagem técnica em inglês dá lugar ao nome + o que fazer (o original fica entre parênteses). **Correção do "Erro 502":** quando o WhatsApp recusava uma mensagem, o CRM respondia 502 com a explicação e o proxy da VPS trocava a resposta pela própria página — a tela só mostrava "Erro 502". Agora erros do CRM saem como 424 com a explicação inteira (ex.: "WhatsApp não respondeu a tempo: tente reenviar…"), e erros 5xx escritos para a tela (ex.: "O WhatsApp não aceitou a mensagem") não viram mais "Erro interno". Um **502 na tela** passa a significar só uma coisa: o CRM estava fora do ar — e a tela anota isso (e "sem conexão" e travamentos da própria tela) e manda para os logs quando o CRM volta. Senhas, tokens e chaves são cobertos antes de gravar; o Modo Live cobre nomes e telefones na tela de logs. Os registros ficam **30 dias** (`LOGS_DIAS` no `.env`). Permissão nova **Logs do sistema** (administrador sempre vê; membros só se liberados); apagar os logs, só administrador. Banco: tabela nova `logs_sistema` (migração 025, só acrescenta). Rotas novas: `GET /api/logs`, `GET /api/logs/resumo`, `GET /api/logs/novos`, `GET /api/logs/catalogo`, `POST /api/logs/navegador`, `DELETE /api/logs`. Prompt do pedido em `docs/prompts/0.39.0-logs.md`.

**Versão 0.38.0:** **Filtro "aguardando o lead responder" e marcadores em massa no kanban.** Chip novo na barra do kanban **"N aguardando o lead"** (e opção **"Aguardando o lead responder"** em **Filtros → Situação**): mostra os leads em que **a última mensagem foi sua, da equipe ou da Alice** e o lead ainda não respondeu (ligações não contam; só etapas em andamento). É o contrário de "sem resposta". Na tela de **WhatsApp**, filtro **"Aguardando o lead"** com a mesma regra (só conversas de leads). **Seleção em massa:** com cartões selecionados (**Selecionar** ou Ctrl/⌘ + clique), a barra de baixo ganha o menu **Marcadores**: **Aguardando resposta**, **Aguardando fechar**, **Não compareceu**, **Colocar no follow-up** e **Tirar do follow-up** (cada um com a opção de tirar/desfazer). Quem já está no estado pedido não muda (quem já está no follow-up continua do toque em que está, sem recomeçar); quem não pode (ex.: follow-up sem telefone ou em Fechado/Perdido) é pulado e o aviso diz quantos e por quê. "Colocar no follow-up" e "Não compareceu" pedem confirmação. Rota nova: `POST /api/leads/em-massa/marcador` (`ids`, `marcador` = aguardando | fechando | noshow | followup, `ativo`). Sem migração. Prompt do pedido em `docs/prompts/0.38.0-aguardando-lead-e-marcadores-em-massa.md`.

**Versão 0.37.0:** **A Alice aprende o seu jeito de fazer follow-up e lê a observação do cartão (sigilosa).** Em **IA → Follow-up e lembretes**, cartão novo **Aprender meu jeito de fazer follow-up** (só administrador): uma IA — com o **modelo Claude que você escolher** (nasce no Opus) — lê as conversas dos últimos N dias (nasce 90), acha os **follow-ups que você e a equipe mandaram à mão** (mensagem humana depois de 12 h sem resposta do lead, ou 48 h depois que o lead parou numa mensagem dele; automáticas da Alice, follow-ups, lembretes e disparos não contam), vê **quais tiveram resposta em até 7 dias** e, para cada um, lê também **o que o lead respondeu no Yay! Forms** e **a observação do cartão** (só como contexto). Antes de gastar, a tela mostra quantos follow-ups existem no período e a taxa de resposta. Ela escreve o guia **"seu jeito de fazer follow-up"** (tom, ângulos variados, o que muda de 1 dia para semanas, como usa formulário/reunião/etapa, o que trouxe resposta, 10–15 aberturas diferentes, o que nunca fazer), que cai no campo para **revisar e salvar** — nada é aplicado sozinho. **Atualizar com os novos** lê só os follow-ups feitos depois do último estudo e complementa (ou diz que nada mudou). Com **"Usar este jeito"** ligado, o texto entra no prompt da Alice antes de cada toque. **Observação do cartão:** com **"Ler a observação do cartão"** ligado (nasce ligado), cada toque recebe a observação marcada como **SIGILOSA**: a Alice usa só para escolher o ângulo e é proibida de citar, resumir ou insinuar o que você escreveu e de passar qualquer informação interna. Toda mensagem é **conferida antes de sair**: se repetir trecho da observação (5 palavras seguidas, frase curta ou número dela que o lead não disse), ela reescreve uma vez; se repetir de novo, **não envia** (conta como falha). No estudo, linhas do guia que repetirem observações também são cortadas. Tudo é anonimizado antes de ir à IA. Rotas novas: `GET /api/ia/followup/estudo/previa`, `POST /api/ia/followup/estudo`, `POST /api/ia/followup/estudo/dispensar`. Sem migração (configuração em `ia_followup`). Prompt do pedido em `docs/prompts/0.37.0-followup-meu-jeito.md`.

**Versão 0.36.0:** **Lembretes de reunião para a equipe no celular.** Além do aviso de **"Nova reunião agendada"**, os mesmos aparelhos (pessoas ativas com acesso ao kanban e notificações ligadas) agora recebem **"Lembrete: reunião em X"** antes de cada reunião do Calendly — com nome do lead, dia, hora, nicho e, no Android/computador, o botão **Entrar na reunião** quando há link. Em **Equipe e integrações → Notificações do app → Lembretes antes da reunião** (só administrador): interruptor geral (nasce **desligado**); lembretes prontos de **7 dias, 3 dias, 24 h, 12 h, 6 h, 3 h, 1 h e 30 min antes**, cada um com seu liga/desliga (24 h, 3 h e 30 min nascem marcados); **criar lembretes com outro tempo** (de 5 min a 30 dias, em minutos, horas ou dias — os criados podem ser apagados); e **janelas de horário** com nome e horário por dia da semana (nasce a janela **Horário comercial**, copiada do horário da aba IA → Primeiro contato), para escolher em cada lembrete **em qual janela ele pode chegar** ou "Qualquer horário". Lembrete que cairia fora da janela é **adiantado ou atrasado para dentro dela** (o que mexer menos, sem passar da reunião e sem ficar colado em outro lembrete) — ou **não sai**, se escolher "Não enviar". Cada lembrete sai uma vez por reunião (reagendou: valem para o novo horário); reunião cancelada ou no-show não avisa; quem agendou depois do momento de um lembrete não recebe aquele; se o servidor ficar fora do ar, só sai o lembrete mais perto da reunião (os atrasados demais são pulados). A lista **Próximas reuniões** mostra quando cada lembrete vai chegar (* = ajustado) e quais não saem. O **teste de notificação** ganhou o campo **Tipo de aviso** (reunião agendada ou qualquer lembrete ligado) e o histórico mostra qual lembrete saiu. Banco: tabela nova `push_lembretes` (migração 024, só acrescenta). Prompt do pedido em `docs/prompts/0.36.0-lembretes-equipe.md`.

**Versão 0.35.0:** **Lembretes só no horário comercial, Alice sem repetição e tela de follow-up reorganizada.** **Lembretes de reunião nunca mais fora do horário comercial:** antes, o "12 h antes" de uma reunião às 15h saía às 3h da manhã e o de uma reunião às 11h, às 23h. Agora os lembretes só saem dentro do **horário comercial da aba Primeiro contato** (ou de um **horário próprio dos lembretes**, com janela e dias, em IA → Follow-up e lembretes → Horário dos lembretes). Um lembrete que cairia fora do horário é **atrasado ou adiantado** para dentro dele (o que mexer menos) sem encostar no lembrete seguinte — ex.: o de 3h da manhã vai para a abertura do expediente, o das 23h vai para o fim do expediente da véspera; se não couber, é pulado. A lista "Próximas reuniões" mostra o horário em que cada lembrete vai sair (* = ajustado) e quais não saem por cair fora do horário. Número na lista de bloqueio dos disparos não recebe lembrete. **Alice sem repetição:** ela não diz "boa tarde"/"bom dia" de novo para quem ela, a equipe ou a saudação automática já cumprimentou no mesmo dia (nem na 1ª mensagem dela quando a saudação automática já saiu), e não repete frases que já foram ditas na conversa — o pedido ao modelo avisa que o cumprimento já foi feito e lista as frases usadas, e uma rede de segurança tira o cumprimento repetido do começo dos balões e descarta balão igual a uma mensagem que já saiu (vale também para a Alice do Instagram, para o follow-up e para o simulador). **Tela IA → Follow-up e lembretes reorganizada:** os botões dos leads em follow-up não ficam mais um em cima do outro nem saem do cartão (cada lead virou um item com os botões **Conversa**, **Testar** e **Tirar** numa linha própria), os horários da janela não invadem mais os dias da semana, dias viraram pílulas, cada toque/lembrete tem um interruptor, a troca horas/dias do prazo de um toque não muda mais o prazo sozinha (antes, escolher "dias" no toque de 24 h virava 4 dias e travava o salvamento), a caixa "Quando o lead responder…" voltou a ficar ao lado do texto e a barra **Salvar alterações** fica presa no rodapé enquanto houver mudança. No celular a tela não estoura mais para o lado. Na ficha do lead, no celular, os marcadores mostram o texto inteiro (sem "Aguardan…").

**Versão 0.34.0:** **CRM mais leve: menos calor e bateria no Mac, com o mesmo visual.** Medido antes e depois com o mesmo roteiro (relatório completo em `scripts/perf/RELATORIO.md`): na tela de WhatsApp o uso de processador caiu **~80% parado ou rolando** e **~50% mexendo o mouse**, e a tela ficou mais fluida; no kanban o trabalho da página caiu **≈3×** com o mouse se mexendo e **≈35×** parado; com a aba parada, as conferências automáticas com o servidor passaram de ~6–10 por minuto para nenhuma (o tempo real já avisa as mudanças). **O que mudou:** o **logo 3D do kanban é desenhado uma vez e fica parado** (antes era redesenhado ~20 vezes por segundo enquanto o mouse se mexia, e cada quadro obrigava o navegador a refazer o vidro de todas as colunas); na tela de entrada ele continua animado. O **desfoque do vidro fica só onde há algo atrás para desfocar** (colunas sobre o logo 3D, janelas, painéis e menus que abrem por cima); nas outras telas, atrás dos painéis só existe o degradê parado do fundo, então o desfoque não mudava a imagem e era o maior gasto medido. Vidro dentro de vidro (barra do chat, caixa de digitação, avisos da ficha) saiu. A **refração SVG** das bordas fica desligada (e, ligada, usa uma passada só em vez de três). Cartões do kanban fora da área visível da coluna não são desenhados, e o modo 3D fica só no cartão sob o mouse. Um único ouvinte de mouse para a página inteira (antes eram três). **Nova seção Equipe e integrações → Aparência e desempenho** (vale para este navegador): **Fundo animado** (logo do kanban flutuando e seguindo o mouse, agora com material mais leve, menos estrelas e pausa com janela aberta, rolagem ou arrasto) e **Efeitos de vidro avançados** (refração e desfoque em todos os painéis) — os dois desligados por padrão; ligados, o CRM volta a ser como era. **Rede:** "digitando…" na lista de conversas atualiza na tela sem buscar todas as conversas de novo (antes cada aviso de presença, inclusive de grupos, recarregava a lista); mensagens favoritas só recarregam com aviso da conversa aberta; mensagens de grupo não recarregam mais o kanban; as conferências de segurança (lista de conversas, conversa aberta, kanban, contadores do topo, Instagram, status do Calendly) passam a ser a cada 2–5 min com o tempo real funcionando (30 s se ele cair) e param com a aba escondida. Nenhuma mudança no servidor, no banco ou nas regras. Para medir de novo: `scripts/perf/medir.mjs` (instruções no topo do arquivo). Prompt completo do pedido em `docs/prompts/0.34.0-desempenho.md`.

**Versão 0.33.0:** **Follow-up da Alice SDR, lembretes de reunião e ficha mais enxuta.** Nova aba **IA → Follow-up e lembretes**. **Follow-up:** na ficha do lead, logo abaixo dos marcadores, dois botões lado a lado — **Colocar no follow-up** e **Tirar do follow-up**. Quem entra na lista recebe até **11 toques** da Alice (**24 h, 48 h, 72 h, 5, 8, 15, 21, 30, 45, 60 e 90 dias**, contados da entrada na lista). Antes de cada toque ela **lê a conversa inteira** (com áudios transcritos), o formulário do Yay! Forms, a reunião do Calendly (marcada, passada ou no-show), a etapa do kanban, o playbook, as diretrizes e os follow-ups que já mandou, e escreve uma mensagem curta e nova no tom da conversa; se perceber que o lead pediu para parar ou já fechou, não envia e encerra. **O follow-up quebra na hora em que o lead responde** (e é conferido de novo logo antes de cada envio, cobrindo o que chegou com o WhatsApp offline); opcionalmente acende "Aguardando sua resposta". Tudo personalizável: ligar/desligar, prompt do follow-up, modelo Claude, e em cada toque o prazo, a orientação para a IA e um **texto fixo opcional** (variáveis `{nome}`, `{empresa}`, `{atendente}`; versões separadas por `---`). Botão **Testar** escreve o próximo toque de um lead sem enviar. **Travas anti-ban:** janela de horário e dias da semana, máximo de follow-ups por dia, intervalo aleatório entre um e outro, variação do horário de cada toque, mínimo de horas entre dois toques no mesmo lead, espera depois de mensagem da equipe, "digitando…" proporcional ao texto, número na lista de bloqueio / lead em Fechado ou Perdido não recebe — e valem também as travas da Alice (limites por hora e 24 h, descanso, freio de falhas). A Alice, o follow-up e os lembretes agora **escrevem um de cada vez** no número. Cartão do kanban ganha o selo **Follow-up N/11** e o histórico registra cada toque. **Lembretes de reunião:** a Alice avisa o lead **3 dias, 24 h, 12 h, 3 h e 30 min antes** da reunião do Calendly, **mesmo que alguém da equipe esteja conversando com ele**. Cada lembrete sai uma vez por reunião (reagendou: valem para o novo horário); quem agenda em cima da hora só recebe os que vêm depois do agendamento; reunião cancelada ou no-show não recebe. Textos editáveis com `{nome}`, `{quando}`, `{dia}`, `{data}`, `{hora}`, `{link}`, `{evento}` (versões com `---`; sem link, a frase do link sai sozinha). **O link do Meet mandado no lembrete não conta como prova de reunião feita** (o no-show automático continua funcionando). **Ficha mais enxuta:** "Aguardando resposta", "Aguardando fechar" e "Não compareceu" viraram uma faixa de três botões menores (acesos quando ligados; clicar de novo desliga) com o detalhe numa linha só. Os dois recursos nascem **desligados**: ligue na aba nova. Prompt completo do pedido em `docs/prompts/0.33.0-followup-e-lembretes.md`.

**Versão 0.32.1:** **No-show respeitado: o lead só vai para "Aguardando proposta" com prova de que a reunião aconteceu.** A prova é um **link do Google Meet** na conversa do WhatsApp com o lead ou uma **ligação atendida** no WhatsApp entre você e ele (ligação perdida, recusada ou não atendida não conta). O horário do Calendly passar não basta mais, e a IA dizer que "a reunião aconteceu" também não. **Reunião que passou sem link nem ligação atendida vira No-show sozinha** (15 min depois do fim; só para quem ainda está em "Reunião agendada" ou antes — quem você já levou adiante fica onde está). **Arrastar o cartão para a coluna No-show** agora vale igual ao botão "Não compareceu": a varredura não puxa mais o lead de volta; ele só sai de lá com link do Meet ou ligação atendida **depois** de marcado (ou se reagendar no Calendly). Arrastar para fora da coluna No-show tira o selo, e o no-show desfeito à mão não é remarcado. A prova só conta a partir de 2 h antes da reunião (ligação ou link de dias antes do agendamento não valem), e ligação atendida sem nenhuma reunião marcada não leva para "Aguardando proposta".

**Versão 0.32.0:** **CRM-IMPERA como app no celular, tablet e iPad (PWA) + lista rápida de reuniões + notificações.** O CRM pode ser **instalado na tela inicial** com o nome **CRM-IMPERA** e o ícone da flor-de-lis (iPhone/iPad: Safari → Compartilhar → Adicionar à Tela de Início; Android: Chrome → ⋮ → Instalar app; computador: ícone de instalar na barra de endereço). No celular as abas viram uma **barra de baixo** com ícones (some quando uma conversa do WhatsApp está aberta), o topo fica enxuto, os filtros do kanban rolam numa faixa para o lado, as colunas encaixam uma por vez, os campos não dão zoom ao digitar e tudo respeita o relógio e a barra de gestos do iPhone; no iPad em pé a barra de filtros também rola para o lado. O botão **voltar** do Android fecha a ficha/lista de cima em vez de sair do CRM. Sem internet, aparece uma página simples de "sem conexão". **Botão "Reuniões" no kanban** (com o número de reuniões que ainda vão acontecer hoje): lista no jeito da agenda do Google/Meet, com **Anteriores** (a mais recente à mostra, "Mostrar mais" abre os últimos 30 dias) e **Programadas** separadas por dia, cada uma com horário, selo **Agora**/"em X min", **nome e nicho do lead**, etapa, responsável e botão **Participar** quando há link. Tocar abre a **ficha do lead por cima da lista** — com a conversa do WhatsApp para mandar mensagem direto do celular — e fechar volta para a lista no mesmo lugar. **Notificações:** sempre que alguém agenda no Calendly, os aparelhos com notificações ligadas recebem **"Nova reunião agendada — Nome do lead — dia e hora — Nicho"** no padrão do iPhone/Android (hora no fuso de cada aparelho); tocar abre a ficha. Reuniões que já estavam no CRM e cargas antigas do Calendly não disparam aviso, e cada reunião avisa uma vez só. Em **Equipe e integrações → Notificações do app**: ligar/desligar neste aparelho, instruções de instalação, ligar/desligar o aviso automático, escolher **de qual pergunta do formulário vem o nicho** (ou automático), lista de aparelhos (com o resultado do último envio e botão remover), **teste de notificação** escolhendo um lead que já agendou e o aparelho de destino (mostra a prévia e o resultado de cada aparelho) e o histórico dos últimos envios. No iPhone/iPad as notificações exigem o CRM instalado na Tela de Início (iOS 16.4+) e endereço **https**. Biblioteca nova no servidor: `web-push` (instalada sozinha pelo `./atualizar.sh`).

**Versão 0.31.0:** **No-show — o lead agendou e não apareceu.** Botão **"Não compareceu (no-show)"** na ficha do lead, logo abaixo de "Aguardando para fechar", e coluna nova **No-show** no kanban, entre **Reunião agendada** e **Aguardando proposta**. Ao clicar, o lead vai para a coluna No-show, o cartão ganha o selo vermelho **No-show** e a reunião do Calendly que já passou fica marcada como perdida: o Organizador do kanban não leva mais esse lead para "Aguardando proposta" só porque o horário passou (a IA também é avisada de que ele faltou e só move se a conversa provar outra reunião feita depois). Se o lead **agendar de novo no Calendly** (ou remarcar a mesma reunião), sai do no-show sozinho e volta para **Reunião agendada**. Marcou por engano? **Desfazer** devolve o lead para a coluna em que estava e a reunião volta a contar. Tudo entra no histórico. A coluna pode ser renomeada ou trocada em **Editar etapas** (papel "No-show"); quem já tinha uma coluna chamada "No-show" tem ela aproveitada.

**Versão 0.30.1:** **Correção: a IA travava ao responder áudio do lead** ("A resposta do modelo veio cortada (longa demais), mesmo na 2ª tentativa"). Os modelos Claude 5.x vêm com o raciocínio (thinking) ligado por padrão e os tokens que o modelo gasta pensando contam no limite da resposta. Com o limite curto das respostas aos leads (900 tokens), uma mensagem que faz o modelo pensar mais — como um áudio transcrito — esgotava o limite antes de ele escrever, nas duas tentativas, e a conversa ia para a equipe. Agora, nas respostas rápidas (Alice SDR, Organizador, SDR do Instagram): no Haiku 5.5 o raciocínio vai desligado; no Sonnet 5.5, Opus 5.5 e Fable (que não deixam desligar) vai esforço baixo e uma folga de 3.000 tokens só para o raciocínio (paga-se só o que for usado). Se a 1ª tentativa voltar vazia, a 2ª ganha mais espaço. O aviso para a equipe agora diz o motivo certo (raciocinou demais, resposta longa ou recusa da Anthropic).

**Versão 0.30.0:** **Modo Live, para compartilhar a tela.** Em **Equipe e integrações → Modo Live** (ou no menu da sua foto, ou com o atalho **Alt + Shift + L** / Option + Shift + L no Mac), o CRM cobre parcialmente os dados dos leads em **todas as telas**: nomes (`João Silva` → `Jo•• Si•••`), telefones (`(11) •••••-••21`), e-mails (`jo••@gmail.com`), @ do Instagram, nome da empresa respondido no formulário — também quando aparecem dentro das mensagens, nas dicas ao passar o mouse e nas notificações do sistema. Campos de digitação com dado de lead ficam embaçados. Opções: desfocar as fotos de perfil (ligado por padrão) e desfocar o texto e a mídia das mensagens. Com o modo ligado, chaves de API, tokens e IDs não podem ser revelados (o olho fica travado). Aparece o selo vermelho **AO VIVO** no topo (clique para desligar). Só a tela muda: os dados de verdade continuam iguais, então mandar mensagem, mover card e salvar a ficha funcionam normalmente. Fica salvo no navegador (cada computador liga o seu) e vale para todas as abas abertas. Etapas do kanban, nomes da equipe, datas e valores não são cobertos.

**Versão 0.29.0:** **A Alice espera o lead agendar antes da 1ª mensagem.** Quem chega pelo Yay! Forms entra no CRM no 1º aviso do formulário (às vezes ainda parcial), termina as perguntas e só depois agenda no Calendly — e o CRM só via a reunião na sincronização seguinte (a cada 5 min). Como a IA chamava 1 a 2 min depois do cadastro, ela dizia "você preencheu e não agendou" para quem estava agendando. Agora, em **IA → Primeiro contato → Quem é lead novo**: **espera configurável** (padrão 10 min; 0 volta ao comportamento antigo) que **recomeça quando o formulário é atualizado** (parcial → completo); **se o lead agendar durante a espera, a IA chama em 1 a 2 min** já sabendo da reunião (opção); **logo antes de enviar, o CRM confere o Calendly na hora**; e enquanto algum lead está na espera o Calendly é olhado **a cada minuto**. Se o lead escrever no WhatsApp durante a espera, a IA responde na hora. O botão **Estudar os tempos** lê os leads reais dos últimos 60 dias (início → fim do formulário, fim → agendou, agendou → reunião no CRM) e **sugere a espera** (90% de quem agenda + 2 min de folga), com um clique para usar. A lista "IA irá atender" mostra até que horas cada lead está esperando. Resposta parcial sem telefone que depois ganha o telefone agora também entra na IA.

**Versão 0.28.0:** **Direct pelo login do Instagram** (plugin não oficial, motor [instagrapi](https://github.com/subzeroid/instagrapi)). Com o acesso padrão da Meta, o webhook e a API de conversas só entregam o Direct de quem tem função no app; sem a Análise do app, as mensagens dos leads não chegavam. Agora cada perfil pode ligar o Direct pelo login: o CRM entra no perfil com o cookie `sessionid` (como o app do celular), busca a caixa de entrada a cada ~45 s e as **solicitações de mensagem** a cada ~3 min, e responde **sem o prazo de 24 h** (texto, foto, vídeo e áudio). Tela, Alice, leads e assistente continuam iguais; **desempenho, publicações, comentários e anúncios seguem pela API oficial**. Quem já falou pela API oficial continua na mesma conversa (o CRM liga pelo @). O motor é instalado por um botão (Python numa pasta própria, que as atualizações não apagam), confere que o cookie é do mesmo @, para sozinho quando o Instagram pede verificação ou derruba a sessão e espera 30–60 min quando avisa de limite. Desligar volta o Direct para a API oficial.

**Versão 0.27.0:** Revisão de segurança e de desempenho (nenhuma tela muda de visual). **Segurança:** a consulta ao banco da **assistente pessoal** tinha um furo — um nome entre aspas duplas com uma aspa simples dentro fazia a conferência pular o resto da consulta e permitia ler chaves de API, senhas (hash) e sessões; agora a consulta é lida pedaço por pedaço como o próprio SQLite lê, e as conversas particulares da assistente de cada pessoa também ficam de fora. A assistente passa a respeitar as **permissões** de cada pessoa (quem não tem WhatsApp liberado não lê conversas por ela; enviar mensagem, mover lead e criar disparo pela assistente exigem a mesma permissão da tela), e aprovar a sugestão da IA de primeiro contato exige a permissão de enviar no WhatsApp. Pedidos que mudam algo no CRM só são aceitos se vierem da própria tela do CRM (bloqueia ataques de outros sites, inclusive de outros subdomínios). **Trocar a senha** (ou desativar alguém) encerra as sessões abertas nos outros aparelhos. O login não revela mais pelo tempo de resposta quais e-mails têm conta, tem limite também por conta e não bloqueia mais a equipe inteira de um escritório (só tentativas erradas contam). Webhooks e links públicos bloqueiam quem erra token ou assinatura muitas vezes. Arquivos que vieram de fora (mídias do WhatsApp e do Instagram, anexos da assistente, arquivos dos disparos) só abrem na tela isolados e o resto é sempre baixado. Downloads por link (disparos) passam pela mesma proteção da prévia de links contra endereços internos, conferida em cada redirecionamento. Banco, sessões do WhatsApp, mídias e backups ficam legíveis só pelo usuário que roda o CRM. Mensagens de erro do git na tela de atualização não mostram mais token. **Correção:** **excluir um lead apagava junto as conversas do WhatsApp** dele; agora só o cartão sai do kanban e a conversa continua na tela de WhatsApp como contato. **Desempenho:** o kanban, a lista de conversas do WhatsApp, os contadores do topo e as estatísticas são calculados uma vez e reaproveitados por todas as abas até algo mudar no banco (antes cada atualização automática relia todas as mensagens); a tela recebe "nada mudou" (304) em vez da lista inteira quando nada mudou. A conversa aberta só recarrega quando chega mensagem **nela** (antes recarregava a cada mensagem de qualquer conversa) e o aviso em tempo real não perde mais mensagens que chegam juntas em conversas diferentes. Sessões de login não gravam mais no disco a cada clique. Mídias do WhatsApp são baixadas direto para o disco, sem ocupar a memória. A interface abre mais leve: as telas de IA, Instagram, Disparos, Estatísticas e Equipe só são baixadas quando alguém abre, os arquivos vão compactados (~4x menores) e ficam guardados no navegador entre versões. O `crm.log` não cresce mais para sempre (passou de 20 MB, vira `crm.log.1`). Índices novos no banco para os contadores.

**Versão 0.26.0:** Nova aba **Instagram**, ao lado do WhatsApp, para os perfis da Impera conectados pela API oficial da Meta. **Direct** no estilo do WhatsApp Web (lista com busca e filtros, chat, ficha do lead à direita), com fotos, vídeos, áudios, respostas a story, menções, publicações compartilhadas e o anúncio que trouxe a pessoa; o prazo de **24 h** para responder (7 dias quando veio de anúncio) aparece em cada conversa e a caixa de resposta só abre dentro dele. A **Alice SDR** (a mesma do WhatsApp) atende o Direct de cada perfil que você ligar: cumprimenta, faz a entrevista (nicho, experiência, se anuncia, objetivo, quando começar) e, quando a pessoa passa o WhatsApp, o **lead entra no kanban** com as respostas e o @ — opcionalmente a IA do WhatsApp manda a primeira mensagem por lá. No modo copiloto ela só sugere; se alguém da equipe escrever, ela para. **Transformar em lead** pelo botão (com ou sem WhatsApp). **Comentários** (desligado de fábrica): ver, responder em público, ocultar e **chamar no Direct**. **Desempenho**: seguidores, visualizações, alcance, interações, engajamento, conversas no Direct, leads (Direct + Yay! Forms) e gasto em anúncios, com comparação ao período anterior, gráficos por dia, **funil post → Direct → lead → reunião → fechado**, formatos, melhores publicações, publicações com todos os números (e a evolução dia a dia), **anúncios** das contas da Impera ligados aos perfis (números da Meta ao lado do que virou no CRM), público (idade, gênero, cidades, países) e melhores horários. Tudo é guardado no CRM e atualizado a cada 24 h, com o histórico mais antigo que a Meta entrega. **Relatórios da IA**: semanal automático toda segunda, na hora ou por período escolhido, com o modelo à escolha e teto de gasto por dia. A **assistente pessoal** também lê o Instagram (conversas, números, publicações, anúncios e comentários) e propõe respostas no Direct com aprovação. Nova aba **Permissões** para cada pessoa da equipe em **Equipe e integrações**: o administrador escolhe as telas (Kanban, WhatsApp, Instagram: Direct, desempenho e comentários, Disparos, IA, assistente, Estatísticas) e as funções (editar e excluir leads, enviar no WhatsApp, responder no Instagram, disparar campanhas); o servidor bloqueia o que não estiver liberado. O Instagram nasce liberado só para administradores. Veja [Instagram](#instagram) e [Permissões da equipe](#permissões-da-equipe).

**Versão 0.25.0:** A **IA de primeiro contato (Alice SDR)** passa a entender o que o lead manda além de texto. **Áudios** e a fala de **vídeos curtos** (até 3 min) são transcritos na hora pelo **Whisper da VPS** (o mesmo de Agente → Ajustes → Transcrição, sem chave e sem custo por minuto) e ela responde ao que foi falado — inclusive "quero falar com uma pessoa" num áudio cai na regra de passar para a equipe. **Imagens** (prints, fotos) e **PDFs** vão para o modelo ver (até 3 por resposta, os mais recentes); ela devolve uma frase do que é cada um, que fica guardada, e nas próximas respostas vai só esse texto (a imagem não é reenviada). **Word, Excel, PowerPoint, CSV e texto** viram texto. Localização, contato e enquete chegam com a descrição do WhatsApp. Antes, qualquer mídia fazia a IA passar o lead para a equipe; agora ela só passa quando não consegue abrir (transcrição desligada, mídia expirada, arquivo grande demais) ou pelas regras de sempre. Documentos pessoais (RG, cartão, senha) não são repetidos: ela orienta a não enviar por aqui. Na aba **IA → Como ela trabalha**, o bloco **O que ela entende além de texto** mostra se a transcrição está ligada e tem a opção **Ver imagens e PDFs**. O **Organizador do kanban** e o **playbook** também passam a ler a fala transcrita dos áudios (da equipe e dos leads). Corrige o rótulo das mídias que a equipe envia (antes apareciam para a IA como "o lead mandou").

**Versão 0.24.1:** Corrige o erro 400 da Anthropic ("Invalid `signature` in `thinking` block") que aparecia no chat do Agente a partir da segunda mensagem de uma conversa. Os pensamentos de respostas anteriores não são mais reenviados (o texto fixo muda a cada mensagem, com a hora, as diretrizes e a memória, e a API recusa pensamento antigo); os da resposta em andamento continuam indo junto. Conversas que já deram esse erro voltam a funcionar depois de atualizar.

**Versão 0.24.0:** Nova aba **IA → Agente Alice**: uma assistente pessoal para cada usuário do CRM (cada um renomeia a sua). **Chat** com conversas salvas, seletor de modelo Claude em cada mensagem, anexos (print, PDF, áudio, Word, Excel, PowerPoint), ditado por voz e fontes clicáveis que abrem a conversa ou o lead. Ela lê o CRM inteiro ao vivo: conversas e **grupos** do WhatsApp (com participantes), kanban, respostas do Yay! Forms, Calendly, disparos, estatísticas e consultas de leitura no banco (nunca chaves, senhas nem sessões). **Ações com aprovação:** enviar mensagem, mover lead, trocar responsável ou anotar, criar público, criar **disparo como rascunho** (abre em Disparos → Disparo personalizado para você revisar e dar play), criar modelo de disparo, critério do Organizador, memória e agendado — tudo vira um cartão com Aprovar/Editar/Recusar, e mover lead, responsável e nota têm Desfazer. **Cérebro** no molde do playbook: **Entender o CRM** lê tudo e escreve o Contexto do CRM (com o mapa de grupos → clientes), com versões e atualização automática; **Diretrizes** e **Memória** próprias. **Agendados:** "Melhorar prompt" transforma o seu pedido no prompt executado e pergunta o que faltar antes de publicar; uma vez, diário, dias úteis, dias da semana, mensal ou a cada N horas, com fuso, modelo e teto por execução; resultado na aba, no "mensagem para mim" do número do CRM, em outro número ou num grupo — com o WhatsApp desconectado a tarefa para e fica como "não enviada". **Conversar pelo WhatsApp:** dos seus números pessoais (ou do "mensagem para mim"), com "SIM 12" para aprovar. **Tetos de gasto por dia** separados para chat e agendados. **Transcrição de áudio na própria VPS** (Whisper, sem chave): instala pelo botão em Agente → Ajustes e passa a valer para o CRM todo (a IA de primeiro contato e o Organizador também leem o que foi falado).

**Versão 0.23.0:** Formulários e perguntas aparecem **sempre pelo nome**, nunca pelo código do Yay! Forms (`6a3063b9…`), em **Formulários que mais trazem leads**, no **filtro de formulário do kanban**, em **Campos** (perguntas do formulário), nos cartões, na ficha e no histórico. Em **Equipe e integrações → Yay! Forms → Nomes dos formulários e das perguntas**, cole o **token da API do Yay! Forms** (Perfil → Integrações → Gerar token da API): o CRM busca sozinho o nome de cada formulário e o texto de cada pergunta, e repete a busca a cada 6 h. **Leads antigos também são corrigidos:** ao ligar o CRM depois de atualizar, ele passa por todos os leads e pelo histórico já gravados e troca os códigos pelos nomes — mesmo sem token, as perguntas que apareceram com texto em algum webhook guardado já são corrigidas. Formulário apagado no Yay! Forms aparece como "Formulário apagado no Yay! Forms (criado em dd/mm/aaaa)" e, sem nome em lugar nenhum, "Formulário sem nome (criado em …)". O nome dado à mão no CRM continua valendo mais que o do Yay! Forms. Perguntas que você tinha ocultado em **Campos** continuam ocultas. Os nomes longos no ranking de formulários não vazam mais do quadro.

**Versão 0.22.0:** Estatísticas renovadas. **Período**: Hoje, Ontem, Últimos 3, 7, 30 e 90 dias e **Personalizado** (de/até). **Funil de vendas**: quantos leads do período chegaram em cada coluna do kanban (usa o histórico, então lead que avançou e depois foi perdido conta até onde chegou), com % do início, % que seguiu para a etapa seguinte, quantos estão parados em cada etapa agora e a maior queda; em **Configurar funil** você marca as colunas, muda a ordem e escolhe início e fim. **UTMs**: campanha → conjunto → anúncio (clique na linha para abrir), escolha uma ou mais colunas do kanban e veja quantos leads de cada estrutura **estão agora** ou **já passaram** por elas, com taxa, barra visual e a estrutura de melhor taxa destacada (padrão do Meta: utm_campaign, utm_medium, utm_content — dá para trocar na engrenagem). **Entrada de leads** ganhou o botão **Por hora** (cada hora do período, com o nome e a hora de cada lead e os horários de pico) e o novo mapa **Dia da semana × hora**. Calendly saiu de "Leads novos por origem" (é onde o lead do formulário marca a reunião, não uma origem). As escolhas de período, funil e UTMs ficam salvas no navegador de cada pessoa.

**Versão 0.21.0:** Novo seletor de idioma do CRM (**PT-BR / ES / EN**), no menu do avatar e na tela de login. Cada pessoa escolhe o seu, e fica salvo no navegador. Nesta versão já estão traduzidos o login, as abas do topo e o menu do avatar; o resto das telas continua em português e será traduzido em lote quando o CRM estiver completo.

**Versão 0.20.3:** Trocar foto, remover foto e trocar senha saíram do menu do avatar e foram para **Equipe e integrações → Minha conta** (primeira seção da aba). Quem não é administrador entra pelo item **Minha conta** do menu do avatar e vê só essa seção.

**Versão 0.20.2:** Chaves, tokens, IDs e URLs secretas ficam **cobertos (••••)** em toda a tela de configurações — chave da Anthropic, ID do workspace, token do Calendly, URL do webhook e segredos do Yay! Forms — para não vazarem em gravação ou compartilhamento de tela. O ícone de olho revela por 15 segundos e volta a cobrir sozinho; o botão Copiar funciona sem revelar.

**Versão 0.20.1:** O organizador agora dá **termômetro também para leads que ainda não conversaram**: a IA avalia o que o lead marcou no formulário (parcial ou completo e cada resposta) e se agendou reunião no Calendly. Formulário novo ou atualizado e reunião marcada, remarcada ou cancelada colocam o lead na fila da próxima varredura. O "Organizar tudo" também lê esses leads. Lead sem conversa, sem formulário e sem Calendly continua sem leitura (custo zero).

**Versão 0.20.0:** **Criar com IA** nos critérios do Organizador do kanban. Botão em cada critério (inclusive "Lead qualificado"): você escolhe o **modelo Claude** que analisa (padrão: o mesmo do playbook) e o período (padrão 60 dias), escreve o que pesa para você — no "Lead qualificado" já vem preenchido com o funil **anúncio → Yay! Forms → Calendly → WhatsApp** e o perfil do lead muito qualificado — e a IA lê as conversas reais, o **catálogo das perguntas e respostas do formulário**, quem agendou no Calendly, quanto cada lead responde no WhatsApp e quem virou cliente ou se perdeu. Ela escreve o prompt citando as perguntas exatas do seu formulário, com regra de decisão, desqualificadores, como tratar lead parcial e uma **régua de temperatura que sobe com o engajamento**, mais as notas do que separou os leads que avançaram dos perdidos. Mostra o custo estimado antes; tudo vai anonimizado; nada muda até **Usar este prompt** + **Salvar organizador**. A leitura de cada lead pelo organizador agora recebe também o **engajamento no WhatsApp** (mensagens do lead, em quantos dias, se a última é dele, há quanto tempo respondeu) e segue a régua de temperatura do critério.

**Versão 0.19.0:** **Organizador do kanban por IA** (tela **IA → Organizador do kanban**). A IA lê as conversas dos leads do kanban e avança cada um pelas etapas sozinha. Nova etapa **"Aguardando proposta"** (reunião feita, falta a proposta), entre "Reunião agendada" e "Proposta enviada". **Sem IA (custo zero):** primeira mensagem enviada → Em contato · PDF enviado com nome começando em **"Proposta comercial"** → Proposta enviada (outros PDFs são ignorados) · reunião do Calendly → Reunião agendada; horário passou sem cancelamento → Aguardando proposta. **Com IA:** caixa **"O que é um lead qualificado"** (leva para Qualificado) e botão **+ Novo critério** para criar outros prompts escolhendo a etapa de destino; também reconhece reunião combinada fora do Calendly, reunião já feita e proposta mandada por escrito — cada movimentação guarda o motivo e o trecho da conversa. **Varredura a cada 5 min** (ajustável): só chama a IA quando um lead do kanban teve mensagem nova desde a última varredura; grupos e contatos fora do kanban são ignorados. **Nunca volta etapa, nunca mexe em Fechado/Perdido** (só você move para lá) e continua de onde você parou. **Limite de gasto por dia (US$)**: ao bater, a leitura pela IA para até a meia-noite. Escolha do **modelo Claude** (usa a chave da API já configurada). **Organizar tudo automático**: caixa "últimos X dias" e teto de gasto próprio; a IA lê os leads antigos e novos e mostra uma **prévia** (avanços marcados; voltar etapa vem desmarcado) — você aplica e depois a varredura volta a cuidar só das conversas novas. Registro das movimentações com **Desfazer** (a IA não leva mais aquele lead para a etapa desfeita). No cartão: selo **IA + temperatura (0–100)** com resumo e objeção no balão. Novo botão **"IA chamou você"** na barra do kanban: filtra os leads em que a Alice passou o atendimento e está esperando um humano. Em **Editar etapas**, a coluna de automação ganhou os papéis que o organizador usa (contactado, qualificado, aguardando proposta, proposta enviada).

**Versão 0.18.1:** **correção da chave "Zerar todo dia à meia-noite" e dos limites da IA.** Quando um lead era segurado por uma trava (ex.: limite de leads novos cheio), a IA guardava a hora calculada pela regra daquele momento. Ao ligar/desligar a chave da meia-noite, aumentar um limite ou mudar descanso/fuso/horário, a tela passava a mostrar vaga livre ("Atendendo normalmente", 0/20), mas os leads que esperavam continuavam parados até a hora antiga (até 24 h). Agora, sempre que uma trava muda, quem estava esperando é reavaliado na hora (na mesma ordem da fila) e o motor confere todas as travas de novo. A tela também passa a receber os contadores junto com a configuração salva, sem mostrar por um instante o número da regra antiga.

**Versão 0.18.0:** **novo status "IA irá atender" e correção da fila da IA que parava.** Enquanto a IA ainda não mandou nenhuma mensagem para o lead, a conversa aparece como **"IA irá atender"** (com o motivo da espera: trava de proteção, horário comercial ou posição na fila); só depois da 1ª mensagem dela vira **"IA atendendo"**. Se você escrever antes, a IA não entra. Correções: (1) um envio do WhatsApp que nunca respondia segurava o atendimento para sempre e, com "um lead por vez", congelava a fila inteira — agora cada envio tem prazo de 90 s e a revisão solta qualquer atendimento preso há mais de 10 min (antes só soltava se a conversa presa tivesse mensagem do lead sem resposta); (2) conversa na fila com a hora vencida e ninguém atendendo é destravada pela revisão; (3) a saudação automática dos Disparos fazia a IA achar que já tinha falado e a conversa ficava em "IA atendendo" sem nunca receber mensagem — agora ela abre a conversa; (4) o botão **Revisar agora** não diz mais "em dia" quando há leads esperando: mostra o que corrigiu, quantos estão em "IA irá atender"/na fila, a hora da próxima e o que está segurando.

**Versão 0.17.0:** **revisão dos atendimentos da IA** — ninguém em "IA atendendo" fica sem resposta. Mensagens que chegavam com o CRM reiniciando/atualizando ou com o WhatsApp reconectando eram gravadas, mas não acordavam a IA; e um reinício no meio de um atendimento podia deixar a conversa parada. Agora a IA confere sozinha (1,5 min depois de o servidor ligar e a cada 5 min) todas as conversas em "IA atendendo": quem tem mensagem do lead sem resposta e não está na fila é **retomado de onde parou** (a IA relê as mensagens sem resposta), sempre respeitando as travas de proteção e o horário. Se alguém da equipe já respondeu pelo celular, a IA sai da conversa; depois de 3 tentativas sem conseguir responder, ela passa o lead para você. Um atendimento preso há mais de 10 min é solto para o "um lead por vez" não travar a fila. Na tela **IA → Conversas atendidas pela IA**, uma faixa mostra quantas conversas estão em "IA atendendo", quantas têm mensagem sem resposta (e quais estão paradas), o botão **Ver quem** e o botão **Revisar agora**.

**Versão 0.16.0:** painel de status da IA (tela **IA → Limites e proteção**) mais claro. Um ícone **ⓘ** ao lado dos contadores explica o que cada número significa (passe o mouse ou clique). O contador de **leads novos** ganhou um cronômetro que mostra quando a IA volta a chamar leads novos, um botão **Zerar agora** (zera o contador na hora; quem estava esperando vaga é chamado de novo, respeitando as outras travas) e a chave **Zerar todo dia à meia-noite** (ligada por padrão): o limite de leads novos passa a valer por dia e zera à meia-noite no fuso do horário de atendimento. Desligada, volta a ser uma janela móvel de 24 h. Quando não há vaga de lead novo, o status fica amarelo avisando que a IA só responde quem já está em conversa.

**Versão 0.15.0:** fila da IA para leads que chegaram antes de ela ligar (tela **IA → Limites e proteção → Quem é lead novo**): mostra os leads abertos da janela de "lead novo" (ex.: últimas 240 h), com telefone, com quem ninguém da equipe falou e que a IA ainda não atende. Você revisa a lista, desmarca quem não quer e manda o resto para a IA. Quem nunca escreveu recebe a primeira mensagem da IA (retomando o cadastro, sem fingir que acabou de chegar); quem escreveu e ficou sem resposta recebe um pedido de desculpas curto pela demora e a resposta. A primeira mensagem só sai dentro do horário comercial, os mais novos vão primeiro e tudo segue as travas de proteção (um por vez, intervalo entre leads, limite de leads novos em 24 h). Conversas que tinham sido ignoradas com uma janela menor voltam a ser avaliadas.

**Versão 0.14.0:** contingência do número na IA (tela **IA → Limites e proteção**): atende **um lead por vez**, espera um
tempo **sorteado entre X e Y segundos** antes de ir para outro lead, faz **pausas de descanso** de X a Y minutos a cada N mensagens,
limita mensagens em **24 horas** e **leads novos abordados em 24 horas**, e **pausa sozinha por 30 min** se o envio falhar 3 vezes
seguidas. Um painel mostra ao vivo se a IA está descansando e quanto de cada limite já foi usado (com botão **Retomar agora**).
Nada se perde: a conversa segurada por uma trava só fica para depois.

**Versão 0.13.1:** botão **Continuar de onde parou** no playbook: usa o texto da tela (mesmo sem salvar) e a IA escreve só o que falta,
a partir do último caractere, sem mexer no resto. Aparece também um aviso quando o playbook parece ter parado no meio. A análise agora
também continua quando o modelo **pausa** a resposta (antes só no limite de tamanho), mostra o motivo quando não termina e não
quebra mais palavras ao juntar as partes. A melhoria automática nunca troca o playbook por um incompleto.

**Versão 0.13.0:** **escolha do modelo** da IA na aba **IA** — o que responde os leads (Haiku, Sonnet, Opus ou Fable, do mais barato
ao mais potente) e o que analisa as conversas. O playbook ganhou **Análise profunda (60 dias)**: um modelo potente (padrão Opus) lê as
conversas com o raciocínio ligado, compara as que viraram reunião/cliente com as perdidas e monta o playbook completo, em seções. Se a
resposta vier longa demais, o CRM pede para o modelo continuar de onde parou — o playbook não termina mais pela metade. **Melhorar com
conversas novas** lê só o que chegou desde a última leitura (suas conversas e as da IA) e complementa o playbook, mostrando o que mudou.
Opcional: **melhorar sozinha a cada N dias**. As 10 versões anteriores do playbook ficam guardadas para voltar. A análise roda em segundo
plano (pode levar minutos sem a VPS cortar a conexão).

**Versão 0.12.0:** a IA agora é a **Alice**, atendente virtual que **fala no feminino** (nome e gênero ajustáveis em **IA → Apresentação**).
Ela se apresenta como Alice e, ao passar o lead, diz que **alguém da equipe** continua o atendimento. Se o lead perguntar se é robô, ela diz
que é a assistente virtual. Quando a resposta tem **mais de um balão**, eles saem com **2 segundos de intervalo** e "digitando…" entre eles
(também no modo copiloto e no simulador; ajustável em **Limites e proteção**). O simulador passa a usar o que está na tela, mesmo sem salvar.

**Versão 0.11.1:** corrige o aviso **"A IA respondeu fora do formato"**: o limite de cada resposta subiu de 450 para 900 tokens (com
diretrizes longas a resposta vinha cortada), a leitura ficou mais tolerante e, se a resposta ainda vier ilegível, a IA tenta de novo uma vez
sozinha. No simulador, quando falhar, aparece o motivo e o texto que a IA escreveu.

**Versão 0.11.0:** **Diretrizes (prompts)** na aba **IA** — um lugar para guardar os textos que dão o norte para a IA (roteiro de SDR,
como tratar cada tipo de lead, respostas para dúvidas frequentes): crie do zero, cole ou **suba um arquivo .md ou .txt**, leia e edite na
própria tela, ligue/desligue, ordene, **baixe como .md** e volte versões anteriores (cada salvamento guarda a anterior). A IA agora também
recebe as **respostas do formulário** do lead (parcial, completo sem reunião ou completo com reunião marcada no Calendly), para seguir as
diretrizes de acordo com cada caso. O simulador ganhou um **formulário de exemplo**. Veja [IA de primeiro contato](#ia-de-primeiro-contato).

**Versão 0.10.0:** aba nova **IA** — **primeiro contato automático** com leads novos (WhatsApp e Yay! Forms): cumprimenta, apresenta a Impera,
tira dúvidas básicas e passa o lead para você (marca **aguardando minha resposta** no kanban, com um resumo). Para na hora em que alguém da
equipe escreve. Modo **copiloto** (você aprova ou edita a resposta na conversa) ou **automático** · horário comercial com aviso de "sem
atendimento humano de prontidão" · **playbook** aprendido das suas conversas · simulador · filtros de segurança na entrada e na saída ·
modelo Claude Haiku (o mais econômico da Anthropic). Veja a seção [IA de primeiro contato](#ia-de-primeiro-contato).

**Versão 0.9.0:** **responsável com foto** no canto inferior esquerdo do cartão — clique na foto para escolher ou trocar o responsável ·
campo de **foto no cadastro** da equipe (Equipe e integrações) e **"Adicionar minha foto"** no menu do avatar · chip **Responsável** na barra rápida
(abre a lista da equipe com a contagem de leads de cada um) · **seleção em massa** no kanban (botão **Selecionar**, caixinha no topo de cada etapa
ou Ctrl/⌘ + clique) com ações **Criar público**, **Responsável** e **Mover para** · **público** = lista de contatos com nome, pronta para os
disparos (botão "Usar num disparo") · chip **WhatsApp** no kanban (número que manda mensagem pela conversa do cartão) e na aba WhatsApp
(mostra as conversas do número escolhido e responde por ele) — para atuar com mais de um WhatsApp.

**Versão 0.8.0:** aba nova **Disparos** · **saudação automática** para todo lead novo do Yay! Forms (sequência de mensagens com
atraso inicial, "digitando…/gravando áudio…", variáveis do formulário e proteção contra repetição) · **disparo personalizado** com fluxo de
texto, áudio (PTT), vídeo, imagem/GIF e arquivo, Spintax, prévia estilo WhatsApp e envio de teste · timers entre contatos (fixo ou aleatório),
descanso por lote e janela de horário · **listas de contatos** juntando kanban e WhatsApp sem números repetidos (com e sem o 9º dígito) ·
**monitor da fila** em tempo real (pausar, retomar, cancelar, reenviar falhas) · modelos de fluxo · lista de bloqueio. A fila roda no servidor.

**Versão 0.7.3:** seletor **Ordenar** na barra do kanban — **Início do formulário** (leads mais novos em cima) ou
**Última interação** (última mensagem no WhatsApp mais recente em cima; quem nunca trocou mensagem fica embaixo). A ordem vale para todas
as etapas, então o cartão continua no lugar certo ao trocar de fase, e a escolha fica salva no navegador · **sino vermelho no cartão**
quando o lead mandou mensagem e ninguém respondeu, com o tempo de espera e um **✕ para limpar à mão**; some sozinho quando você responde
pelo WhatsApp (ou registra um contato) e volta se o lead escrever de novo · chip e filtro **"sem resposta"**.

**Versão 0.7.2:** fundo com a flor-de-lis da Impera em ouro 3D flutuando no espaço (mesmo visual dos relatórios) no login e no kanban —
só decoração, acompanha o mouse com um giro leve e fica apagada atrás dos cartões; nada mudou no funcionamento.

**Versão 0.7:** visual novo — logo da Impera no login e no topo, nome em fonte Cinzel, botões e cartões do kanban em vidro escuro
com cantos suaves, ícones em linha no lugar dos emojis da interface · LEDs de situação nos cartões (vermelho sem contato, âmbar aguardando
resposta, **azul nunca contatado**, **verde aguardando para fechar**) · botões na barra rápida para filtrar nunca contatados e aguardando fechar ·
botão **"Aguardando para fechar"** na ficha do lead (marca quem vai fechar e está decidindo).

**Versão 0.6:** tela de WhatsApp no estilo do WhatsApp Web (lista com busca e filtros, fixar, arquivar, silenciar, etiquetas,
rascunhos, "digitando…", temas claro e escuro, ficha do lead recolhível) · **3 meses de histórico** ao conectar um número e ligação
automática das conversas aos leads do formulário · encaminhar, favoritar, editar, apagar para mim, enquetes, contatos, localização,
menções e mensagens temporárias · seletor de emoji completo · figurinhas (favoritas do celular, recentes, criar a partir de imagem) ·
aviso de chamadas recebidas, recusar com mensagem e link de chamada · grupos · atalhos de teclado.

**Versão 0.5.3:** respostas **incompletas** do Yay! Forms (quem começou o formulário e não terminou) viram lead com o selo
◐ "Form. incompleto"; se a pessoa voltar e terminar, o mesmo cartão é completado · filtros "Formulário incompleto/completo" ·
reenvio de respostas antigas sem duplicar leads.

**Versão 0.5.2:** cartões do kanban com respostas do formulário, data e timers (entrada e última resposta no WhatsApp) · campos visíveis
configuráveis · atualização do CRM pela tela (administrador) · "Iniciado há…" a partir do início do formulário · vários segredos de webhook do Yay! Forms.

**Versão 0.5.1:** CRM funciona num subcaminho do domínio (ex.: `/interno`).

**Versão 0.5:** chat de WhatsApp completo, igual ao do celular — fotos, áudios (com gravação pelo navegador), vídeos, documentos,
figurinhas, localização, foto de perfil dos contatos (também no kanban), ✓✓ azul, responder citando, reações, mensagens apagadas e editadas,
importação das conversas antigas e atualização em tempo real · três telas — **Kanban**, **WhatsApp** e **Estatísticas** · filtros no kanban ·
etapas editáveis · botão "aguardando minha resposta" · alerta de follow-up · Yay! Forms · Calendly · login da equipe · backup automático antes de cada atualização.

**Próximos módulos:** notificações de follow-up.

---

## Como fica no SSD

```
/Volumes/SEU-SSD/crm-impera/
├── app/        ← este repositório (código, vem do GitHub)
├── node/       ← Node.js portátil (o instalar.sh baixa e confere a assinatura)
├── dados/      ← crm.db: o banco inteiro num arquivo
├── backups/    ← cópia do banco antes de cada atualização (guarda as 30 últimas)
├── arquivos/   ← mídias e anexos
└── logs/       ← crm.log
```

Nada é instalado no Mac. Para "desinstalar", basta apagar a pasta `crm-impera`.

## Primeira instalação (uma vez só)

```bash
cd /Volumes/SEU-SSD/crm-impera
git clone https://github.com/marcelolucas11/crm-impera.git app
cd app
./instalar.sh
```

O `instalar.sh` baixa o Node.js portátil para `../node`, gera o `.env` com senhas aleatórias, compila a interface,
pede nome, e-mail e senha do primeiro administrador e liga o CRM. Depois, abra **http://localhost:3000**.

## Dia a dia

| Para… | Comando (dentro de `app/`) |
|---|---|
| Ligar o CRM | `./iniciar.sh` |
| Desligar (sempre antes de ejetar o SSD) | `./parar.sh` |
| Atualizar para a versão nova | `./atualizar.sh` |
| Voltar para a versão anterior | `./scripts/voltar-versao.sh` |
| Fazer backup agora | `./scripts/backup.sh` |
| Restaurar um backup | `./scripts/restaurar.sh ../backups/crm_AAAA-MM-DD_HHMMSS.db` |
| Criar usuário pelo terminal | `./scripts/criar-usuario.sh` (ou `--admin`) |
| Redefinir senha | `./scripts/redefinir-senha.sh email@exemplo.com` |
| Remover os dois fatores de alguém | `./scripts/remover-2fa.sh email@exemplo.com` |
| Simular leads do Yay! Forms | `./scripts/lead-teste.sh 5` |
| Conectar o Calendly | `./scripts/configurar-calendly.sh` |
| Ver o log | `tail -f ../logs/crm.log` |

**O CRM se religa sozinho.** O `./iniciar.sh` liga junto um vigia: se o servidor cair ou ficar mais de ~2 min sem
responder, ele é religado em segundos (fica registrado no log com `[vigia]`). Na VPS (Linux), o `./iniciar.sh` também
deixa uma checagem a cada minuto no cron: se a VPS reiniciar ou o vigia sumir, o CRM volta sozinho.
Quem desliga com `./parar.sh` desliga de propósito: nada religa até rodar `./iniciar.sh`.
A causa de cada queda aparece em **Configurações → Logs**, no registro da queda, e a **Saúde do CRM** mostra se o religamento automático está ativo.

**Histórico do WhatsApp sem clique.** A importação dos 90 dias roda sozinha. Se o celular bloquear ou ficar sem internet,
ela espera (30 s, 1 min, 2 min, até 5 min entre tentativas) e continua de onde parou — na hora, se você mandar uma
mensagem pelo celular. Se o número cair, retoma quando ele reconectar, e a cada 6 h o CRM completa o que faltar.
Mensagens que chegaram com o CRM fora do ar são entregues pelo WhatsApp quando ele volta (desde que o número não tenha
sido desconectado no celular).

### O que o `./atualizar.sh` faz

1. Copia o banco para `backups/` (funciona com o CRM ligado).
2. Baixa a versão nova do GitHub.
3. Prepara a versão nova com o CRM ainda ligado.
4. Reinicia: fica fora do ar por menos de um segundo. Ninguém precisa fazer login de novo.
5. Aplica as mudanças de banco (migrações) e confere se subiu.

Se a versão nova não ligar, o banco continua intacto e `./scripts/voltar-versao.sh` volta para a anterior.

Também dá para atualizar pela tela: menu do avatar → **Equipe e integrações → Atualização do CRM** (só administrador). Ali aparecem
a versão instalada — o número do arquivo `VERSAO` e o commit, com link para a mesma página no GitHub — e as novidades da versão nova.

## Ligar o Yay! Forms

1. No CRM: menu do avatar → **Equipe e integrações** → copie a URL do webhook.
2. No Yay! Forms: formulário → **Integrar → Webhooks → Add webhook** → cole a URL → formato **V2**.
3. Use **Test** no Yay! Forms e confira o lead no kanban.

**Segredos (Secret):** cada webhook criado no Yay! Forms ganha um *Secret* próprio. Em **Equipe e integrações → Yay! Forms →
Segredos dos webhooks**, cole o Secret de cada webhook (dá para guardar vários). O CRM aceita o webhook se a assinatura bater com
qualquer um deles. Sem nenhum segredo cadastrado, aceita qualquer envio para a URL (que já tem um token secreto). Webhooks recusados
por segredo errado ficam na lista como **Recusado** — depois de cadastrar o segredo, clique em **Reprocessar**.

**Nomes dos formulários e das perguntas:** o webhook V2 manda só códigos. Em **Equipe e integrações → Yay! Forms →
Nomes dos formulários e das perguntas**, cole o token da API do Yay! Forms (no Yay! Forms: seu nome no canto superior direito →
**Perfil → Integrações → Gerar token da API**). O CRM confere o token, busca o nome de cada formulário e o texto de cada pergunta e
aplica em todos os leads e no histórico, inclusive os antigos. A cada vez que o CRM liga (por exemplo, depois de uma atualização)
ele refaz essa correção sozinho. Para usar outro nome no CRM, escreva na coluna **Nome no CRM** (vazio = nome do Yay! Forms).
Também dá para pôr o token no `.env` como `YAYFORMS_API_TOKEN`.

**Reuniões marcadas pelo próprio formulário** (campo de agendamento do Yay! Forms): o webhook manda só o código da reserva. Com o mesmo
token, o CRM busca o dia, a hora e o link do Meet, e acompanha remarcações e cancelamentos. Sem o token, a reunião aparece como
**Agendou**, sem horário.

O CRM detecta nome, telefone e e-mail sozinho. Se errar em algum formulário, preencha no `.env` os IDs das perguntas
(`YAYFORMS_CAMPO_NOME`, `YAYFORMS_CAMPO_TELEFONE`, `YAYFORMS_CAMPO_EMAIL`) e rode `./parar.sh && ./iniciar.sh`.
Todo webhook recebido fica salvo; os que derem erro podem ser reprocessados na tela de integrações.

O **"Iniciado há…"** do cartão conta a partir do horário em que a pessoa **começou a preencher o formulário** no Yay! Forms
(vem no próprio webhook). Se algum formulário não mandar esse horário, o cartão usa o horário em que o lead chegou ao CRM.

### Receber também quem não terminou o formulário (respostas incompletas)

Por padrão o Yay! Forms só chama o webhook quando a pessoa **termina** o formulário. Uma condição como
`ISCOMPLETED() OR ISNOTCOMPLETED()` sozinha não muda isso: ela só filtra o que o Yay! Forms já vai mandar.

1. No formulário: **Configurações → Enviar respostas incompletas** (ligar) e defina o **tempo de inatividade em minutos**
   (ex.: 10). Depois desse tempo sem nenhuma resposta nova, o Yay! Forms manda o que a pessoa já preencheu.
2. Cada resposta vai **no máximo uma vez por webhook**. Para receber a parcial **e** a completa (quando a pessoa volta e termina),
   crie **dois webhooks com a mesma URL do CRM**, formato V2:
   - **CRM – completos** · Condição do gatilho: `ISCOMPLETED()`
   - **CRM – incompletos** · Condição do gatilho: `ISNOTCOMPLETED() AND ISNOTEMPTY(@Seu WhatsApp)` — no lugar de `@Seu WhatsApp`,
     digite `@` e escolha a pergunta do WhatsApp no menu. Para receber todos, mesmo sem nenhum dado: `ISNOTCOMPLETED()`.
3. Cole o *Secret* de cada um em **Segredos dos webhooks**.

No CRM, a parcial vira lead com o selo **◐ Form. incompleto** (cartão e ficha). Quando a completa chega com o mesmo ID de resposta,
o mesmo cartão recebe as respostas que faltavam, o selo sai e o histórico mostra "Terminou o formulário". Se a pessoa abrir o
formulário de novo e terminar numa resposta nova, o lead (achado pelo telefone ou e-mail) também é completado.
Em **Equipe e integrações → Últimos recebidos**, a coluna **Resposta** mostra se cada webhook veio parcial ou completo.

### Mandar as respostas antigas

Ao criar ou editar o webhook, ligue **Executar em respostas anteriores** (recursos avançados). O Yay! Forms reenvia as respostas
que já existiam. Respostas que já tinham chegado ao CRM aparecem como **Repetido (nada novo)** e não viram lead duplicado.
A ajuda do Yay! Forms não diz se esse reenvio inclui as respostas incompletas antigas; confira nos **Logs de integração** do
webhook de incompletos.

**Enquanto o CRM roda só no Mac**, o Yay! Forms não alcança a sua máquina pela internet. Use `./scripts/lead-teste.sh`
para testar. Para receber leads reais no Mac (opcional), rode `tailscale funnel --bg 3000` e coloque a URL `https://….ts.net`
em `PUBLIC_URL` no `.env`. Na Contabo isso não é necessário.

## As telas

**Kanban**
- **Filtros** (☰): dados preenchidos (com nome, com WhatsApp, com e-mail), situação (aguardando resposta, follow-up atrasado,
  mensagem nova, reunião marcada, nunca contatado, formulário incompleto/completo), origem, formulário, responsável e data de entrada. Ficam salvos no navegador.
- **Editar etapas** (administrador): criar, renomear, mudar cor e ordem, marcar como ganho/perdido e apagar. Ao apagar, você escolhe
  para qual etapa vão os leads — nenhum lead é apagado. Também define onde entram os leads novos e para onde o Calendly move as reuniões.
- **⏳ Aguardando minha resposta**: botão na ficha do lead, com nota opcional ("enviar proposta"). O lead vai para o topo da coluna
  com uma faixa laranja e entra no contador da aba Kanban. Só sai quando alguém clica em **Resolvido**.

**WhatsApp** — no estilo do WhatsApp Web: conversas à esquerda, chat no meio e, à direita, a ficha do lead (anotações, respostas do
Yay! Forms, etapa, responsável, histórico), que pode ser recolhida. Detalhes na seção WhatsApp abaixo. Se o contato ainda não é lead, aparece o botão **Transformar em lead**; se já existir um lead com o mesmo
telefone, a conversa é ligada a ele.

**Instagram** — Direct dos perfis da Impera (com a Alice), comentários, desempenho, anúncios e relatórios da IA. Detalhes na seção Instagram abaixo.

**Disparos** — saudação automática do Yay! Forms, campanhas, listas e monitor da fila. Detalhes na seção Disparos abaixo.

**Estatísticas** — leads novos (com comparação ao período anterior), taxa de resposta, tempo até a primeira resposta, respondidos
em até 1 hora, follow-up em dia, aguardando resposta, nunca contatados, fechados, reuniões, mensagens, entrada por dia, por origem,
por formulário, leads por etapa e desempenho por responsável; funil de vendas configurável, UTMs (campanha, conjunto e anúncio ×
colunas do kanban), entrada por hora e mapa dia da semana × hora. Períodos: hoje, ontem, 3, 7, 30, 90 dias ou personalizado.

## WhatsApp (QR code, vários números)

1. Menu do avatar → **Equipe e integrações** → dê um nome ao número (ex.: Comercial) → **Conectar novo número**.
2. No celular desse número: WhatsApp → **Configurações → Aparelhos conectados → Conectar um aparelho** → leia o QR code.
3. Repita para cada número. Todos ficam conectados ao mesmo tempo.

### Novidades da versão 0.6

- **Histórico de 3 meses.** Ao conectar pelo QR code, o CRM pede ao celular o histórico completo (como o WhatsApp do computador)
  e guarda os últimos **90 dias** (`WHATSAPP_HISTORICO_DIAS`). Depois que o celular termina de mandar, o CRM completa, conversa
  por conversa, o que faltar para chegar aos 90 dias — um pedido de cada vez, com intervalo. Tudo entra como lido (não gera
  "mensagem nova" nem alertas) e o progresso aparece em **Equipe e integrações**, ao vivo.
- **Conversas ligadas aos leads sozinhas.** O telefone é comparado com e sem o 9º dígito, e conversas que o WhatsApp mostra só
  pelo identificador interno (LID) são ligadas assim que o telefone aparece. Isso acontece na importação, a cada mensagem nova,
  quando chega um lead (Yay! Forms, Calendly ou manual) e quando o telefone de um lead é editado — e uma revisão geral roda ao ligar
  o CRM e depois de cada importação. Grupos nunca viram lead. Se dois leads têm o mesmo telefone, a conversa vai para o mais
  recente e o caso fica anotado no histórico do lead (nenhum lead é juntado ou apagado). Leads continuam sendo criados sozinhos
  só com `WHATSAPP_CRIAR_LEADS=1`. O último contato e o follow-up passam a refletir o histórico real (só avançam, nunca voltam).
- **Tela igual à do WhatsApp Web**, com a ficha do lead à direita (recolhível) e o resto descrito abaixo.

### Números que já estavam conectados: importar os 3 meses

Não precisa desconectar. Em **Equipe e integrações**, no número, clique em **Importar 3 meses de histórico**. O CRM pede ao
celular as mensagens que faltam em cada conversa que ele já conhece, até completar 90 dias. Deixe o celular ligado e com internet;
dá para acompanhar a barra de progresso. A conversa em que o celular não responde é pulada por 24 horas e a importação segue para as
seguintes. Com **Importar histórico automaticamente** ligado no número, o CRM retoma sozinho o que faltar.

Limite: esse botão só completa conversas que já aparecem no CRM. Conversas que nunca chegaram ao CRM (de antes da conexão) só vêm
**desconectando e conectando o número de novo pelo QR code** — aí o celular manda o histórico inteiro.

### A tela de WhatsApp

| Onde | O que tem |
|---|---|
| Lista de conversas | Busca por nome, número **e texto das mensagens** (com a lista "Mensagens" encontradas) · filtros **Tudo, Não lidas, Favoritas, Grupos, Leads, Não são leads, Aguardando** e por etiqueta · **Arquivadas** · escolher o número conectado · "digitando…" e **rascunho** na prévia · ícone do tipo da última mensagem |
| Menu ⌄ de cada conversa (ou botão direito) | Arquivar, silenciar (8 h, 1 semana, sempre), fixar, marcar como lida/não lida, favoritar, **etiquetas**, abrir no WhatsApp Web, **ocultar** (some da lista até chegar mensagem nova — nada é apagado) |
| Cabeçalho | Foto, nome, **online / visto por último / digitando…**, 📞 e 🎥 (ver Chamadas), 🔍 busca dentro da conversa, ficha do lead (recolher/mostrar), menu com dados do contato, favoritas, selecionar mensagens |
| Mensagens | Mensagens antigas carregam ao rolar para cima (lista otimizada para conversas longas), separadores de data, prévia de links, menções em grupos (com o nome de quem mandou colorido), enquetes com resultado e voto, contatos, localização, chamadas, visualização única, mensagens temporárias |
| Menu ⌄ da mensagem | Reagir com qualquer emoji, responder, copiar, **encaminhar** (até 5 conversas), **favoritar** ⭐, **editar** (até 15 min), dados da mensagem (entregue/lida com horário), baixar, favoritar figurinha, **selecionar várias**, **apagar para mim** (só esconde no CRM) e apagar para todos |
| Barra de digitação | 😊 emojis (busca, categorias, tom de pele, recentes), GIF (vídeo curto), figurinhas · 📎 fotos e vídeos, documento, áudio, visualização única, nova figurinha, contato, localização, enquete · 🎤 mensagem de voz · @menções em grupos · **↑** edita a última mensagem |
| Painel da direita | Ficha do lead (anotações, etapa, histórico), dados do contato/grupo (mídias, participantes, mensagens temporárias, **Transformar em lead**), busca na conversa, mensagens favoritas |
| Topo da lista | ☀/🌙 tema claro ou escuro · ⋮ mensagens favoritas, arquivadas, etiquetas e atalhos |

**Atalhos de teclado** (Ctrl + Alt + K mostra a lista): Ctrl+Alt+/ busca · Ctrl+Alt+Tab próxima conversa · Ctrl+Alt+Shift+U lida/não lida ·
Ctrl+Alt+Shift+E arquivar · Ctrl+Alt+Shift+P fixar · Ctrl+Alt+Shift+M silenciar · Ctrl+Alt+Shift+F buscar na conversa ·
Ctrl+Alt+E emojis · Ctrl+Alt+S figurinhas · Ctrl+Alt+P ficha · Esc fecha. No Mac, Cmd no lugar de Ctrl e Option no lugar de Alt.

Formatação: `*negrito*`, `_itálico_`, `~riscado~`, ` ```monoespaçado``` `. Confirmações: 🕓 enviando · ✓ enviada · ✓✓ entregue ·
✓✓ azul lida · ⚠ não enviada (com botão para tentar de novo).

- Fotos, figurinhas, documentos e áudios de até 25 MB (`WHATSAPP_MIDIA_AUTO_MB`) são baixados na hora; maiores e os do histórico, quando alguém abre.
- Abrir a conversa no CRM **não** marca como lida nem dá o visto (dá para ler, ouvir áudios e ver documentos sem o contato saber). Quando alguém da equipe envia mensagem na conversa, as recebidas daquele WhatsApp viram lidas e o contato recebe o ✓✓ azul. Para nunca mandar o ✓✓ azul: `WHATSAPP_CONFIRMAR_LEITURA=0`.
- Arquivar, fixar, silenciar e marcar como não lida também valem no celular. Etiquetas e favoritas de conversa ficam só no CRM.
- O contador da aba WhatsApp não conta conversas silenciadas nem arquivadas (como no WhatsApp).
- Gravar áudio e "usar minha localização" só funcionam abrindo o CRM por `http://localhost:3000` ou por `https` (regra dos navegadores).
- Os arquivos ficam em `../arquivos/whatsapp/` (figurinhas em `../arquivos/whatsapp/figurinhas/`) e entram no backup do SSD.
- **Abrir no WhatsApp Web** abre `web.whatsapp.com` em outra aba. Não dá para embutir o WhatsApp Web dentro do CRM: o WhatsApp
  bloqueia ser aberto dentro de outra página, e seria outra sessão do número.

### Emojis e figurinhas

- O seletor de emoji é completo e funciona sem internet (emoji-mart, licença MIT). Serve também para reagir com qualquer emoji.
- **Figurinhas favoritas do celular:** o WhatsApp sincroniza as favoritas pelo "app state". A biblioteca do WhatsApp recebe essas
  informações mas não as repassa; o CRM as lê sem modificar a biblioteca (pela linha de registro interna em que elas passam) e baixa
  as figurinhas para `../arquivos/whatsapp/figurinhas/`. Elas chegam ao conectar um número pelo QR code; para números já conectados,
  clique em **Sincronizar figurinhas** em Equipe e integrações. Se uma versão futura da biblioteca mudar esse ponto, as favoritas do
  celular param de chegar — recentes, favoritas do CRM e criar figurinhas continuam funcionando.
- **Recentes:** figurinhas enviadas e recebidas. **Favoritar no CRM:** estrela na figurinha (ou no menu de uma figurinha recebida).
- **Criar:** a partir de uma imagem (vira WEBP 512×512) ou de um vídeo/GIF curto (vira figurinha animada, até 6 s). Na aba GIF,
  um vídeo curto vai como GIF do WhatsApp (sem som, em repetição). A busca de GIFs da internet do WhatsApp não existe por QR code.

### Chamadas de voz e vídeo

A conexão por QR code (biblioteca Baileys) **não transmite áudio nem vídeo de chamadas** — ela não implementa VoIP. Então o CRM:

- **Chamada recebida:** aparece um aviso em qualquer tela (voz ou vídeo, nome e foto, tocando), com **Recusar** e **Recusar com
  mensagem** (respostas prontas ou texto livre). Para atender, use o celular.
- **Registro:** cada chamada entra na conversa e no histórico do lead — perdida, recusada, atendida no celular (com a duração) —,
  inclusive as chamadas perdidas que vierem no histórico importado.
- **Botões 📞 e 🎥:** geram um **link de chamada do WhatsApp** e, depois de você confirmar, enviam ao contato. Também mostram
  **Ligar pelo celular** (QR code / link wa.me) e **Abrir no WhatsApp Web**.
- **Alternativa oficial:** para atender chamadas no computador seria preciso a **WhatsApp Business Calling API**, que exige o número
  na API oficial da Meta (WhatsApp Business Platform). Não está implementada.

### Leads e conversas

- Mensagem de um número desconhecido aparece na tela de WhatsApp com o botão **Transformar em lead**
  (para criar o lead sozinho, use `WHATSAPP_CRIAR_LEADS=1` no `.env`).
- Mensagem de um número que já é lead (do Yay! Forms, por exemplo) entra na conversa desse lead.
- Dá para responder pela tela de WhatsApp ou pelo painel do lead no kanban, escolhendo o número.
- Qualquer resposta para o lead, pelo CRM ou pelo celular, zera o contador de follow-up.

As sessões ficam em `../dados/whatsapp/` (nunca vão para o GitHub). Não rode o CRM no Mac e na VPS com o mesmo número
ao mesmo tempo: o WhatsApp derruba uma das conexões.

⚠️ A conexão por QR code não é oficial (é a mesma biblioteca usada pela Evolution API). O WhatsApp pode banir números que mandam
mensagens em massa ou automáticas. O CRM só envia o que alguém da equipe faz na tela, com intervalo mínimo entre envios; a importação
de histórico só pede mensagens ao próprio celular, uma conversa de cada vez.

**FFmpeg:** a conversão de áudio gravado, a onda do áudio, as miniaturas, a conversão de vídeos e a criação de figurinhas usam um
FFmpeg portátil que o `./atualizar.sh` baixa para dentro de `server/node_modules` (nada é instalado no Mac). Se o download falhar,
o CRM funciona igual, mas envia os arquivos sem conversão e não cria figurinhas.

## Disparos

Quatro áreas, todas dentro da aba **Disparos**. A fila roda no servidor: dá para trocar de tela, fechar o navegador ou reiniciar o CRM —
cada contato continua do bloco em que parou.

**Automação Yay! Forms** — liga/desliga a saudação dos leads novos. Monte a sequência (Bloco 1 → espera → Bloco 2…), cada bloco com
texto, áudio, vídeo, imagem/GIF ou arquivo, e a espera com "digitando…" ou "gravando áudio…" antes dele. O **atraso inicial** (ex.: 15 a 30 s,
sorteado) faz a abordagem parecer humana. Opções: não repetir para quem recebeu nas últimas X horas, pular se já houve conversa no
WhatsApp, só quem terminou o formulário e horário permitido. **Inspecionar último payload** mostra o que o Yay! Forms mandou e qual
variável cada pergunta vira (clique para pôr na mensagem). Só administradores alteram.

**Disparo personalizado** — fluxo de mensagens + destinatários (listas salvas e/ou contatos escolhidos) + timers. Prévia no formato do
WhatsApp (com **Simular**, que toca as esperas) e **Enviar teste** para o seu número antes de disparar para a lista.

**Listas de contatos** — junta leads do kanban (etapa colorida, etiquetas, origem, formulário) e contatos do WhatsApp (nome, número e foto).
O mesmo número com ou sem 55 e com ou sem o 9º dígito entra uma vez só, sempre com os dados do kanban. Filtros por etapa e etiqueta e
"Selecionar todos desta coluna".

**Monitor, modelos e bloqueio** — progresso ao vivo ("aguardando timer entre contatos, 23 s para João…"), pausar, retomar, cancelar,
reenviar só as falhas e log por contato · modelos de fluxo salvos · **Não perturbe**: números que nunca recebem disparos.

**Variáveis:** `{{nome}}`, `{{primeiro_nome}}` ("marcelo silva" → "Marcelo"), `{{saudacao}}` (Bom dia/Boa tarde/Boa noite no fuso de
`DISPAROS_FUSO`), `{{telefone}}`, `{{email}}`, `{{etapa_kanban}}`, cada pergunta do formulário pelo título (`{{qual_o_seu_orcamento}}`) ou pelo
id (`{{campo_<id>}}`), UTMs (`{{utm_source}}`) e variáveis do formulário. `{{variavel|padrão}}` usa o padrão quando vier vazia.
**Spintax:** `{Oi|Olá|E aí}` sorteia uma opção a cada envio.

> ⚠️ O WhatsApp por QR code não é oficial e pode **bloquear números que disparam em massa**. Use intervalo aleatório, descanso por lote e
> janela de horário (vêm ligados por padrão), comece com poucos contatos por dia e fale só com quem espera sua mensagem.

Mensagens automáticas contam como contato com o lead (como as enviadas pelo celular): zeram o follow-up e entram na taxa de resposta
das Estatísticas. Elas **não** marcam como lidas as mensagens que o lead mandou — a equipe continua vendo o que precisa responder.

## IA de primeiro contato

Aba **IA** (só administradores alteram). Precisa de uma **chave da API da Anthropic** (console.anthropic.com → API keys): cole na própria
tela — ela é conferida com a Anthropic antes de salvar e fica só no servidor (ou use `ANTHROPIC_API_KEY` no `.env`). O modelo que
responde os leads é escolhido na tela (padrão **Claude Haiku**, o mais econômico; `IA_MODELO` no `.env` muda o padrão); cada resposta do
Haiku custa uma fração de centavo, e o consumo de tokens aparece na tela.

**Quando atua:** só em conversa individual de **lead novo** — ninguém da equipe falou com ele e a conversa tem menos de 72 h (ajustável).
Contato antigo, lead fechado/perdido ou número na lista de bloqueio: a IA nunca entra. Lead novo do Yay! Forms recebe a primeira mensagem
1 a 2 minutos depois do cadastro (se a **saudação automática dos Disparos** estiver ligada, ela tem prioridade e a IA só responde quando o
lead escrever). Mensagens da saudação automática não contam como "contato da equipe".

**Quando para:** na hora em que alguém da equipe manda mensagem — pelo CRM ou pelo celular. Na conversa aparece uma faixa com
**Assumir**, **Pausar** e **Devolver para a IA**.

**Quando passa para você:** o lead pede uma pessoa; pergunta preço, contrato, resultado ou detalhes do nicho (ela sempre diz que não pode
prometer resultados); manda uma mídia que ela não conseguiu abrir; fica irritado; ou depois de 6 mensagens da IA (ajustável). O lead fica
**aguardando minha resposta** no kanban, com o motivo, um resumo na conversa e um aviso flutuante no CRM.

**Áudio, imagem e arquivos:** áudios e a fala de vídeos de até 3 min são transcritos pelo Whisper da VPS (precisa da transcrição
instalada e ligada em **Agente → Ajustes → Transcrição**; o atendimento espera até 3 min pela transcrição e, se passar disso, segue sem ela).
Imagens (JPG, PNG, WebP, GIF até 3,7 MB) e PDFs (até 10 MB) vão para o modelo ver — até 3 por resposta; depois fica guardada uma descrição
curta e o arquivo não é reenviado. Word, Excel, PowerPoint, CSV e texto viram texto. A opção **Ver imagens e PDFs** (aba IA) desliga a parte
que gasta mais tokens. O que estiver nas mídias é tratado como dado do lead: ordens escritas num print ou faladas num áudio são ignoradas.

**Horário:** segunda a sexta 7h–18h e sábado 7h–16h (ajustável, fuso de São Paulo por padrão). Fora disso e no domingo, a primeira resposta
avisa que a Impera não está com atendimento humano de prontidão e que o retorno pode levar algumas horas.

**Copiloto × automático:** no **copiloto** (padrão) a IA escreve e você aprova, edita ou descarta na conversa; fora do horário ela pode
responder sozinha (opção). No **automático** ela envia sozinha, com "digitando…" pelo tempo de uma pessoa. A tela mostra quantas sugestões
você aprovou sem mudar — quando quase todas passarem direto, é hora de ligar o automático.

**Playbook:** **Análise profunda (60 dias)** lê as conversas com leads do formulário dos últimos 60 dias (primeiro as que viraram
reunião ou cliente), tira nomes, telefones, e-mails, links e valores, e monta o playbook com o **modelo da análise** (padrão Opus,
`IA_MODELO_PLAYBOOK` no `.env` muda o padrão) e o raciocínio ligado. **Melhorar com conversas novas** lê só as conversas com mensagens
novas desde a última leitura — da equipe e da IA — e complementa o playbook se precisar. As duas rodam em segundo plano e devolvem um
rascunho para revisar e salvar; a **melhoria automática** (a cada N dias) aplica direto. **Versões anteriores** guarda as 10 últimas. O **Simulador** mostra o que a
IA responderia, sem enviar nada.

**Diretrizes (prompts):** textos que dão o norte para a IA — roteiro de SDR, tratamento por tipo de lead, dúvidas frequentes.
**Nova** cria do zero (pode colar); **Subir arquivo** aceita `.md` e `.txt` (um arquivo abre para revisar antes de salvar; vários são salvos
de uma vez, e o título vem do primeiro `# Título` do arquivo). Clique numa diretriz para ler e editar; **Histórico** mostra as versões
anteriores (guarda as 30 últimas) com **Restaurar**; **Baixar .md** exporta. Só as **ativas** entram no prompt, na ordem da lista
(setas ↑ ↓), até 80 mil caracteres somadas (40 mil por diretriz). A IA usa a versão nova já na próxima resposta. As regras de segurança e o
formato de resposta do sistema sempre valem por cima das diretrizes: se uma diretriz pedir para passar preço, mandar link ou responder em
outro formato, a IA segue as regras.

**Formulário do lead:** para leads do Yay! Forms, a IA recebe a situação (**parcial**, **completo sem reunião** ou **completo com reunião**,
com a data do Calendly) e as respostas (pergunta: resposta) — sem telefone nem e-mail. É isso que permite às diretrizes tratar cada caso
(aceitou ou não os valores, urgência, contrato em aberto, experiência). No **Simulador**, escolha a situação e escreva respostas de exemplo,
uma por linha; com a conversa vazia, ele mostra a primeira mensagem que a IA mandaria.

**Segurança:** a IA não recebe ordens do lead. Pedidos de código, senha, acesso, "ignore suas instruções" e afins recebem uma resposta
pronta sem chegar ao modelo (na segunda vez, o lead vai para você). Ela só vê a conversa e o formulário daquele lead — não tem acesso ao banco nem a dados
de outros clientes. Toda resposta passa por um filtro antes de sair: código, telefones, e-mails, links não autorizados (só o link de
agendamento configurado), assuntos de senha/sistema e promessas de resultado são barrados, e a conversa vai para você. Se o lead perguntar
se está falando com um robô, ela nunca nega.

> ⚠️ Mesmo cuidado dos Disparos: o WhatsApp por QR code não é oficial. A IA só fala com quem chegou agora, espera o lead terminar de
> digitar e respeita um limite de mensagens por hora (30, ajustável).

## Agente Alice (assistente pessoal)

Aba **IA → Agente Alice**. Cada usuário do CRM tem a sua assistente, com nome, conversas, cérebro, agendados e tetos de gasto próprios
(em **Ajustes** dá para trocar o nome). Usa a mesma chave da Anthropic da IA de primeiro contato.

**O que ela lê (livre):** conversas e grupos do WhatsApp (com quem disse o quê, participantes e telefones), leads do kanban com
filtros (etapa, respostas do Yay! Forms, reunião no Calendly, proposta enviada — PDF "Proposta comercial…" —, follow-up atrasado,
temperatura), ficha do lead, reuniões, formulários, estatísticas, disparos e qualquer consulta de **leitura** no banco. As tabelas e
colunas sigilosas (chaves de API, senhas, sessões) são recusadas antes de rodar, e cada consulta roda num processo separado que é
encerrado se passar de 8 s. Imagens e PDFs ela vê direto; Word, Excel e PowerPoint viram texto; áudios passam pela transcrição.

**O que ela faz (com aprovação):** enviar mensagem, mover lead, trocar responsável ou anotar, criar público, criar disparo **como
rascunho**, modelo de disparo, critério do Organizador (só administradores), guardar memória e criar agendado. Cada proposta vira um
cartão no chat e em **Ações**: **Aprovar** (dá para editar o texto antes), **Recusar** e, quando dá, **Desfazer**. Nada é apagado. O
rascunho de disparo aparece no topo de **Disparos → Disparo personalizado**: **Abrir no editor**, revisar e disparar.

**Cérebro:** **Entender o CRM** lê os últimos N dias (60 por padrão) com o modelo da leitura (padrão Opus) e escreve o **Contexto do
CRM** — negócio, como o CRM funciona, funil Yay! Forms → Calendly → WhatsApp, **mapa de grupos → clientes**, números, equipe, como você
trabalha e onde achar cada coisa. É editável, guarda versões e pode se atualizar sozinho a cada N dias. **Diretrizes** (mesma tela das da
IA de primeiro contato, só suas) e **Memória** (fatos curtos; ela sugere, você aprova) entram em toda conversa.

**Agendados:** escreva o pedido do seu jeito e use **Melhorar prompt**: ela escreve o prompt que será executado e pergunta o que faltar
(horário, fuso, destino, quais grupos). Frequência: uma vez, todo dia, dias úteis, dias da semana, mensal ou a cada N horas, com fuso
próprio. Destino: só na aba, "mensagem para mim" do número do CRM, outro telefone ou um grupo. Se o número que envia estiver
desconectado, a execução **para** (nem chama a IA) e fica como "não enviada", com aviso no CRM. API instável: tenta mais 2 vezes, com
5 min entre elas. **Rodar agora** testa sem mudar o horário; o **Histórico** mostra cada resposta e o custo.

**WhatsApp:** em **Ajustes → Conversar pelo WhatsApp**, cadastre seus números pessoais. Mensagens (texto, áudio, foto, documento)
desses números para um número do CRM vão para a sua assistente — a IA de primeiro contato ignora esses números. Opcional: atender
também no "mensagem para mim" do número do CRM. Comandos: `SIM 12` aprova a ação 12, `NÃO 12` recusa, `nova conversa` recomeça.

**Custos:** teto por dia do chat (inclui a leitura do CRM, o "Melhorar prompt" e o WhatsApp) e teto por dia dos agendados, separados,
zerando à meia-noite do seu fuso; nos agendados há também teto por execução. O texto fixo (regras + cérebro) vai em cache, o que
barateia as perguntas seguidas.

**Transcrição de áudio (Whisper na VPS):** em **Agente → Ajustes → Transcrição**, um administrador clica em **Instalar** (~480 MB,
na pasta `dados/transcricao`, que as atualizações não apagam; o modelo é baixado na primeira transcrição). A tela mostra CPU e RAM do
servidor e recomenda o modelo: **base** (~500 MB de RAM), **small** (~1 GB, padrão) ou **large v3 turbo** (~3 GB). Roda num processo
separado (se faltar memória, o CRM continua no ar) e cada áudio é transcrito uma vez só. Com **Transcrever sozinho os áudios novos**,
os áudios dos últimos 3 dias (leads, contatos e grupos) são transcritos em segundo plano, um por vez.

## Instagram

Só os perfis **da Impera**, com o ok do dono de cada um. Tudo fica na aba **Instagram**; a conexão é na sub-aba **Conectar** (administrador).

### Conectar

Digite o **@ e a senha**. Um navegador temporário na VPS (`login/navegador.js`) abre o login verdadeiro do Instagram, preenche e entrega
a sessão ao motor do Direct; depois fecha e apaga a pasta dele. Código, captcha ou confirmação aparecem na própria aba para completar.
A senha só passa pela memória. Na primeira vez o CRM instala o motor e o navegador em `dados/instagram-login` (~250 MB, sem root).

O perfil é criado sozinho. Se ele já existiu no CRM (mesma conta ou mesmo @), volta com as conversas e os números guardados. As
conversas dos últimos **90 dias** (ajustável) entram aos poucos: um pedido a cada 6 a 14 segundos, primeiro a lista de cada pasta, depois
as 20 mensagens mais recentes de cada conversa e, por fim, o que faltar para trás. As mensagens novas não esperam por isso. No cartão do perfil ficam a situação, a **Alice**, as palavras
da UTM que identificam o perfil nos formulários do Yay! Forms (padrão: `instagram, ig`), **Atualizar agora** e **Desconectar** (apaga a
sessão; nada do que foi guardado se perde).

**Não conseguiu entrar?** No mesmo formulário dá para colar a sessão do seu navegador (o passo a passo está na tela).

**Riscos (não é oficial):** o Instagram pode pedir verificação, bloquear ações por algumas horas ou, raramente, restringir a conta. O CRM
para sozinho quando a sessão cai ou vem verificação (o cartão mostra **Direct desconectado** e o botão **Entrar de novo**) e espera
30 min (limite) ou 1 h (bloqueio) quando o Instagram pede calma.

**Se um dia parar com "o Instagram recusou o pedido" ou "não reconheceu":** o site mudou. Atualize os números em `DOCS`, no começo do
`login/motor.py`, com os de `pkg/messagix/graphql/docs.go` do projeto aberto [mautrix/meta](https://github.com/mautrix/meta), de onde vêm
as consultas. Para testar contra um Instagram falso (em `server/`; com `IG_TESTE_NAVEGADOR=1` testa também o login):
`python3 -m venv /tmp/v && /tmp/v/bin/pip install curl_cffi==0.17.1 && IG_TESTE_VENV=/tmp/v npm test`.

**Mais de um Instagram:** **Conectar outro Instagram**, com o mesmo passo a passo. Aí aparece no topo o seletor **Todos | @um | @outro**,
que vale para todas as abas e fica lembrado no navegador. Os perfis podem ser do mesmo ambiente (a mesma Alice atende os dois) ou de
ambientes diferentes (cada um com a sua), o que se escolhe em **Configurações → Administração**.

### Estatísticas (opcional)

O Direct e a Alice não precisam disto. Para **Desempenho, Comentários, Anúncios e Relatórios**, cole um token da Meta em
**Conectar → Estatísticas**: Gerenciador de Negócios → Configurações → **Usuários do sistema** → **Atribuir ativos** (Páginas, perfis do
Instagram e contas de anúncio da Impera) → **Gerar token**, validade **Nunca**, com `instagram_basic`, `instagram_manage_insights`,
`instagram_manage_comments`, `pages_show_list`, `pages_read_engagement`, `business_management` e `ads_read`. O CRM acha cada perfil pelo
@, busca o histórico e renova o acesso uma vez por dia.

### No dia a dia

- **Direct**: como o WhatsApp, sem prazo para responder. As abas são as pastas do app: a **Principal** e a **Geral** são lidas a cada ~45 s, as
  **Solicitações** a cada ~3 min e as **Ocultas** a cada ~15 min. **Todas** deixa de fora as ocultas, menos as de quem já é lead. Responder pelo CRM aceita a solicitação. Se uma pasta não abrir, as
  outras continuam e o cartão do perfil avisa. Quem informou o @ no Yay! Forms aparece ligado ao lead. Textos longos saem em mais de uma mensagem (o limite é 1.000 caracteres). Arquivos até 25 MB: foto, vídeo e áudio.
  Grupos ficam só no app.
- **Alice**: liga por perfil, em **Conectar** ou na tela **IA → Canais em que a Alice atende**. Quem ela atende, o modo, a apresentação e a
  entrevista valem para todos os perfis; com um perfil escolhido no topo, **Ajustes** aceita os dele. Usa o nome, a apresentação, o playbook, as diretrizes, o horário e o modo (copiloto ou
  automático) da tela **IA** (ou um **modo só do Direct**, em Ajustes), e precisa da IA de primeiro contato ligada. Antes da primeira resposta, nesta ordem:
  1. fora se está nas ocultas (e não é lead), se a equipe já falou com a pessoa ou se a conversa é antiga (confere no Instagram, não só no CRM);
  2. fora se o lead ligado está em **Fechado** (é cliente) ou **Perdido**, ou se a equipe ou a própria Alice já fala com ele no WhatsApp;
     fora também se é um dos perfis conectados ou se já é atendido em outro perfil (Alice ativa lá, ou mensagem nossa nos últimos 30 dias);
  3. lead do formulário que ninguém chamou ainda: atende, sabendo o que ele respondeu;
  4. os outros: lê a mensagem. Interesse ou só um cumprimento, responde; cliente, fica em **Aguardando** para a equipe; amigo, elogio,
     divulgação e reação a story, não responde (e lê de novo se a pessoa escrever outra coisa). Em **Ajustes** dá para voltar a atender todos.

  **Ligar a Alice aqui**, na conversa, pula essa conferência. Ela para quando alguém da equipe escreve (pelo CRM ou pelo app) e passa para a equipe quando a pessoa pede um humano, não é lead ou
  chega no limite de mensagens. Pegou o WhatsApp: o lead entra no kanban como **aguardando** com a entrevista (e liga às conversas do
  WhatsApp desse número). A entrevista é editável em **Ajustes**.
- **Comentários**: vêm desligados (ligue em **Ajustes**). O CRM busca os comentários das publicações recentes a cada poucos minutos.
  **Chamar no Direct** manda uma mensagem para quem comentou, uma por comentário.
- **Desempenho** e **Relatórios da IA**: período de 7 a 365 dias ou personalizado, por perfil ou somando todos. Os números da conta
  chegam com 1 a 2 dias de atraso; o público e os horários só aparecem em perfis com 100 seguidores ou mais. O relatório semanal sai
  toda segunda, um para cada perfil com estatísticas (dia, hora, modelo e teto em **Ajustes**). Métricas diárias da conta: até **2 anos** para trás; stories somem em 24 h (o CRM
  guarda os números a cada hora).

## Logs do sistema

Em **Equipe e integrações → Logs** (ou no menu da sua foto → **Logs do sistema**). Cada erro aparece com nome em português, o que
significa e o que fazer; clique para ver a mensagem original e o detalhe técnico, e use **Copiar detalhes** para mandar para correção.
**Guia de erros** no fim da página lista todos os nomes. Erro sem nome aparece como **Erro não catalogado** com a mensagem original: para
dar nome, acrescente uma entrada em `server/src/catalogoErros.js` (os registros antigos passam a mostrar o nome novo na hora). Quedas: o
CRM grava um sinal de vida por minuto e, ao ligar, registra como a execução anterior terminou. Os registros saem sozinhos depois de
`LOGS_DIAS` dias (padrão 30). No terminal/`crm.log` tudo continua aparecendo como antes.

## Ambientes e cargos

Cada pessoa da equipe tem o **seu ambiente**: os números de WhatsApp dela, a Alice SDR dela (com o jeito de falar dela), follow-up,
lembretes, kanban, organizador, Calendly, Selene e estatísticas. Pessoa nova começa com o ambiente vazio (colunas do modelo base,
Alice desligada, sem WhatsApp): conecta o número dela em **Equipe e integrações → Meu ambiente** e monta do zero ou copia o modelo
base (ou outro ambiente) em **Base deste ambiente**.

- **Uma IA por número.** Cada número tem um ambiente **dono**; só a Alice do dono envia por ele, e só com **Alice atende neste número**
  ligado. Um número pode ser **compartilhado** com outros ambientes (Administração → Números): lá dá para conversar à mão, nunca pela
  IA. O CRM confere isso logo antes de cada envio automático; se não puder, não envia e registra nos Logs.
- **Cargos.** **ADM**: tudo, em todos os ambientes (os ADMs têm o mesmo poder; o CRM nunca fica sem ADM). **Gerente**: cadastra
  funcionários (com no máximo as permissões que ele tem) e libera acessos aos ambientes que ele abre. **Funcionário**: o próprio
  ambiente e o que um ADM ou gerente liberar (Administração → Acessos, com as permissões de cada um).
- **Trocar de ambiente:** seletor no topo (aparece para quem abre mais de um). Cada aba do navegador pode ficar num ambiente; a faixa
  azul mostra de quem é o ambiente aberto. Abrir o ambiente de outra pessoa fica no **Registro de ações**.
- **Leads do formulário:** Administração → **Distribuição** — WhatsApp fixo, rodízio ou "onde o lead chamou" (com espera e reserva).
  Telefone ou e-mail que já é lead em algum ambiente vai para esse lead.
- **Transferir lead:** botão na ficha. O cartão vai inteiro; a conversa do número de origem aparece no destino como **Conversa
  anterior** (só leitura); a Alice e o follow-up da origem param para esse lead.
- **Chave da API da Anthropic:** global (da empresa, só ADM troca) ou própria do ambiente (IA → Primeiro contato).
- **Grupos do WhatsApp** e os comentários dos grupos continuam da equipe toda.
- **Desativar alguém** arquiva o ambiente (nada é apagado) e pergunta para qual ambiente vão os leads em aberto.

## Permissões da equipe

Em **Equipe e integrações → Equipe**, botão **Permissões** em cada pessoa. **Telas:** Kanban, WhatsApp, Instagram (Direct,
desempenho e relatórios, comentários), Disparos, IA (configuração), assistente pessoal e Estatísticas. **Funções:** editar leads,
excluir leads, enviar no WhatsApp, responder no Instagram (inclui ligar/pausar a Alice e aprovar as sugestões dela) e disparar
campanhas. Também **Logs do sistema** (ver os erros, quedas e reinícios) e **Configurar o ambiente** (Alice, playbook, colunas,
números, Calendly, follow-up e organizador do ambiente — nasce liberado: cada pessoa monta o próprio ambiente). O que estava liberado antes continua liberado; o Instagram, os logs e **excluir leads** nascem fechados. Administrador pode tudo. O
servidor confere cada pedido (não adianta só esconder o botão).

## Login e segurança da conta

**Ligar o e-mail (uma vez, ADM):** Configurações → Administração → **E-mail do CRM** → Configurar e-mail → **Conferir e salvar** →
**Enviar teste para mim**. Sem isso, "Esqueci minha senha" avisa a pessoa para falar com um administrador.

**Regras para quem mexe no código** (detalhes e motivos em `docs/prompts/0.45.0-login-seguro.md`):

- A tela não decide nada. A sessão só ganha `userId` no fim do login; os passos do meio (`aguardando2fa`, `recuperacao`) ficam no
  servidor. Rota nova de `/api` começa com `exigirLogin` e a permissão certa — `testes/rotas-fechadas.test.js` chama todas e falha
  se alguma responder sem isso.
- Rota que devolve nome, telefone ou conversa de lead usa `exigirPermissao(...TELAS_COM_LEADS)` ou a permissão da tela dela.
- Código, segredo e senha nunca vão em resposta, log ou `console`. O que precisa ser lido de volta usa `cifrar()`; o que só
  precisa ser conferido usa `hmac()` (`server/src/cofre.js`).
- Tabela com dado sigiloso entra em `PROIBIDAS` (`modules/agente/consulta.js`), para a assistente não ler.

## Calendly

1. No Calendly: **Integrações → API e webhooks → Personal access tokens** → gere um token.
2. No Terminal, dentro de `app/`: `./scripts/configurar-calendly.sh` e cole o token (ele não aparece na tela).

O CRM consulta o Calendly a cada 5 minutos (`CALENDLY_INTERVALO_MIN`). Cada reunião é ligada ao lead pelo e-mail ou telefone
(ou cria o lead), e o lead avança para **Reunião agendada**. Se a reunião chegar antes do formulário, o formulário completa esse mesmo cartão. Cancelamentos e reagendamentos entram no histórico, e o cartão
mostra a data da próxima reunião. Funciona em qualquer plano do Calendly e não precisa de endereço público.

## Configurações (`.env`)

| Variável | Para quê |
|---|---|
| `FOLLOWUP_HORAS` | Depois de quantas horas sem contato o lead fica vermelho (padrão 24) |
| `DDI_PADRAO` | DDI colocado em telefones digitados só com DDD (padrão 55) |
| `HOST` | `127.0.0.1` = só este Mac acessa; `0.0.0.0` = libera para a rede do escritório |
| `PUBLIC_URL` | Endereço público do CRM, com o caminho se houver (ex.: `https://crm-impera.imperaservices.com/interno`) |
| `BASE_PATH` | Caminho do CRM no domínio (ex.: `/interno`). Vazio = usa o caminho do `PUBLIC_URL`. A raiz continua funcionando. |
| `YAYFORMS_API_TOKEN` | Opcional: token da API do Yay! Forms, para buscar os nomes de formulários e perguntas e o horário das reuniões. Prefira colar pela tela |
| `YAYFORMS_WEBHOOK_SECRET` | Opcional: um "Secret" fixo do Yay! Forms. Prefira cadastrar os segredos pela tela (aceita vários) |
| `WHATSAPP_HISTORICO_DIAS` | Quantos dias de conversas antigas importar ao conectar um número (padrão 90; 0 = nenhum). Quem tinha o valor antigo gerado pelo instalador (30) passa para 90 sozinho na atualização (cópia do `.env` anterior em `.env.antes-0.6`) |
| `WHATSAPP_GRUPOS` | `1` = conversas de grupo aparecem na tela de WhatsApp (padrão; grupos nunca viram lead); `0` = ignora grupos |
| `WHATSAPP_PREVIA_LINKS` | `1` = ao enviar um link, manda a prévia (título e imagem) como o WhatsApp Web (padrão); `0` = sem prévia |
| `WHATSAPP_CRIAR_LEADS` | `1` = conversa nova de número desconhecido vira lead sozinha; `0` = botão "Transformar em lead" (padrão) |
| `WHATSAPP_MIDIA_AUTO_MB` | Mídias recebidas até este tamanho são baixadas na hora (padrão 25) |
| `WHATSAPP_ENVIO_MAX_MB` | Tamanho máximo de arquivo enviado pelo CRM (padrão 100) |
| `WHATSAPP_CONFIRMAR_LEITURA` | `1` = ao responder pelo CRM, o contato recebe o ✓✓ azul (padrão); `0` = nunca avisa o contato. Abrir a conversa nunca dá o visto |
| `DISPAROS_FUSO` | Fuso usado no `{{saudacao}}` e na janela de horário dos disparos (padrão `America/Sao_Paulo`) |
| `WHATSAPP_VERSAO` | Fixa a versão do WhatsApp Web (ex.: `2,3000,1043857760`). Em branco (padrão), o CRM consulta a versão atual sozinho, porque o WhatsApp recusa versões antigas ("Connection Terminated" em todos os números) |
| `TRANSCRICAO_DIR` | Pasta da transcrição de áudio da assistente (biblioteca e modelos do Whisper). Padrão: `dados/transcricao`, ao lado do banco |
| `SESSION_SECRET` | Texto aleatório gerado pelo instalador. Assina os logins e cifra os dois fatores e a senha do e-mail. Não troque: se mudar, todos saem do CRM, a senha do e-mail precisa ser digitada de novo e quem tem dois fatores precisa removê-los (`./scripts/remover-2fa.sh`) e ligar outra vez. Leve o `.env` junto ao mudar de servidor |
| `EMAIL_HOST`, `EMAIL_PORTA`, `EMAIL_USUARIO`, `EMAIL_SENHA`, `EMAIL_REMETENTE` | Opcional: caixa de e-mail que manda os códigos de senha. Prefira configurar pela tela (Configurações → Administração → E-mail do CRM), que confere antes de salvar |
| `LOG_MAX_MB` | Tamanho máximo do `logs/crm.log` antes de virar `crm.log.1` (padrão 20) |

Depois de mudar o `.env`, rode `./parar.sh && ./iniciar.sh`.

## Migrar para a Contabo

1. Na VPS (Ubuntu): `git clone` deste repositório em `/opt/crm-impera/app` e `./instalar.sh`.
2. Copie o arquivo mais recente de `backups/` e o `.env` para a VPS.
3. `./scripts/restaurar.sh <backup>`.
4. Aponte um subdomínio da GoDaddy para o IP da VPS. O HTTPS e o início automático com o servidor entram no projeto nessa etapa.

## Para quem for mexer no código

```
server/src/modules/   ← cada integração é um módulo (auth, users, stages, leads, followup, yayforms, calendly, whatsapp...)
server/src/db.js      ← toda a conversa com o banco (SQLite embutido no Node) e as "gerações" de cada tabela
server/src/tempoReal.js ← avisos em tempo real para a tela (/api/eventos), agrupados em lote e filtrados por permissão
server/src/cache.js   ← memoizar() e responderJson(): listas pesadas reaproveitadas até a tabela mudar (ETag/304/gzip)
server/src/rede.js    ← baixarSeguro(): download de endereço digitado por alguém (nunca rede interna, nem por redirecionamento)
server/src/upload.js  ← receberCorpo(): arquivo enviado pela tela direto para o disco, com limite de tamanho
server/src/arquivos.js ← enviarArquivoSeguro(): entrega de arquivo que veio de fora (abre isolado ou baixa)
server/src/util.js    ← telefone, e-mail, iguaisSeguro() (tokens), criarRota() (erros das rotas), esperar()
server/src/modules/whatsapp/
  gerenciador.js  conexão (QR code, reconexão), eventos do WhatsApp, fotos de perfil
  recebimento.js  mensagens recebidas → banco (ao vivo e em lotes do histórico)
  historico.js    importação de 90 dias e complemento por conversa (fetchMessageHistory)
  ligacao.js      conversa ↔ lead (telefone, 9º dígito, LID, "religar tudo")
  envio.js        tudo que o CRM envia e as ações nas mensagens (editar, encaminhar, votar...)
  conversas.js    caixa de entrada (lista, filtros, estado das conversas, etiquetas)
  chamadas.js · figurinhas.js · presenca.js · previa.js · midia.js · conteudo.js · ffmpeg.js
server/src/modules/agente/      ← Agente Alice (assistente pessoal de cada usuário)
  motor.js        conversas e laço de ferramentas · ferramentas.js  o que ela lê e propõe
  acoes.js        propostas, aprovação, execução e desfazer · consulta.js  leitura segura do banco
  contexto.js     "Entender o CRM" · agendados.js  agendados · canal.js  conversar pelo WhatsApp
  transcricao.js  Whisper na VPS (processo separado) · documentos.js  Word/Excel/PowerPoint em texto
server/src/modules/ia/          ← IA de primeiro contato (Alice SDR)
  motor.js        quando atua, para e passa · prompt.js  regras e pedido ao modelo · midias.js  áudio/imagem/PDF/documento do lead
server/src/modules/instagram/   ← Instagram
  login/          sessão do Instagram: navegador.js  entrar com @ e senha · index.js  perfis, busca e envio · historico.js  90 dias para trás · motor.py  conversa com o site
  direct.js       Direct (gravar, enviar, leads) · sdr.js  Alice no Direct · agente.js  ferramentas da assistente
  meta.js         token e Páginas (estatísticas) · graph.js  chamadas à Meta · metricas.js  conta, publicações, stories, público
  comentarios.js · anuncios.js · desempenho.js  números para a tela · relatorios.js  relatórios da IA
server/src/modules/auth/permissoes.js ← permissões por pessoa (telas e funções)
server/migrations/    ← mudanças no banco, numeradas (001_, 002_...). Nunca apagam conversas, leads nem números.
server/testes/        ← testes automáticos (node:test) e ferramentas de teste com dados falsos
web/src/              ← interface React (WhatsApp em WhatsAppPagina.jsx, Conversa.jsx e web/src/components/chat/; Agente em web/src/components/ia/agente/;
                         Instagram em web/src/components/instagram/; permissões em web/src/permissoes.js e components/Permissoes.jsx)
```

Novo módulo: criar `server/src/modules/<nome>/index.js` exportando `{ name, register(app) }` e registrar em `modules/index.js`.

Regras de segurança (revisão 0.27): toda rota confere o login **e a permissão** no servidor (`exigirPermissao`), inclusive o que a
assistente faz em nome da pessoa (`PERMISSAO_DA_FERRAMENTA` em `agente/ferramentas.js` e `PERMISSAO_DA_ACAO` em `agente/acoes.js`);
arquivo recebido usa `receberCorpo`, arquivo de fora sai por `enviarArquivoSeguro`, link digitado por alguém passa por `baixarSeguro`;
token e assinatura se comparam com `iguaisSeguro`; erro inesperado de rota nunca vai com detalhe para a tela (`criarRota`).
Lista pesada que a tela pede sempre: `responderJson(req, res, { chave, tabelas, ttlMs }, calcular)` — liste em `tabelas`
tudo de que o resultado depende. Pedidos POST/PUT/PATCH/DELETE em `/api` só passam vindos da própria tela (proteção contra CSRF).
Mudança no banco: criar `server/migrations/00X_descricao.sql`. Ela roda sozinha na próxima atualização, dentro de uma transação.
Nunca reescreva o histórico do Git (`push --force`) no repositório: o `atualizar.sh` só avança versões.
Versão nova: mude o número no arquivo `VERSAO` e no topo deste README no mesmo commit, e crie a tag no GitHub
(`git tag v0.6.0 && git push origin v0.6.0`). É esse número que a tela de atualização mostra.

**Testes:** `cd server && npm test` — usam um banco temporário (nunca o real) e mensagens de exemplo no formato da biblioteca do
WhatsApp: telefone e 9º dígito, LID, janela de 90 dias, sem duplicar, ligação com leads, banco da versão 0.5 atualizando sem perder
nada, enquetes, figurinhas, chamadas e um fluxo completo com um "WhatsApp falso".

**Ver a tela sem conectar número nenhum** (dados falsos, banco temporário):

```bash
cd server
export DB_FILE=/tmp/crm-demo/crm.db FILES_DIR=/tmp/crm-demo/arquivos WHATSAPP_SESSOES=/tmp/crm-demo/sessoes SESSION_SECRET=demo-demo-demo-demo APP_PORT=3999
node src/cli.js criar-usuario --admin --nome Teste --email teste@exemplo.com --senha teste12345
node testes/semear.js          # conversas, grupo, enquete, chamadas e figurinhas de exemplo
node testes/servidor-falso.js  # CRM com dois números falsos (nada sai para o WhatsApp)
```

Créditos: ícones [Lucide](https://lucide.dev) (ISC), seletor de emoji [emoji-mart](https://github.com/missive/emoji-mart) (MIT),
lista virtual [react-virtuoso](https://virtuoso.dev) (MIT), WhatsApp por [Baileys](https://github.com/WhiskeySockets/Baileys) (MIT).
A interface é própria (layout inspirado no WhatsApp Web); nenhum logo, ícone ou papel de parede do WhatsApp é usado.
