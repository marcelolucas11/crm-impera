// Catálogo de erros do CRM: dá um NOME em português para os erros mais comuns (que chegam com código ou em inglês),
// explica o que significam e o que fazer. Usado pelos logs (Equipe e integrações → Logs), pelas respostas de erro da
// API (a tela recebe o nome em vez de "Timed Out") e pelo Guia de erros da tela de logs.
//
// Como funciona: classificar() testa a mensagem contra os padrões, na ordem da lista (os mais específicos primeiro).
// Sem padrão que bata, usa o status HTTP (502, 504...). Sem nada, vira "Erro não catalogado" da origem.
// Para dar nome a um erro novo: acrescente uma entrada aqui (codigo único, em MAIÚSCULAS) — os logs antigos com a
// mesma mensagem passam a mostrar o nome novo na hora, porque o nome é calculado na leitura.
//
// Campos: codigo, nome, grupo (seção do guia), nivel (erro | aviso | queda | info), significa, fazer,
//   padroes (expressões testadas na mensagem), status (HTTP, só quando nenhuma mensagem bateu),
//   origens (só vale para estas origens), tecnico (a mensagem original é técnica/inglês: a tela mostra o nome),
//   tela (frase curta para a tela; sem ela, usa "nome: fazer").

export const ORIGENS = {
  servidor: 'Servidor do CRM',
  navegador: 'Navegador (tela)',
  whatsapp: 'WhatsApp',
  ia: 'IA (Alice / Claude)',
  instagram: 'Instagram',
  calendly: 'Calendly',
  yayforms: 'Yay! Forms',
  notificacoes: 'Notificações do app',
  disparos: 'Disparos',
  email: 'E-mail do CRM',
};

const GRUPOS = {
  quedas: 'Quedas e reinícios',
  conexao: 'Conexão com o CRM (o que aparece na tela)',
  servidor: 'Servidor, disco e banco de dados',
  whatsapp: 'WhatsApp',
  ia: 'IA (Alice / Claude)',
  instagram: 'Instagram',
  calendly: 'Calendly',
  yayforms: 'Yay! Forms',
  notificacoes: 'Notificações do app',
  email: 'E-mail do CRM',
  disparos: 'Disparos',
  midia: 'Áudio, vídeo e transcrição',
};

export const CATALOGO = [
  // ------------------------------------------------------------------ quedas e reinícios (gravados pelo próprio CRM)
  {
    codigo: 'CRM_CAIU', nome: 'CRM caiu e reiniciou', grupo: 'quedas', nivel: 'queda',
    significa: 'Um erro grave, sem tratamento no código, derrubou o CRM. Ele é religado sozinho em poucos segundos (serviço do sistema na VPS ou vigia no Mac). Enquanto isso a tela mostra "CRM fora do ar (502)".',
    fazer: 'Se acontecer mais de uma vez, use "Copiar detalhes" neste log e mande para correção: o detalhe técnico mostra onde quebrou.',
  },
  {
    codigo: 'CRM_PAROU_SEM_AVISO', nome: 'CRM desligou sem avisar', grupo: 'quedas', nivel: 'queda',
    significa: 'O CRM parou de repente e não conseguiu registrar o motivo. As causas mais comuns: falta de memória na VPS (o sistema mata o processo), processo encerrado à força (kill -9) ou o computador/SSD desligado sem ./parar.sh.',
    fazer: 'Veja a memória no último sinal (no detalhe). Se estava alta, a VPS precisa de mais RAM ou algo está consumindo demais. Se repetir, mande o detalhe para análise.',
  },
  {
    codigo: 'VPS_REINICIOU', nome: 'Servidor (VPS) foi reiniciado', grupo: 'quedas', nivel: 'queda',
    significa: 'A máquina inteira onde o CRM roda foi reiniciada (manutenção da Contabo, queda de energia, reinício manual — ou o Mac, se o CRM roda nele). O CRM voltou sozinho quando a máquina ligou.',
    fazer: 'Nada, se foi de propósito. Se não foi, veja o painel da Contabo (avisos de manutenção ou falta de recursos).',
  },
  {
    codigo: 'CRM_JA_ESTAVA_FORA', nome: 'CRM parou antes de a máquina reiniciar', grupo: 'quedas', nivel: 'queda',
    significa: 'O CRM já estava parado havia alguns minutos quando a máquina (VPS) foi religada. Ou a máquina ficou desligada esse tempo todo, ou só o CRM caiu e alguém reiniciou a máquina para ele voltar.',
    fazer: 'Veja a "Causa provável" e o detalhe técnico (o que o vigia anotou). Se os outros serviços da VPS continuaram no ar, foi só o CRM: use "Copiar detalhes" e mande para correção.',
  },
  {
    codigo: 'PORTA_OCUPADA', nome: 'Outro programa está na porta do CRM', grupo: 'quedas', nivel: 'erro',
    padroes: [/EADDRINUSE/i, /porta \d+ já está em uso/i],
    significa: 'O CRM não conseguiu ligar porque outro programa da máquina está usando a porta dele. Enquanto isso a tela mostra "CRM fora do ar (502)".',
    fazer: 'Na VPS, veja quem está na porta com: ss -ltnp | grep 3100. Mude a porta do outro programa. O vigia continua tentando ligar o CRM.',
  },
  {
    codigo: 'VIGIA_DESLIGADO', nome: 'Religamento automático desligado', grupo: 'quedas', nivel: 'aviso',
    significa: 'O CRM está no ar, mas uma das proteções que o religam sozinho (o vigia ou a checagem por minuto) não está rodando. Se ele cair agora, pode ficar fora do ar até alguém ligar.',
    fazer: 'Na VPS, rode: sudo -u crm /opt/crm-impera/app/parar.sh && sudo -u crm /opt/crm-impera/app/iniciar.sh. Se o aviso voltar, mande os detalhes para correção.',
  },
  {
    codigo: 'CRM_LIGOU', nome: 'CRM ligou', grupo: 'quedas', nivel: 'info',
    significa: 'O CRM iniciou. O detalhe diz quanto tempo ficou fora do ar antes disso.',
    fazer: 'Nada. Serve para ver a linha do tempo de quedas e reinícios.',
  },
  {
    codigo: 'CRM_DESLIGADO', nome: 'CRM desligado normalmente', grupo: 'quedas', nivel: 'info',
    significa: 'O CRM recebeu o pedido de desligar (atualização, reinício do serviço, ./parar.sh) e fechou tudo direito.',
    fazer: 'Nada.',
  },
  {
    codigo: 'CRM_ATUALIZADO', nome: 'CRM atualizado', grupo: 'quedas', nivel: 'info',
    significa: 'O CRM ligou numa versão diferente da anterior.',
    fazer: 'Nada. Se algo começou a falhar logo depois, avise junto com o número da versão.',
  },
  {
    codigo: 'AMBIENTES_SEPARADOS', nome: 'Ambientes separados por pessoa', grupo: 'quedas', nivel: 'info',
    significa: 'O CRM passou a ter um ambiente para cada pessoa (WhatsApp, kanban, Alice SDR, follow-up e configurações separados). O detalhe mostra o relatório: qual ambiente ficou com cada número, em quais números a Alice continua ligada, o que foi pausado e os leads que só tinham conversa num número de outro ambiente.',
    fazer: 'Confira em Equipe e integrações → Administração → Ambientes. Se algum número ficou no ambiente errado, troque o dono por lá.',
  },
  {
    codigo: 'IA_ENVIO_BLOQUEADO', nome: 'Envio automático bloqueado (número de outro ambiente)', grupo: 'ia', nivel: 'aviso',
    significa: 'A Alice (SDR, follow-up ou lembrete) ia mandar mensagem por um número que não é do ambiente dela, ou por um número em que "Alice atende neste número" está desligado. A trava do CRM barrou o envio: nada saiu.',
    fazer: 'Se o envio deveria ter saído, ligue "Alice atende neste número" no número certo (Equipe e integrações → WhatsApp) do ambiente dono do lead.',
  },
  {
    codigo: 'LOGS_APAGADOS', nome: 'Logs apagados', grupo: 'quedas', nivel: 'info',
    significa: 'Um administrador apagou os logs anteriores pela tela de logs.',
    fazer: 'Nada.',
  },
  {
    codigo: 'MEMORIA_ALTA', nome: 'Memória alta', grupo: 'quedas', nivel: 'aviso',
    significa: 'O CRM está usando muita memória. Se continuar subindo, o sistema pode derrubá-lo ("CRM desligou sem avisar").',
    fazer: 'Se repetir, reinicie o CRM fora do horário de pico e mande este log para análise. Na VPS, confira se há memória livre suficiente.',
  },
  {
    codigo: 'MODULO_NAO_INICIOU', nome: 'Parte do CRM não ligou', grupo: 'quedas', nivel: 'erro',
    padroes: [/\[módulo\].*não iniciou/i],
    significa: 'Uma das partes do CRM (WhatsApp, IA, Calendly...) falhou ao ligar. O resto funciona, mas essa parte fica parada até reiniciar.',
    fazer: 'Reinicie o CRM. Se continuar, copie o detalhe e mande para correção.',
  },

  // ------------------------------------------------------------------ erros da própria tela (navegador)
  {
    codigo: 'TELA_DESATUALIZADA', nome: 'Tela desatualizada depois de atualizar', grupo: 'conexao', nivel: 'info', tecnico: true,
    padroes: [/dynamically imported module/i, /importing a module script failed/i, /ChunkLoadError/i, /Loading chunk/i],
    significa: 'O CRM foi atualizado e esta aba ainda estava com a versão antiga da tela.',
    fazer: 'Recarregue a página (F5).',
  },
  {
    codigo: 'TELA_ERRO', nome: 'Erro na tela do CRM', grupo: 'conexao', nivel: 'erro', tecnico: true,
    padroes: [/^\[tela\]/i],
    origens: ['navegador'],
    significa: 'Uma parte da tela travou no navegador (bug de interface).',
    fazer: 'Recarregue a página (F5). Se repetir, use "Copiar detalhes" e mande para correção.',
  },

  // ------------------------------------------------------------------ servidor, disco e banco
  {
    codigo: 'DISCO_CHEIO', nome: 'Disco cheio', grupo: 'servidor', nivel: 'erro', tecnico: true,
    padroes: [/ENOSPC/, /no space left/i, /SQLITE_FULL/i, /database or disk is full/i],
    significa: 'O disco da VPS (ou o SSD) encheu. O CRM não consegue salvar mensagens, mídias nem o banco de dados.',
    fazer: 'Libere espaço: apague backups antigos (pasta dados/backups), mídias antigas, ou aumente o disco na Contabo.',
  },
  {
    codigo: 'MEMORIA_ESGOTADA', nome: 'Memória esgotada', grupo: 'servidor', nivel: 'erro', tecnico: true,
    padroes: [/ENOMEM/, /heap out of memory/i, /cannot allocate memory/i, /allocation failed/i],
    significa: 'A VPS ficou sem memória para o CRM terminar a tarefa.',
    fazer: 'Reinicie o CRM. Se repetir, a VPS precisa de mais memória ou há algo consumindo demais.',
  },
  {
    codigo: 'BANCO_CORROMPIDO', nome: 'Banco de dados danificado', grupo: 'servidor', nivel: 'erro', tecnico: true,
    padroes: [/SQLITE_CORRUPT/i, /database disk image is malformed/i, /file is not a database/i],
    significa: 'O arquivo do banco (crm.db) foi danificado — geralmente por desligamento brusco ou disco com defeito.',
    fazer: 'Pare o CRM e restaure o backup mais recente (scripts/restaurar.sh). Peça ajuda antes se não tiver certeza.',
  },
  {
    codigo: 'BANCO_OCUPADO', nome: 'Banco de dados ocupado', grupo: 'servidor', nivel: 'aviso', tecnico: true,
    padroes: [/SQLITE_BUSY/i, /database is locked/i],
    significa: 'O banco estava ocupado com outra gravação longa e este pedido desistiu de esperar.',
    fazer: 'Normalmente se resolve sozinho. Se repetir muito, confira se não há duas cópias do CRM abertas no mesmo banco.',
  },
  {
    codigo: 'SEM_PERMISSAO_ARQUIVO', nome: 'Sem permissão no arquivo', grupo: 'servidor', nivel: 'erro', tecnico: true,
    padroes: [/EACCES/, /EPERM/, /permission denied/i, /operation not permitted/i],
    significa: 'O CRM não tem permissão para ler ou gravar um arquivo ou pasta. Comum depois de mexer na VPS como root.',
    fazer: 'Na VPS: sudo chown -R crm:crm /opt/crm-impera e reinicie o CRM.',
  },
  {
    codigo: 'ARQUIVO_NAO_EXISTE', nome: 'Arquivo não encontrado', grupo: 'servidor', nivel: 'aviso', tecnico: true,
    padroes: [/ENOENT/, /no such file or directory/i],
    significa: 'Um arquivo que o CRM esperava não existe (mídia apagada, pasta movida ou caminho errado no .env).',
    fazer: 'Se for uma mídia antiga, ignore. Se repetir em tudo, confira as pastas do .env.',
  },
  {
    codigo: 'ERRO_INTERNO', nome: 'Erro interno do CRM', grupo: 'conexao', nivel: 'erro', tecnico: true, status: [500],
    padroes: [/^erro interno( no servidor)?\.?$/i, /^internal server error$/i],
    tela: 'Erro interno do CRM: algo falhou no servidor. O detalhe ficou registrado em Equipe e integrações → Logs.',
    significa: 'Algo deu errado dentro do CRM (falha de programação ou dado inesperado). Quem usa não fez nada de errado.',
    fazer: 'Tente de novo. Se repetir, abra o log com o mesmo horário (ele tem o detalhe técnico) e mande para correção.',
  },
  {
    codigo: 'ERRO_DE_PROGRAMACAO', nome: 'Falha de programação (bug)', grupo: 'servidor', nivel: 'erro', tecnico: true,
    padroes: [/cannot read propert(y|ies) of (undefined|null)/i, /cannot set propert(y|ies) of/i, /cannot destructure/i, /is not a function/i, /is not defined/i, /is not iterable/i, /\bReferenceError\b/, /\bRangeError\b/, /\bSyntaxError\b(?!.*JSON)/],
    significa: 'Um pedaço do código do CRM encontrou uma situação que não previa. É um bug, não culpa de quem usa.',
    fazer: 'Use "Copiar detalhes" e mande para correção. Normalmente o resto do CRM continua funcionando.',
  },
  {
    codigo: 'JSON_INVALIDO', nome: 'Dado em formato inválido', grupo: 'servidor', nivel: 'aviso', tecnico: true,
    padroes: [/unexpected token/i, /is not valid JSON/i, /unexpected end of JSON/i, /entity\.parse\.failed/i, /JSON at position/i],
    significa: 'Chegou uma resposta ou um dado que não estava no formato esperado (geralmente um serviço externo que devolveu uma página de erro).',
    fazer: 'Tente de novo. Se for sempre com o mesmo serviço, ele pode estar fora do ar.',
  },
  {
    codigo: 'CERTIFICADO_INVALIDO', nome: 'Certificado de segurança inválido', grupo: 'servidor', nivel: 'erro', tecnico: true,
    padroes: [/certificate/i, /CERT_/, /self[- ]signed/i, /SSL/],
    significa: 'O CRM não confiou no certificado (cadeado https) do serviço chamado — ou o relógio da VPS está errado.',
    fazer: 'Confira a data e hora da VPS. Se estiver certa, o serviço externo está com problema no certificado.',
  },

  // ------------------------------------------------------------------ WhatsApp (mensagens da biblioteca Baileys, em inglês)
  {
    codigo: 'WA_IMPORTACAO_PAUSADA', nome: 'Importação do histórico pausada', grupo: 'whatsapp', nivel: 'aviso',
    padroes: [/importação pausada/i],
    significa: 'O número caiu (ou a importação automática foi desligada) enquanto o CRM buscava mensagens antigas no celular. Nenhuma mensagem se perdeu.',
    fazer: 'Nada: continua sozinha, da conversa em que parou, quando o número reconecta.',
  },
  {
    codigo: 'WA_CHAVES_RENOVADAS', nome: 'WhatsApp renovou as chaves de um contato', grupo: 'whatsapp', nivel: 'aviso', tecnico: true,
    padroes: [/closing (stale )?(open )?session/i, /incoming prekey bundle/i],
    significa: 'Um contato trocou de aparelho ou reinstalou o WhatsApp, e o CRM trocou as chaves de segurança da conversa com ele. É o funcionamento normal.',
    fazer: 'Nada.',
  },
  {
    codigo: 'WA_ENCERROU_CONEXAO', nome: 'WhatsApp encerrou a conexão', grupo: 'whatsapp', nivel: 'aviso', tecnico: true,
    padroes: [/stream errored \((?!conflict)[^)]*\)(?!.*código (401|440|515))/i],
    origens: ['whatsapp'],
    tela: 'O WhatsApp encerrou a conexão e o número está voltando sozinho. Espere ele aparecer como "Conectado" e tente de novo.',
    significa: 'O WhatsApp fechou a conexão deste número e o CRM reconectou sozinho, em geral em segundos. O login continua valendo.',
    fazer: 'Nada: não precisa ler o QR code de novo. Se repetir várias vezes por dia, veja no detalhe "motivo_do_whatsapp" e "minutos_conectado" e mande para quem cuida do CRM.',
  },
  {
    codigo: 'WA_DESCONECTADO_CELULAR', nome: 'WhatsApp desconectado pelo celular', grupo: 'whatsapp', nivel: 'erro', tecnico: true,
    padroes: [/intentional logout/i, /logged ?out/i, /desconectado pelo celular/i, /sessão encerrada pelo celular/i],
    significa: 'O número saiu do CRM: alguém removeu o CRM em "Aparelhos conectados" no celular, ou o próprio WhatsApp encerrou a sessão.',
    fazer: 'Conecte de novo pelo QR code em Equipe e integrações → WhatsApp.',
  },
  {
    codigo: 'WA_ABERTO_EM_OUTRO_LUGAR', nome: 'WhatsApp aberto em outro lugar', grupo: 'whatsapp', nivel: 'erro', tecnico: true,
    padroes: [/connection ?replaced/i, /stream errored \(conflict\)/i, /aberto em outro lugar/i],
    significa: 'Outra cópia do CRM (por exemplo, no Mac e na VPS ao mesmo tempo) conectou o mesmo número e derrubou esta.',
    fazer: 'Deixe o número ligado em um lugar só e clique em Conectar no CRM que vai ficar com ele.',
  },
  {
    codigo: 'WA_RECUSOU_NUMERO', nome: 'WhatsApp recusou o número', grupo: 'whatsapp', nivel: 'erro',
    padroes: [/recusou a conexão deste número/i],
    significa: 'O WhatsApp bloqueou a conexão deste número (possível restrição ou banimento).',
    fazer: 'Abra o WhatsApp no celular e veja se há aviso de conta restrita. Pare disparos e IA nesse número até resolver.',
  },
  {
    codigo: 'WA_LIMITE_ENVIO', nome: 'WhatsApp limitou os envios', grupo: 'whatsapp', nivel: 'erro', tecnico: true,
    padroes: [/rate[- ]?overlimit/i, /too many requests/i],
    origens: ['whatsapp', 'disparos'],
    significa: 'Muitas mensagens em pouco tempo: o WhatsApp segurou os envios para evitar spam. Se continuar, o número corre risco de bloqueio.',
    fazer: 'Pause disparos e IA nesse número por algumas horas e aumente os intervalos entre envios.',
  },
  {
    codigo: 'WA_CRIPTOGRAFIA', nome: 'Falha de criptografia do WhatsApp', grupo: 'whatsapp', nivel: 'aviso', tecnico: true,
    padroes: [/bad mac/i, /no session record/i, /no matching sessions?/i, /SessionError/, /no sessions/i, /invalid prekey/i, /failed to decrypt/i, /decrypt/i, /MessageCounterError/i, /key used already/i],
    significa: 'Uma mensagem não pôde ser aberta ou enviada porque as chaves de segurança com aquele contato ficaram desencontradas. Comum logo depois de conectar o número.',
    fazer: 'Costuma se resolver sozinho na próxima mensagem. Se for sempre o mesmo contato, peça para ele mandar um "oi".',
  },
  {
    codigo: 'WA_MIDIA_FALHOU', nome: 'Falha na mídia do WhatsApp', grupo: 'whatsapp', nivel: 'aviso', tecnico: true,
    padroes: [/media upload failed/i, /failed to fetch stream/i, /media (key|conn)/i, /\bmms\b/i, /media.*(expired|not found|410|404)/i],
    significa: 'Uma foto, áudio, vídeo ou documento não subiu para os servidores do WhatsApp, ou a mídia recebida expirou (mídias muito antigas somem do WhatsApp).',
    fazer: 'Tente enviar de novo. Para mídias antigas, peça para o contato reenviar.',
  },
  {
    codigo: 'WA_SESSAO_CORROMPIDA', nome: 'Sessão do WhatsApp corrompida', grupo: 'whatsapp', nivel: 'erro', tecnico: true,
    padroes: [/bad ?session/i],
    significa: 'Os arquivos de login deste número ficaram inválidos.',
    fazer: 'Desconecte o número e conecte de novo pelo QR code.',
  },
  {
    codigo: 'WA_VERSAO_INCOMPATIVEL', nome: 'Versão do WhatsApp incompatível', grupo: 'whatsapp', nivel: 'erro', tecnico: true,
    padroes: [/multidevice ?mismatch/i],
    significa: 'O WhatsApp do celular ou a versão do WhatsApp Web usada pelo CRM ficou incompatível.',
    fazer: 'Atualize o WhatsApp no celular e conecte de novo. Se continuar, o CRM precisa de atualização.',
  },
  {
    codigo: 'WA_REINICIO_PEDIDO', nome: 'WhatsApp pediu para reconectar', grupo: 'whatsapp', nivel: 'info', tecnico: true,
    padroes: [/restart ?required/i],
    significa: 'Normal logo depois de ler o QR code: o WhatsApp pede para reconectar e o CRM faz isso sozinho.',
    fazer: 'Nada.',
  },
  {
    codigo: 'WA_FORA_DO_AR', nome: 'WhatsApp fora do ar', grupo: 'whatsapp', nivel: 'erro', tecnico: true,
    padroes: [/unavailable ?service/i, /service unavailable/i],
    origens: ['whatsapp'],
    significa: 'Os servidores do WhatsApp estão instáveis neste momento.',
    fazer: 'Espere: o CRM reconecta sozinho quando o WhatsApp voltar.',
  },
  {
    codigo: 'WA_CONEXAO_CAIU', nome: 'Conexão do WhatsApp caiu', grupo: 'whatsapp', nivel: 'aviso', tecnico: true,
    padroes: [/connection ?lost/i, /conexão caiu/i],
    significa: 'A internet entre o servidor do CRM e o WhatsApp oscilou. O CRM reconecta sozinho.',
    fazer: 'Nada, se voltar em alguns minutos. Se ficar caindo o dia todo, confira a internet da VPS.',
  },
  {
    codigo: 'WA_NAO_RESPONDEU', nome: 'WhatsApp não respondeu a tempo', grupo: 'whatsapp', nivel: 'erro', tecnico: true,
    padroes: [/timed ?out/i, /request time-?out/i, /\btimeout\b/i],
    origens: ['whatsapp', 'disparos'],
    tela: 'WhatsApp não respondeu a tempo: tente reenviar em instantes. Se repetir, abra o WhatsApp no celular deste número (ele pode ter ficado muito tempo sem internet).',
    significa: 'O WhatsApp demorou para confirmar a ação (servidores lentos, número com o celular muito tempo sem internet ou conexão da VPS instável).',
    fazer: 'Tente reenviar. Se repetir, abra o WhatsApp no celular do número e confira a internet dele.',
  },
  {
    codigo: 'WA_CONEXAO_FECHADA', nome: 'Conexão do WhatsApp fechada', grupo: 'whatsapp', nivel: 'erro', tecnico: true,
    padroes: [/connection ?closed/i, /connection ?terminated/i, /connection failure/i, /stream errored/i, /precondition required/i, /fechou a conexão/i, /websocket.*(closed|not open)/i],
    tela: 'Conexão do WhatsApp fechada: o número está reconectando. Espere ele voltar para "Conectado" e tente de novo.',
    significa: 'O WhatsApp fechou a conexão deste número (instabilidade ou versão do WhatsApp Web desatualizada). O CRM tenta reconectar sozinho.',
    fazer: 'Espere o número voltar para "Conectado" e reenvie o que não saiu ("tentar de novo"). Se não voltar em alguns minutos, clique em Conectar.',
  },
  {
    codigo: 'WA_PEDIDO_RECUSADO', nome: 'WhatsApp recusou o pedido', grupo: 'whatsapp', nivel: 'aviso', tecnico: true,
    padroes: [/not-acceptable/i, /bad-request/i, /not-authorized/i, /item-not-found/i, /\bforbidden\b/i, /internal-server-error/i, /\bgone\b/i],
    origens: ['whatsapp', 'disparos', 'ia'],
    significa: 'O WhatsApp não aceitou a ação: contato que bloqueou o número, grupo em que o número não é admin, mensagem antiga demais para editar/apagar, ou conteúdo recusado.',
    fazer: 'Confira se o contato não bloqueou o número e se a ação é permitida pelo WhatsApp (ex.: editar só até 15 min).',
  },
  {
    codigo: 'WA_SEM_WHATSAPP', nome: 'Telefone do contato sem WhatsApp', grupo: 'whatsapp', nivel: 'aviso', registrar: false,
    padroes: [/telefone não tem whatsapp/i],
    significa: 'O telefone que está no lead não tem conta no WhatsApp (número errado, incompleto ou de teste). A mensagem não saiu, e a IA continua atendendo os outros leads.',
    fazer: 'Abra o lead e corrija o telefone. Se for um lead de teste, pode apagar.',
  },
  {
    codigo: 'WA_NUMERO_NAO_CONECTADO', nome: 'Número do WhatsApp não conectado', grupo: 'whatsapp', nivel: 'aviso',
    padroes: [/não está conectado/i, /nenhum número conectado/i],
    origens: ['whatsapp', 'disparos'],
    significa: 'Pediu-se uma ação (enviar, apagar, votar) num número que está desconectado ou reconectando.',
    fazer: 'Veja o status em Equipe e integrações → WhatsApp e conecte o número.',
  },
  {
    codigo: 'WA_QR_EXPIROU', nome: 'QR code do WhatsApp expirou', grupo: 'whatsapp', nivel: 'info',
    padroes: [/QR code expirou/i],
    significa: 'O QR code ficou na tela sem ser lido e venceu.',
    fazer: 'Clique em Conectar para gerar outro.',
  },
  {
    codigo: 'WA_SEM_RESPOSTA', nome: 'CRM não conseguiu falar com o WhatsApp', grupo: 'whatsapp', nivel: 'erro',
    padroes: [/não foi possível falar com o whatsapp/i, /não conectou/i],
    origens: ['whatsapp'],
    significa: 'Várias tentativas de conectar o número falharam (internet da VPS, WhatsApp fora do ar ou número bloqueado).',
    fazer: 'Confira a internet da VPS e clique em Conectar. Se não for, desconecte e leia o QR code de novo.',
  },
  {
    codigo: 'WA_CONECTADO', nome: 'WhatsApp conectado', grupo: 'whatsapp', nivel: 'info',
    significa: 'O número conectou (ou reconectou) e voltou a funcionar.',
    fazer: 'Nada. Serve para ver quanto tempo o número ficou fora.',
  },

  // ------------------------------------------------------------------ IA (as mensagens já vêm em português do ia/cliente.js)
  {
    codigo: 'IA_SEM_CREDITOS', nome: 'IA sem créditos', grupo: 'ia', nivel: 'erro',
    padroes: [/sem créditos/i, /credit balance/i],
    significa: 'A conta da Anthropic (Claude) ficou sem saldo. A Alice, o follow-up, o organizador e a assistente param de responder.',
    fazer: 'Adicione créditos em console.anthropic.com → Billing.',
  },
  {
    codigo: 'IA_CHAVE_INVALIDA', nome: 'Chave da IA inválida', grupo: 'ia', nivel: 'erro',
    padroes: [/recusou a chave/i, /invalid x-api-key/i, /authentication_error/i, /chave da API da Anthropic não está configurada/i, /não tem permissão para usar a API/i, /não pertence a um workspace/i],
    significa: 'A chave da API da Anthropic está errada, foi apagada no Console ou não foi colada.',
    fazer: 'Gere uma chave nova no console.anthropic.com e cole em IA → Ajustes.',
  },
  {
    codigo: 'IA_MODELO_INDISPONIVEL', nome: 'Modelo de IA indisponível', grupo: 'ia', nivel: 'erro',
    padroes: [/não está disponível para esta chave/i, /not_found_error/i],
    significa: 'O modelo Claude escolhido não existe mais ou não está liberado para esta chave.',
    fazer: 'Escolha outro modelo na aba IA.',
  },
  {
    codigo: 'IA_LIMITE', nome: 'Limite de uso da IA', grupo: 'ia', nivel: 'aviso',
    padroes: [/limite de uso da API/i, /rate_limit_error/i],
    significa: 'Muitas chamadas à IA em pouco tempo: a Anthropic segurou por alguns instantes.',
    fazer: 'Nada, se for raro (o CRM tenta de novo). Se repetir sempre, aumente o limite da conta na Anthropic.',
  },
  {
    codigo: 'IA_INSTAVEL', nome: 'IA sobrecarregada ou instável', grupo: 'ia', nivel: 'aviso',
    padroes: [/anthropic está instável/i, /overloaded/i, /\b529\b/, /api_error/i],
    significa: 'Os servidores da Anthropic estão ocupados ou com problema neste momento.',
    fazer: 'Espere alguns minutos; o CRM tenta de novo. Status da Anthropic: status.anthropic.com.',
  },
  {
    codigo: 'IA_SEM_CONEXAO', nome: 'CRM sem acesso à IA', grupo: 'ia', nivel: 'erro',
    padroes: [/não conseguiu falar com a API da Anthropic/i, /demorou demais para responder/i],
    origens: ['ia', 'servidor', 'instagram'],
    significa: 'O servidor do CRM não conseguiu chegar à API da Anthropic (internet da VPS, DNS ou Anthropic demorou demais).',
    fazer: 'Confira a internet da VPS. Se for só demora, tente de novo.',
  },
  {
    codigo: 'IA_PAUSADA', nome: 'IA pausada por proteção', grupo: 'ia', nivel: 'aviso',
    padroes: [/IA pausada por/i],
    significa: 'A IA teve vários erros de envio seguidos e pausou sozinha para não arriscar o número do WhatsApp.',
    fazer: 'Veja os erros de WhatsApp logo antes deste aviso. A IA volta sozinha depois da pausa.',
  },
  {
    codigo: 'IA_RESPOSTA_CORTADA', nome: 'Resposta da IA veio cortada', grupo: 'ia', nivel: 'aviso',
    padroes: [/veio cortada/i, /raciocinou demais/i, /max_tokens/i],
    significa: 'A IA gastou o limite da resposta antes de terminar, e a conversa foi passada para a equipe.',
    fazer: 'Se repetir, escolha um modelo mais rápido (Haiku) para responder os leads.',
  },

  // ------------------------------------------------------------------ Instagram
  {
    codigo: 'IG_ACESSO_EXPIROU', nome: 'Token das estatísticas do Instagram expirou', grupo: 'instagram', nivel: 'erro', tecnico: true,
    padroes: [/error validating access token/i, /OAuthException/i, /\bcode"?:?\s*190\b/i, /session has expired/i, /access token/i],
    origens: ['instagram'],
    significa: 'O token da Meta usado nas estatísticas venceu ou foi revogado (permissão retirada). O Direct não depende dele.',
    fazer: 'Cole um token novo em Instagram → Conectar → Estatísticas.',
  },
  {
    codigo: 'IG_VERIFICACAO', nome: 'Instagram pediu verificação', grupo: 'instagram', nivel: 'erro', tecnico: true,
    padroes: [/challenge_?required/i, /checkpoint/i, /login_?required/i, /pediu verificação/i],
    origens: ['instagram'],
    significa: 'O Instagram encerrou a sessão do Direct ou pediu confirmação ("Fui eu").',
    fazer: 'Abra o Instagram no celular, confirme o acesso e entre de novo em Instagram → Conectar.',
  },
  {
    codigo: 'IG_BLOQUEIO_TEMPORARIO', nome: 'Instagram bloqueou por excesso', grupo: 'instagram', nivel: 'erro', tecnico: true,
    padroes: [/please ?wait ?(a )?few minutes/i, /feedback_?required/i, /action blocked/i, /spam/i],
    origens: ['instagram'],
    significa: 'O Instagram achou que o perfil fez coisas demais em pouco tempo e bloqueou por um tempo.',
    fazer: 'Pause as respostas automáticas do Direct por algumas horas.',
  },
  {
    codigo: 'IG_LIMITE_API', nome: 'Limite da API do Instagram', grupo: 'instagram', nivel: 'aviso', tecnico: true,
    padroes: [/request limit reached/i, /\(#(4|17|32|613)\)/, /too many calls/i],
    significa: 'O CRM fez consultas demais à Meta e precisa esperar.',
    fazer: 'Nada: o CRM tenta de novo mais tarde.',
  },

  // ------------------------------------------------------------------ Calendly e Yay! Forms
  {
    codigo: 'CALENDLY_TOKEN', nome: 'Token do Calendly inválido', grupo: 'calendly', nivel: 'erro',
    padroes: [/calendly.*(401|token|unauthorized|não autorizado)/i],
    origens: ['calendly'],
    significa: 'O token do Calendly venceu ou foi apagado: as reuniões novas deixam de entrar no CRM.',
    fazer: 'Gere um token novo no Calendly (Integrações → API e webhooks) e configure de novo (scripts/configurar-calendly.sh).',
  },
  {
    codigo: 'YAY_AGENDAMENTOS', nome: 'Horário das reuniões do Yay! Forms', grupo: 'yayforms', nivel: 'aviso',
    padroes: [/ler os agendamentos/i],
    origens: ['yayforms'],
    significa: 'O CRM não conseguiu perguntar ao Yay! Forms o dia e a hora das reuniões marcadas pelo formulário. Elas aparecem como "Agendou", sem horário.',
    fazer: 'Nada, se for raro (tenta de novo em 5 min). Se repetir, veja a mensagem em Configurações → Administração → Yay! Forms.',
  },
  {
    codigo: 'YAY_ASSINATURA', nome: 'Webhook do Yay! Forms recusado', grupo: 'yayforms', nivel: 'aviso',
    padroes: [/assinatura inválida/i],
    origens: ['yayforms'],
    significa: 'Chegou uma resposta do Yay! Forms com o segredo errado ou não cadastrado no CRM: esse lead não entrou.',
    fazer: 'Confira o segredo do webhook em Equipe e integrações → Yay! Forms.',
  },

  // ------------------------------------------------------------------ e-mail do CRM (códigos de senha e avisos da conta)
  {
    codigo: 'EMAIL_LOGIN_RECUSADO', nome: 'E-mail do CRM: usuário ou senha recusados', grupo: 'email', nivel: 'erro',
    padroes: [/recusou o usuário ou a senha/i],
    origens: ['email'],
    significa: 'O servidor de e-mail não aceitou o login do CRM, então os códigos de "esqueci minha senha" não estão saindo. Acontece quando a senha do e-mail foi trocada ou a senha de app foi apagada.',
    fazer: 'Em Configurações → Administração → E-mail do CRM, digite a senha de novo e clique em Salvar (no Gmail, gere uma senha de app nova).',
  },
  {
    codigo: 'EMAIL_NAO_SAIU', nome: 'E-mail do CRM não saiu', grupo: 'email', nivel: 'erro',
    padroes: [/não saiu/i, /e-mail/i],
    origens: ['email'],
    significa: 'O CRM tentou mandar um código de senha ou um aviso de segurança e o servidor de e-mail não aceitou ou não respondeu.',
    fazer: 'Em Configurações → Administração → E-mail do CRM, clique em Enviar teste: a tela mostra o motivo.',
  },

  // ------------------------------------------------------------------ notificações, disparos e mídia
  {
    codigo: 'PUSH_APARELHO_SAIU', nome: 'Aparelho saiu das notificações', grupo: 'notificacoes', nivel: 'info', tecnico: true,
    padroes: [/\b410\b/, /\bexpired\b/i, /unsubscribed/i, /no longer valid/i],
    origens: ['notificacoes'],
    significa: 'Um celular ou computador desinstalou o app ou bloqueou as notificações. O CRM para de mandar para ele.',
    fazer: 'Se foi sem querer, ligue de novo em Equipe e integrações → Notificações do app nesse aparelho.',
  },
  {
    codigo: 'DISPARO_PAROU', nome: 'Campanha de disparo parou', grupo: 'disparos', nivel: 'erro',
    padroes: [/campanha .* parou com erro/i],
    significa: 'Uma campanha de disparos foi interrompida no meio por um erro.',
    fazer: 'Abra a campanha em Disparos, veja quantos saíram e retome. O detalhe diz o motivo.',
  },
  {
    codigo: 'MIDIA_CONVERSAO', nome: 'Falha ao converter áudio ou vídeo', grupo: 'midia', nivel: 'aviso',
    padroes: [/ffmpeg/i, /converter o (áudio|vídeo)/i],
    significa: 'O FFmpeg (programa que converte áudio e vídeo) falhou ou não está instalado.',
    fazer: 'Tente enviar em outro formato. Se nada converter, rode ./atualizar.sh para reinstalar o FFmpeg.',
  },
  {
    codigo: 'TRANSCRICAO_FALHA', nome: 'Falha na transcrição de áudio', grupo: 'midia', nivel: 'aviso',
    padroes: [/transcri/i, /whisper/i],
    significa: 'O Whisper não conseguiu transcrever um áudio: a IA passa esse lead para a equipe.',
    fazer: 'Confira em IA → Agente → Ajustes → Transcrição se ela está instalada e ligada.',
  },

  // ------------------------------------------------------------------ internet do servidor (genéricos: ficam por último)
  {
    codigo: 'SEM_INTERNET_SERVIDOR', nome: 'Servidor sem acesso à internet', grupo: 'servidor', nivel: 'erro', tecnico: true,
    padroes: [/ENOTFOUND/, /EAI_AGAIN/, /getaddrinfo/i, /fetch failed/i, /ENETUNREACH/, /EHOSTUNREACH/],
    significa: 'O servidor do CRM não conseguiu chegar a um serviço da internet (DNS ou internet da VPS fora, ou o serviço está fora do ar).',
    fazer: 'Se acontecer com tudo ao mesmo tempo, a internet da VPS caiu (veja o painel da Contabo). Se for um serviço só, ele está fora.',
  },
  {
    codigo: 'CONEXAO_RECUSADA', nome: 'Conexão recusada', grupo: 'servidor', nivel: 'erro', tecnico: true,
    padroes: [/ECONNREFUSED/],
    significa: 'O serviço chamado recusou a conexão (desligado ou endereço/porta errados).',
    fazer: 'Confira se o serviço está ligado. Se for um programa da VPS (ex.: transcrição), reinicie-o.',
  },
  {
    codigo: 'CONEXAO_INTERROMPIDA', nome: 'Conexão interrompida no meio', grupo: 'servidor', nivel: 'aviso', tecnico: true,
    padroes: [/ECONNRESET/, /socket hang up/i, /EPIPE/, /other side closed/i, /\bterminated\b/i, /aborted/i],
    significa: 'A conexão com outro serviço caiu no meio da conversa.',
    fazer: 'Normalmente o CRM tenta de novo. Se for constante, a internet da VPS está instável.',
  },
  {
    codigo: 'TEMPO_ESGOTADO', nome: 'Tempo esgotado', grupo: 'servidor', nivel: 'aviso', tecnico: true,
    padroes: [/ETIMEDOUT/, /TimeoutError/, /timed ?out/i, /\btimeout\b/i, /demorou demais/i],
    significa: 'Um serviço externo demorou demais para responder e o CRM desistiu.',
    fazer: 'Tente de novo. Se repetir sempre com o mesmo serviço, ele está lento ou fora do ar.',
  },

  {
    codigo: 'ERRO_NAO_TRATADO', nome: 'Erro sem tratamento (o CRM continuou no ar)', grupo: 'quedas', nivel: 'erro',
    padroes: [/erro não tratado/i, /unhandled ?rejection/i],
    significa: 'Uma tarefa em segundo plano falhou de um jeito que o código não esperava. O CRM continuou funcionando, mas aquela tarefa não terminou.',
    fazer: 'Se repetir muito, copie o detalhe e mande para correção.',
  },

  // ------------------------------------------------------------------ falha genérica de cada serviço (sem causa conhecida)
  {
    codigo: 'CALENDLY_FALHA', nome: 'Falha ao sincronizar o Calendly', grupo: 'calendly', nivel: 'aviso',
    padroes: [/erro na sincronização/i, /calendly/i],
    origens: ['calendly'],
    significa: 'O CRM não conseguiu buscar as reuniões no Calendly desta vez.',
    fazer: 'Nada, se for raro (tenta de novo em 5 min). Se repetir, veja o status em Equipe e integrações → Calendly.',
  },
  {
    codigo: 'YAY_FALHA', nome: 'Falha ao receber resposta do Yay! Forms', grupo: 'yayforms', nivel: 'erro',
    padroes: [/yay|formulário/i],
    origens: ['yayforms'],
    significa: 'Uma resposta do formulário chegou, mas o CRM não conseguiu processar tudo.',
    fazer: 'Veja em Equipe e integrações → Yay! Forms → últimos eventos se o lead entrou. Se não, mande o detalhe para correção.',
  },
  {
    codigo: 'PUSH_FALHA', nome: 'Notificação não saiu', grupo: 'notificacoes', nivel: 'aviso',
    padroes: [/./],
    origens: ['notificacoes'],
    significa: 'O serviço de notificações (Apple/Google) não aceitou o envio para um aparelho.',
    fazer: 'Teste em Equipe e integrações → Notificações do app. Se falhar sempre no mesmo aparelho, remova e ligue de novo.',
  },
  {
    codigo: 'DISPARO_FALHOU', nome: 'Mensagem de disparo não saiu', grupo: 'disparos', nivel: 'aviso',
    padroes: [/falha para/i],
    origens: ['disparos'],
    significa: 'Um contato da campanha não recebeu a mensagem (número sem WhatsApp, bloqueio ou WhatsApp instável).',
    fazer: 'Se forem muitos seguidos, pause a campanha e veja os erros de WhatsApp.',
  },

  // ------------------------------------------------------------------ o que aparece na tela (HTTP) — só pelo status
  {
    codigo: 'CRM_FORA_DO_AR', nome: 'CRM fora do ar (502)', grupo: 'conexao', nivel: 'erro', status: [502], tecnico: true,
    padroes: [/bad gateway/i],
    significa: 'O proxy que fica na frente do CRM (na VPS) não conseguiu falar com ele: o CRM caiu, está reiniciando ou atualizando.',
    fazer: 'Espere uns 30 segundos e tente de novo. Se repetir, veja aqui nos logs se houve "CRM caiu" ou "CRM desligou sem avisar" no mesmo horário.',
  },
  {
    codigo: 'VPS_NAO_RESPONDEU', nome: 'A VPS não respondeu à Cloudflare (52x)', grupo: 'conexao', nivel: 'erro', status: [520, 521, 522, 523, 524, 525, 526, 530], tecnico: true,
    significa: 'A Cloudflare, que fica entre a internet e a VPS, não conseguiu falar com a máquina: rede da VPS instável, máquina desligada ou proxy (Traefik) parado. É antes do CRM.',
    fazer: 'Se passou sozinho, foi oscilação de rede. Se repetir, veja no painel da Contabo se a VPS está ligada e se há aviso de manutenção.',
  },
  {
    codigo: 'CRM_INDISPONIVEL', nome: 'CRM indisponível (503)', grupo: 'conexao', nivel: 'erro', status: [503], tecnico: true,
    significa: 'O CRM ou o proxy da VPS está sobrecarregado ou em manutenção.',
    fazer: 'Tente de novo em instantes.',
  },
  {
    codigo: 'CRM_DEMOROU', nome: 'CRM demorou demais (504)', grupo: 'conexao', nivel: 'erro', status: [504], tecnico: true,
    padroes: [/gateway time-?out/i],
    significa: 'O pedido levou tempo demais e o proxy desistiu (arquivo grande, servidor muito ocupado ou travado).',
    fazer: 'Tente de novo. Se for envio de arquivo, tente um menor. Se tudo estiver lento, reinicie o CRM.',
  },
  {
    codigo: 'SEM_CONEXAO', nome: 'Sem conexão com o CRM', grupo: 'conexao', nivel: 'aviso', tecnico: true,
    padroes: [/failed to fetch/i, /networkerror/i, /load failed/i, /network request failed/i, /falha de conexão com o CRM/i],
    origens: ['navegador'],
    significa: 'O navegador não conseguiu nem chegar ao servidor: a internet do computador/celular caiu, ou a VPS está desligada.',
    fazer: 'Confira a sua internet. Se outros sites abrem e o CRM não, veja se a VPS está ligada no painel da Contabo.',
  },
  {
    codigo: 'ARQUIVO_GRANDE', nome: 'Arquivo grande demais (413)', grupo: 'conexao', nivel: 'aviso', status: [413], tecnico: true,
    padroes: [/entity\.too\.large/i, /payload too large/i, /request entity too large/i],
    significa: 'O arquivo passou do limite do CRM ou do proxy da VPS.',
    fazer: 'Envie um arquivo menor ou comprimido.',
  },
  {
    codigo: 'MUITAS_TENTATIVAS', nome: 'Muitas tentativas (429)', grupo: 'conexao', nivel: 'aviso', status: [429],
    padroes: [/muitas tentativas/i],
    significa: 'Pedidos demais em pouco tempo: o CRM ou o serviço externo segurou por proteção.',
    fazer: 'Espere alguns minutos e tente de novo.',
  },
  {
    codigo: 'TEMPO_ESGOTADO_TELA', nome: 'Tempo esgotado (408)', grupo: 'conexao', nivel: 'aviso', status: [408], tecnico: true,
    significa: 'O pedido demorou demais para chegar ao servidor.',
    fazer: 'Tente de novo.',
  },
  {
    codigo: 'SESSAO_EXPIRADA', nome: 'Sessão expirada (401)', grupo: 'conexao', nivel: 'info', status: [401], registrar: false,
    significa: 'O login venceu ou foi encerrado (troca de senha, outro aparelho).',
    fazer: 'Entre de novo com e-mail e senha.',
  },
  {
    codigo: 'SEM_PERMISSAO', nome: 'Sem permissão (403)', grupo: 'conexao', nivel: 'info', status: [403], registrar: false,
    significa: 'A conta não pode usar esta parte do CRM, ou o pedido não veio da tela do CRM (página antiga aberta).',
    fazer: 'Recarregue a página. Se continuar, peça a um administrador para liberar em Equipe e integrações → Permissões.',
  },
  {
    codigo: 'NAO_ENCONTRADO', nome: 'Não encontrado (404)', grupo: 'conexao', nivel: 'info', status: [404], registrar: false,
    significa: 'O item (lead, conversa, mensagem) não existe mais ou foi apagado.',
    fazer: 'Recarregue a página.',
  },
];

// Erro sem nome ainda: aparece com a origem ("Erro não catalogado — WhatsApp")
const NAO_CATALOGADO = {
  codigo: 'NAO_CATALOGADO', nome: 'Erro não catalogado', grupo: null, nivel: 'erro', generico: true,
  significa: 'Este erro ainda não tem um nome no catálogo. A mensagem original está logo abaixo.',
  fazer: 'Se repetir ou atrapalhar, use "Copiar detalhes" e mande: ele ganha um nome e uma explicação na próxima versão.',
};

// Tags que os módulos já usam no começo das mensagens de log ("[whatsapp #2] ...") → origem
const TAGS = [
  [/^\s*\[(whatsapp|wa)\b/i, 'whatsapp'],
  [/^\s*\[(ia|agente|organizador|follow-up|lembretes|alice)\b/i, 'ia'],
  [/^\s*\[instagram/i, 'instagram'],
  [/^\s*\[calendly/i, 'calendly'],
  [/^\s*\[yayforms/i, 'yayforms'],
  [/^\s*\[notifica/i, 'notificacoes'],
  [/^\s*\[disparos/i, 'disparos'],
  [/^\s*\[e-mail/i, 'email'],
  [/^\s*\[tela\]/i, 'navegador'],
];

export function origemDoTexto(texto) {
  for (const [re, origem] of TAGS) if (re.test(texto)) return origem;
  return null;
}

// Rota da API → origem (erros que voltam para a tela)
export function origemDaRota(caminho = '') {
  const m = /^\/(?:api\/)?([\w-]+)/.exec(caminho);
  const parte = m?.[1] || '';
  if (parte === 'whatsapp' || parte === 'grupos') return 'whatsapp';
  if (['ia', 'agente', 'organizador'].includes(parte)) return 'ia';
  if (parte === 'instagram') return 'instagram';
  if (parte === 'calendly') return 'calendly';
  if (parte === 'yayforms') return 'yayforms';
  if (parte === 'notificacoes') return 'notificacoes';
  if (parte === 'disparos') return 'disparos';
  if (parte === 'email') return 'email';
  return 'servidor';
}

const POR_CODIGO = new Map([...CATALOGO, NAO_CATALOGADO].map((e) => [e.codigo, e]));
const POR_STATUS = new Map();
for (const e of CATALOGO) for (const s of e.status || []) if (!POR_STATUS.has(s)) POR_STATUS.set(s, e);

export const entradaDoCodigo = (codigo) => POR_CODIGO.get(codigo) || NAO_CATALOGADO;

/**
 * Dá nome a um erro. Devolve a entrada do catálogo (codigo, nome, nivel, significa, fazer...).
 * mensagem: texto do erro (pode vir em inglês); status: HTTP (quando houver); origem: servidor, whatsapp, ia...
 */
export function classificar({ mensagem = '', status = null, origem = null } = {}) {
  const texto = String(mensagem || '');
  const org = origem || origemDoTexto(texto);
  for (const e of CATALOGO) {
    if (!e.padroes) continue;
    if (e.origens && !e.origens.includes(org)) continue;
    if (e.padroes.some((re) => re.test(texto))) return e;
  }
  if (status && POR_STATUS.has(Number(status))) return POR_STATUS.get(Number(status));
  return NAO_CATALOGADO;
}

/** Nome do erro com a origem quando ele é genérico ("Erro não catalogado — WhatsApp") */
export function nomeDoErro(entrada, origem) {
  if (entrada?.generico) return `${entrada.nome}${ORIGENS[origem] ? ` — ${ORIGENS[origem]}` : ''}`;
  return entrada?.nome || NAO_CATALOGADO.nome;
}

/** Frase para a tela quando a mensagem original é técnica (inglês/código): nome + o que fazer + o original entre parênteses */
export function textoParaTela(entrada, original) {
  if (!entrada?.tecnico) return original;
  const fazer = String(entrada.fazer || '');
  const base = entrada.tela || `${entrada.nome}: ${fazer.charAt(0).toLowerCase()}${fazer.slice(1)}`;
  const orig = String(original || '').trim();
  if (!orig || /^erro interno/i.test(orig)) return base;
  return `${base} (${orig.length > 160 ? `${orig.slice(0, 157)}…` : orig})`;
}

/** Converte o código de desconexão do Baileys (statusCode) no código do catálogo */
export function codigoDaDesconexao(statusCode, mensagem = '') {
  // O Baileys usa 500 ("sessão ruim") para todo encerramento que ele não reconhece. "Stream Errored (ack)" é o WhatsApp
  // fechando a conexão: o número volta sozinho, com o mesmo login.
  if (Number(statusCode) === 500 && /stream errored/i.test(mensagem)) return 'WA_ENCERROU_CONEXAO';
  return {
    401: 'WA_DESCONECTADO_CELULAR',
    403: 'WA_RECUSOU_NUMERO',
    408: 'WA_CONEXAO_CAIU',
    411: 'WA_VERSAO_INCOMPATIVEL',
    428: 'WA_CONEXAO_FECHADA',
    440: 'WA_ABERTO_EM_OUTRO_LUGAR',
    500: 'WA_SESSAO_CORROMPIDA',
    503: 'WA_FORA_DO_AR',
    515: 'WA_REINICIO_PEDIDO',
  }[Number(statusCode)] || 'WA_CONEXAO_FECHADA';
}

/** Catálogo agrupado para o Guia de erros da tela */
export function guiaDeErros() {
  const grupos = new Map(Object.entries(GRUPOS).map(([id, nome]) => [id, { id, nome, itens: [] }]));
  for (const e of CATALOGO) {
    grupos.get(e.grupo)?.itens.push({ codigo: e.codigo, nome: e.nome, nivel: e.nivel, significa: e.significa, fazer: e.fazer });
  }
  return [...grupos.values()].filter((g) => g.itens.length);
}
