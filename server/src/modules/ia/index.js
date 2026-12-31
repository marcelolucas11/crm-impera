// Módulo IA de primeiro contato: conversa com o lead que acabou de chegar (WhatsApp ou Yay! Forms),
// apresenta a Impera, tira dúvidas básicas e passa para um humano. O modelo é escolhido na tela "IA" (padrão: Haiku, o mais barato).
// Ouve os outros módulos pelos ganchos (src/ganchos.js) — se este módulo for retirado, nada mais quebra.
import { Router } from 'express';
import { get, all, run, agora } from '../../db.js';
import { exigirLogin, exigirAdmin, exigirPermissao, exigirConfigAmbiente } from '../auth/middleware.js';
import { ehAdm } from '../auth/permissoes.js';
import { idValido, ErroHttp, criarRota } from '../../util.js';
import { aoAcontecer } from '../../ganchos.js';
import { respostasProntas, configPublica, salvarConfig, guardarChave, guardarWorkspace, removerChave, definirModoChave, lerConfig, chaveApi, versaoDoPlaybook, LIMITE_PLAYBOOK } from './config.js';
import { dentroDoHorario, saudacaoDoMomento } from './horario.js';
import { tentativaDeComando, pedeHumano, validarSaida } from './seguranca.js';
import { textoDoSistema, montarPedido } from './prompt.js';
import { frasesUsadas, tirarRepeticoes } from './repeticao.js';
import { perguntarModelo, perguntarNoFormato, registrar, ErroIA, explicarFalha } from './cliente.js';
import { iniciarTarefa, estadoTarefa, dispensarTarefa, iniciarRelogioPlaybook, pararRelogioPlaybook } from './playbook.js';
import { statusProtecao, retomarAgora, zerarLeadsNovos, bloqueioAgora, reavaliarEspera } from './protecao.js';

// Campos da configuração que mudam quando uma conversa travada pode voltar a ser atendida
const TRAVAS_CONFIG = ['ativo', 'modo', 'automatico_fora_horario', 'fuso', 'horario', 'zerar_novos_meia_noite', 'limite_novos_por_dia',
  'limite_por_dia', 'limite_por_hora', 'descanso_ativo'];
import {
  listarDiretrizes, obterDiretriz, criarDiretriz, atualizarDiretriz, apagarDiretriz, ordenarDiretrizes,
  versoesDaDiretriz, restaurarVersao, diretrizesAtivas, resumoDiretrizes,
} from './diretrizes.js';
import { emitir } from '../../tempoReal.js';
import {
  aoReceberMensagem, aoMensagemHumana, aoReceberLeadFormulario, acharConversa, aprovarSugestao, descartarSugestao,
  iniciarRelogio, pararRelogio, passarParaHumano, leadsPendentes, enfileirarPendentes, iaJaFalou, emAtendimento,
  aoAgendarReuniao, aoReconectar, esperandoFormulario, chaveDaConversaIa,
} from './motor.js';
import { estudarEsperaFormulario } from './estudoFormulario.js';
import { estadoRevisao, revisarAtendimentos, iniciarRevisao, pararRevisao } from './revisao.js';
import { transcricaoPronta } from './midias.js';
import { instalada as transcricaoInstalada } from '../agente/transcricao.js';
import * as followup from './followup.js';
import * as estiloFollowup from './estiloFollowup.js';
import * as lembretes from './lembretes.js';

// Converte erros da IA em respostas HTTP
const rota = criarRota('ia', [ErroIA], { mensagemSimples: false });

// Chave da tela de WhatsApp (l:<lead>, t:<telefone>, j:<jid>) → dados para achar a conversa da IA
async function contatoDaChave(chave) {
  const { interpretarChave } = await import('../whatsapp/conversas.js');
  const c = interpretarChave(chave);
  if (c.tipo === 'grupo') throw new ErroHttp(400, 'A IA não atua em grupos');
  if (c.tipo === 'lead') {
    const lead = get('SELECT phone FROM leads WHERE id = ? AND amb_ok(ambiente_id)', [c.leadId]);
    if (!lead) throw new ErroHttp(404, 'Lead não encontrado neste ambiente');
    return { leadId: c.leadId, phone: lead.phone || null, jid: null };
  }
  if (c.tipo === 'telefone') return { leadId: null, phone: c.phone, jid: null };
  return { leadId: null, phone: get('SELECT phone FROM wa_contacts WHERE jid = ?', [c.jid])?.phone || null, jid: c.jid };
}

function estadoDaConversa(conversa) {
  if (!conversa || conversa.status === 'ignorada') return { conversa: null, sugestao: null };
  const s = get("SELECT id, mensagens, acao, motivo, created_at FROM ia_sugestoes WHERE conversa_id = ? AND status = 'pendente' ORDER BY id DESC LIMIT 1", [conversa.id]);
  return {
    conversa: {
      id: conversa.id, status: conversa.status, motivo: conversa.motivo, resumo: conversa.resumo, origem: conversa.origem,
      mensagens_ia: conversa.mensagens_ia, iniciada_em: conversa.iniciada_em, atualizada_em: conversa.atualizada_em,
    },
    sugestao: s ? { ...s, mensagens: JSON.parse(s.mensagens) } : null,
  };
}

function resumoGeral() {
  const desde = new Date(Date.now() - 30 * 86400000).toISOString();
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const porStatus = Object.fromEntries(all("SELECT status, count(*) AS n FROM ia_conversas WHERE status <> 'ignorada' AND amb_ok(ambiente_id) GROUP BY status").map((r) => [r.status, r.n]));
  const uso = get('SELECT COALESCE(sum(tokens_entrada),0) AS entrada, COALESCE(sum(tokens_saida),0) AS saida, COALESCE(sum(tokens_cache),0) AS cache FROM ia_registro WHERE created_at >= ? AND amb_ok(ambiente_id)', [desde]);
  const contar = (tipo, d) => get('SELECT count(*) AS n FROM ia_registro WHERE tipo = ? AND created_at >= ? AND amb_ok(ambiente_id)', [tipo, d]).n;
  return {
    por_status: porStatus,
    hoje: { mensagens: contar('enviada', hoje.toISOString()), passagens: contar('passou_humano', hoje.toISOString()), bloqueios: contar('bloqueio_entrada', hoje.toISOString()) + contar('bloqueio_saida', hoje.toISOString()) },
    ultimos_30_dias: {
      conversas: get('SELECT count(*) AS n FROM ia_conversas WHERE status <> \'ignorada\' AND iniciada_em >= ? AND amb_ok(ambiente_id)', [desde]).n,
      mensagens: contar('enviada', desde), passagens: contar('passou_humano', desde),
      sugestoes_aprovadas: contar('sugestao_aprovada', desde), sugestoes_editadas: contar('sugestao_editada', desde), sugestoes_descartadas: contar('sugestao_descartada', desde),
      tokens: uso,
    },
    dentro_do_horario: dentroDoHorario(lerConfig()),
  };
}

// Formulário de exemplo do simulador: { situacao, reuniao, respostas: "Pergunta: resposta" por linha }
function formularioDoSimulador(f) {
  if (!f || !['parcial', 'completo_sem_reuniao', 'completo_com_reuniao'].includes(f.situacao)) return null;
  const respostas = String(f.respostas || '').split('\n').slice(0, 40).map((linha) => {
    const i = linha.indexOf(':');
    return i > 0 ? { titulo: linha.slice(0, i).trim(), valor: linha.slice(i + 1).trim() } : null;
  }).filter((r) => r?.titulo && r.valor);
  return { situacao: f.situacao, reuniao: f.situacao === 'completo_com_reuniao' ? String(f.reuniao || 'amanhã às 10:00').slice(0, 80) : null, respostas };
}

// Para a lista "IA irá atender": quando a 1ª mensagem deve sair e o que está segurando
function esperaDaConversa(cfg, c) {
  const hora = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { timeZone: cfg.fuso, hour: '2-digit', minute: '2-digit' });
  if (!cfg.ativo) return 'IA desligada';
  if (['fila', 'fila_whatsapp'].includes(c.origem) && !dentroDoHorario(cfg)) return 'Espera o horário comercial';
  const formulario = esperandoFormulario(c);
  if (formulario) return `Esperando o lead terminar o formulário e agendar · ~${hora(formulario)}`;
  const automatico = cfg.modo === 'automatico' || (!dentroDoHorario(cfg) && cfg.automatico_fora_horario);
  const trava = automatico ? bloqueioAgora(cfg, c) : null;
  if (trava) return `${trava.motivo} · libera ~${hora(trava.ate)}`;
  if (c.proxima_em) return new Date(c.proxima_em).getTime() <= Date.now() ? 'Na fila: é a próxima a ser chamada' : `Na fila · ~${hora(new Date(c.proxima_em).getTime())}`;
  if (c.origem === 'manual') return 'Ligada à mão: responde quando o lead escrever';
  return 'Sem horário marcado — clique em Revisar agora';
}

const avisarDiretrizes = () => emitir('ia', { diretrizes: true });

export default {
  name: 'ia',
  register(app) {
    // Ganchos dos outros módulos
    aoAcontecer('whatsapp:recebida', (d) => aoReceberMensagem(d));
    aoAcontecer('whatsapp:humana', (d) => aoMensagemHumana(d));
    aoAcontecer('calendly:agendou', (d) => aoAgendarReuniao(d));
    aoAcontecer('whatsapp:conectou', () => aoReconectar());
    // Follow-up da Alice: o lead respondeu → quebra; a equipe falou → o próximo toque espera
    aoAcontecer('whatsapp:recebida', (d) => followup.aoReceberMensagem(d));
    aoAcontecer('whatsapp:humana', (d) => followup.aoMensagemHumana(d));
    aoAcontecer('yayforms:lead', async (d) => {
      let saudacaoDisparosAtiva = false;
      try {
        const { lerConfigYay } = await import('../disparos/servico.js');
        saudacaoDisparosAtiva = Boolean(lerConfigYay().ativo);
      } catch { /* sem disparos */ }
      aoReceberLeadFormulario(d, { saudacaoDisparosAtiva });
    });

    const r = Router();
    r.use(exigirLogin);
    // Tela IA; a faixa da IA dentro de cada conversa do WhatsApp (estado, pausar, aprovar sugestão) vale para quem usa o WhatsApp
    const DA_CONVERSA = /^\/(conversa(\/estado)?|sugestoes\/[^/]+\/(aprovar|descartar))$/;
    const precisaIa = exigirPermissao('ia');
    const precisaConversa = exigirPermissao('ia', 'whatsapp');
    r.use((req, res, next) => (DA_CONVERSA.test(req.path) ? precisaConversa(req, res, next) : precisaIa(req, res, next)));

    // ------------------------------------------------------------ configuração (tela "IA")
    r.get('/config', rota(async (req, res) => {
      let saudacaoDisparos = false;
      try { saudacaoDisparos = Boolean((await import('../disparos/servico.js')).lerConfigYay().ativo); } catch { /* ignora */ }
      // Números deste ambiente (dono): só neles a Alice pode atender. ia_atende = "Alice atende neste número"
      const semana = new Date(Date.now() - 7 * 86400000).toISOString();
      const numeros = all(
        `SELECT n.id, n.name AS nome, n.phone, n.ia_atende,
                (SELECT count(*) FROM ia_conversas c WHERE c.instance_id = n.id AND c.status = 'ativa' AND amb_ok(c.ambiente_id)) AS atendendo,
                (SELECT count(*) FROM ia_conversas c WHERE c.instance_id = n.id AND c.status = 'aguardando_humano' AND amb_ok(c.ambiente_id)) AS aguardando,
                (SELECT count(*) FROM ia_conversas c WHERE c.instance_id = n.id AND c.mensagens_ia > 0 AND c.iniciada_em >= ? AND amb_ok(c.ambiente_id)) AS atendidas_semana
           FROM wa_instances n WHERE num_dono(n.id) ORDER BY n.id`, [semana]
      ).map((n) => ({ ...n, ia_atende: Boolean(n.ia_atende) }));
      // O que a IA entende além de texto: áudio depende da transcrição (Whisper na VPS, em Agente → Ajustes)
      const midias = { transcricao_pronta: transcricaoPronta(), transcricao_instalada: transcricaoInstalada() };
      res.json({ config: configPublica(), resumo: resumoGeral(), numeros, saudacao_disparos_ativa: saudacaoDisparos, protecao: statusProtecao(lerConfig()), midias });
    }));

    // Estudo: quanto tempo o lead leva do 1º aviso do Yay! Forms até agendar no Calendly (e até a reunião aparecer no CRM)
    r.get('/estudo-formulario', rota((req, res) => {
      const dias = Math.min(365, Math.max(7, Math.round(Number(req.query.dias) || 60)));
      res.json(estudarEsperaFormulario({ dias, esperaAtualMin: lerConfig().espera_formulario_min }));
    }));

    // Fila: leads da janela de "lead novo" que chegaram antes de a IA ligar e ninguém chamou
    r.get('/fila', rota((req, res) => {
      const cfg = lerConfig();
      res.json({ leads: leadsPendentes(cfg), janela_horas: cfg.janela_lead_novo_horas, limite_novos_por_dia: cfg.limite_novos_por_dia, ativo: cfg.ativo });
    }));

    r.post('/fila', exigirConfigAmbiente, rota((req, res) => {
      if (!Array.isArray(req.body?.lead_ids) || !req.body.lead_ids.length) throw new ErroHttp(400, 'Escolha ao menos um lead');
      const r2 = enfileirarPendentes(req.body.lead_ids);
      emitir('ia', {});
      res.json(r2);
    }));

    // Revisão: quem está em "IA atendendo" com mensagem do lead sem resposta (e se vai ser respondido)
    r.get('/revisao', rota((req, res) => {
      res.json(estadoRevisao());
    }));

    // Revisa agora e retoma de onde parou as conversas que ficaram sem resposta
    r.post('/revisao', exigirConfigAmbiente, rota(async (req, res) => {
      const resultado = await revisarAtendimentos({ origem: req.user.name });
      res.json({ resultado, ...estadoRevisao() });
    }));

    // Libera na hora a pausa de descanso ou o freio de falhas
    r.post('/protecao/retomar', exigirConfigAmbiente, rota((req, res) => {
      retomarAgora();
      emitir('ia', {});
      res.json({ protecao: statusProtecao(lerConfig()) });
    }));

    // Zera na mão o contador de leads novos (a IA volta a abordar leads novos na hora)
    r.post('/protecao/zerar-novos', exigirConfigAmbiente, rota((req, res) => {
      zerarLeadsNovos();
      emitir('ia', {});
      res.json({ protecao: statusProtecao(lerConfig()) });
    }));

    r.put('/config', exigirConfigAmbiente, rota((req, res) => {
      const antes = lerConfig();
      const config = salvarConfig(req.body || {});
      const depois = lerConfig();
      // Mudou alguma trava (chave da meia-noite, limites, descanso, fuso, modo...): quem estava esperando com a hora
      // calculada pela regra antiga é reavaliado agora, senão ficaria parado até aquela hora mesmo com vaga aberta
      if (TRAVAS_CONFIG.some((k) => JSON.stringify(antes[k]) !== JSON.stringify(depois[k]))) {
        reavaliarEspera();
        emitir('ia', {});
      }
      res.json({ config, protecao: statusProtecao(depois) });
    }));

    // Cola a chave da API e confere com uma chamada mínima antes de guardar
    // escopo: 'global' (chave da empresa, só ADM) ou 'propria' (só deste ambiente; quem configura o ambiente)
    const escopoDaChave = (req) => {
      const escopo = req.body?.escopo === 'propria' || req.query?.escopo === 'propria' ? 'propria' : 'global';
      if (escopo === 'global' && !ehAdm(req.user)) throw new ErroHttp(403, 'Só ADM muda a chave global. Para este ambiente, use "chave própria".');
      return escopo;
    };
    r.put('/chave', exigirConfigAmbiente, rota(async (req, res) => {
      const escopo = escopoDaChave(req);
      // Pode vir a chave nova, o workspace, ou os dois (trocar só o workspace mantém a chave atual)
      const temChave = typeof req.body?.chave === 'string' && req.body.chave.trim();
      if (req.body?.workspace_id !== undefined) guardarWorkspace(req.body.workspace_id, { escopo });
      if (temChave) guardarChave(req.body.chave, { escopo });
      else if (!chaveApi()) throw new ErroHttp(400, 'Cole a chave da API');
      try {
        await perguntarModelo({ sistema: 'Responda apenas: ok', mensagens: [{ role: 'user', content: 'ok' }], maxTokens: 5 });
      } catch (err) {
        // Chave recusada: não guarda. Outros problemas (sem créditos, rede, modelo): a chave fica salva e a tela mostra o aviso
        if (!(err instanceof ErroIA) || err.tipo === 'chave') {
          if (temChave) removerChave({ escopo });
          throw err;
        }
        console.error('[ia] chave salva, mas o teste falhou:', err.message);
        return res.json({ config: configPublica(), aviso: `Chave salva, mas o teste não passou: ${err.message}` });
      }
      res.json({ config: configPublica() });
    }));

    r.delete('/chave', exigirConfigAmbiente, rota((req, res) => {
      removerChave({ escopo: escopoDaChave(req) });
      res.json({ config: configPublica() });
    }));

    // Este ambiente usa a chave global (da empresa) ou a própria
    r.put('/chave/modo', exigirConfigAmbiente, rota((req, res) => {
      definirModoChave(req.body?.modo);
      res.json({ config: configPublica() });
    }));

    // Playbook: a análise roda em segundo plano (pode levar minutos); a tela acompanha por /playbook/tarefa
    r.post('/playbook/gerar', exigirConfigAmbiente, rota((req, res) => {
      res.status(202).json({ tarefa: iniciarTarefa('gerar', { usuario: req.user.name }) });
    }));

    r.post('/playbook/melhorar', exigirConfigAmbiente, rota((req, res) => {
      res.status(202).json({ tarefa: iniciarTarefa('melhorar', { usuario: req.user.name }) });
    }));

    // Completa o playbook que está na tela (mesmo sem salvar) a partir de onde parou, sem mexer no que já existe
    r.post('/playbook/continuar', exigirConfigAmbiente, rota((req, res) => {
      const texto = typeof req.body?.playbook === 'string' ? req.body.playbook.slice(0, LIMITE_PLAYBOOK) : '';
      if (!texto.trim()) throw new ErroHttp(400, 'Não há texto na tela para continuar');
      res.status(202).json({ tarefa: iniciarTarefa('continuar', { usuario: req.user.name, texto }) });
    }));

    r.get('/playbook/tarefa', rota((req, res) => {
      res.json({ tarefa: estadoTarefa() });
    }));

    r.delete('/playbook/tarefa', exigirConfigAmbiente, rota((req, res) => {
      res.json({ tarefa: dispensarTarefa() });
    }));

    r.get('/playbook/versoes/:indice', exigirConfigAmbiente, rota((req, res) => {
      const i = Number(req.params.indice);
      if (!Number.isInteger(i) || i < 0) throw new ErroHttp(400, 'Versão inválida');
      res.json({ versao: versaoDoPlaybook(i) });
    }));

    // ------------------------------------------------------------ diretrizes (prompts que dão o norte para a IA)
    r.get('/diretrizes', rota((req, res) => {
      res.json({ diretrizes: listarDiretrizes(), resumo: resumoDiretrizes() });
    }));

    r.get('/diretrizes/:id', rota((req, res) => {
      res.json({ diretriz: obterDiretriz(idValido(req.params.id)) });
    }));

    r.post('/diretrizes', exigirConfigAmbiente, rota((req, res) => {
      const diretriz = criarDiretriz(req.body || {}, req.user.id);
      avisarDiretrizes();
      res.status(201).json({ diretriz, resumo: resumoDiretrizes() });
    }));

    r.put('/diretrizes/ordem', exigirConfigAmbiente, rota((req, res) => {
      const diretrizes = ordenarDiretrizes(req.body?.ids);
      avisarDiretrizes();
      res.json({ diretrizes });
    }));

    r.put('/diretrizes/:id', exigirConfigAmbiente, rota((req, res) => {
      const diretriz = atualizarDiretriz(idValido(req.params.id), req.body || {}, req.user.id);
      avisarDiretrizes();
      res.json({ diretriz, resumo: resumoDiretrizes() });
    }));

    r.delete('/diretrizes/:id', exigirConfigAmbiente, rota((req, res) => {
      apagarDiretriz(idValido(req.params.id));
      avisarDiretrizes();
      res.json({ ok: true, resumo: resumoDiretrizes() });
    }));

    r.get('/diretrizes/:id/versoes', rota((req, res) => {
      res.json({ versoes: versoesDaDiretriz(idValido(req.params.id)) });
    }));

    r.post('/diretrizes/:id/versoes/:versao/restaurar', exigirConfigAmbiente, rota((req, res) => {
      const diretriz = restaurarVersao(idValido(req.params.id), idValido(req.params.versao), req.user.id);
      avisarDiretrizes();
      res.json({ diretriz, resumo: resumoDiretrizes() });
    }));

    // Simulador: mostra o que a IA responderia, sem enviar nada para ninguém
    r.post('/simular', exigirConfigAmbiente, rota(async (req, res) => {
      // Usa o que está na tela, mesmo sem salvar (playbook, nome, gênero, apresentação, empresa)
      const tela = req.body?.config || {};
      const daTela = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
      const cfg = Object.fromEntries(Object.entries({
        ...lerConfig(),
        ...(typeof req.body?.playbook === 'string' ? { playbook: req.body.playbook.slice(0, LIMITE_PLAYBOOK) } : {}),
      }).concat(Object.entries({
        nome_atendente: daTela(tela.nome_atendente, 60), apresentacao: daTela(tela.apresentacao, 300), empresa: daTela(tela.empresa, 80),
        sobre_empresa: daTela(tela.sobre_empresa, 2000),
        genero_atendente: tela.genero_atendente === 'masculino' ? 'masculino' : tela.genero_atendente === 'feminino' ? 'feminino' : undefined,
      }).filter(([, v]) => v !== undefined)));
      const lista = (Array.isArray(req.body?.mensagens) ? req.body.mensagens : []).slice(-20).map((m) => ({
        from_me: m.de === 'equipe' ? 1 : 0, type: 'texto', body: String(m.texto || '').slice(0, 1000),
      }));
      const formulario = formularioDoSimulador(req.body?.formulario);
      const ultimaDoLead = [...lista].reverse().find((m) => !m.from_me)?.body || '';
      const foraDoHorario = req.body?.fora_do_horario === undefined ? !dentroDoHorario(cfg) : Boolean(req.body.fora_do_horario);
      if (ultimaDoLead && tentativaDeComando(ultimaDoLead)) return res.json({ mensagens: [respostasProntas(cfg).soDuvidas], acao: 'responder', via: 'filtro de segurança (não chamou o modelo)' });
      if (ultimaDoLead && pedeHumano(ultimaDoLead)) return res.json({ mensagens: [respostasProntas(cfg).pediuPessoa], acao: 'passar_humano', motivo: 'Lead pediu para falar com uma pessoa', via: 'regra fixa (não chamou o modelo)' });
      // No simulador a conversa é toda "de agora": se a equipe já falou, o lead já foi cumprimentado
      const nossas = lista.filter((m) => m.from_me).map((m) => ({ texto: m.body }));
      const repeticao = { jaCumprimentou: nossas.length > 0, frases: frasesUsadas(nossas), anteriores: nossas.map((m) => m.texto), nome: req.body?.nome || null };
      const { resposta, texto, uso, parada, tentativas } = await perguntarNoFormato({
        sistema: textoDoSistema(cfg, diretrizesAtivas()),
        mensagens: montarPedido({
          cfg, lead: { primeiroNome: req.body?.nome || null }, historico: lista, foraDoHorario, saudacao: saudacaoDoMomento(cfg),
          primeiroContato: !lista.some((m) => m.from_me), origem: formulario ? 'yayforms' : req.body?.origem === 'yayforms' ? 'yayforms' : 'whatsapp',
          jaAvisouForaHorario: false, formulario, repeticao,
        }),
      });
      if (resposta) resposta.mensagens = tirarRepeticoes(Array.isArray(resposta.mensagens) ? resposta.mensagens : [resposta.mensagens], repeticao).mensagens;
      registrar(null, 'simulacao', tentativas > 1 ? '2ª tentativa' : null, uso);
      if (!resposta) {
        return res.json({
          erro_formato: true, cortada: parada === 'max_tokens', bruto: String(texto || '').slice(0, 1500),
          motivo: parada === 'max_tokens' && !String(texto || '').trim()
            ? `${explicarFalha(parada, texto)}.`
            : parada === 'max_tokens'
              ? 'A resposta ficou longa demais e veio cortada, mesmo na 2ª tentativa. Peça respostas mais curtas na diretriz.'
              : parada === 'refusal'
                ? `${explicarFalha(parada, texto)}.`
                : 'A IA não respondeu no formato que o CRM lê, mesmo na 2ª tentativa. Veja abaixo o que ela escreveu.',
        });
      }
      const conferida = validarSaida(Array.isArray(resposta.mensagens) ? resposta.mensagens : [resposta.mensagens], cfg);
      res.json({ ...resposta, filtro: conferida.ok ? 'aprovada' : `barrada: ${conferida.motivo}`, uso, via: tentativas > 1 ? 'modelo (2ª tentativa: a 1ª veio fora do formato)' : 'modelo' });
    }));

    // ------------------------------------------------------------ conversas
    // "ativa" se divide em duas na tela: "IA irá atender" (a IA ainda não mandou nada) e "IA atendendo" (já mandou a 1ª)
    r.get('/conversas', rota((req, res) => {
      const status = typeof req.query.status === 'string' ? req.query.status : null;
      const filtros = {
        ira_atender: "c.status = 'ativa' AND c.mensagens_ia = 0",
        ativa: "c.status = 'ativa'",
      };
      const where = !status ? "c.status <> 'ignorada'" : filtros[status] || 'c.status = ?';
      const lista = all(
        `SELECT c.id, c.chave, c.lead_id, c.phone, c.jid, c.origem, c.status, c.motivo, c.resumo, c.mensagens_ia, c.iniciada_em, c.atualizada_em,
                c.proxima_em, c.espera_formulario_ate, l.name AS lead_nome, COALESCE(wc.name, wc.push_name) AS contato_nome,
                (SELECT count(*) FROM ia_sugestoes s WHERE s.conversa_id = c.id AND s.status = 'pendente') AS sugestoes_pendentes
           FROM ia_conversas c
           LEFT JOIN leads l ON l.id = c.lead_id
           LEFT JOIN wa_contacts wc ON wc.jid = c.jid
          WHERE ${where} AND amb_ok(c.ambiente_id)
          ORDER BY c.atualizada_em DESC LIMIT 200`,
        !status || filtros[status] ? [] : [status]
      );
      const cfg = lerConfig();
      const atendendoAgora = new Set(emAtendimento().map((a) => a.id));
      const conversas = [];
      for (const c of lista) {
        if (c.status !== 'ativa') { conversas.push({ ...c, fase: c.status }); continue; }
        const falou = iaJaFalou(c);
        const fase = falou ? 'ativa' : 'ira_atender';
        if (status === 'ativa' && !falou) continue;
        if (status === 'ira_atender' && falou) continue;
        conversas.push({ ...c, fase, atendendo_agora: atendendoAgora.has(c.id), espera: fase === 'ira_atender' && !atendendoAgora.has(c.id) ? esperaDaConversa(cfg, c) : null });
      }
      res.json({ conversas });
    }));

    r.get('/conversa', rota(async (req, res) => {
      const contato = await contatoDaChave(req.query.chave);
      res.json(estadoDaConversa(acharConversa(contato)));
    }));

    // Liga ("ativa"), pausa ou devolve para a equipe a IA numa conversa específica
    r.post('/conversa/estado', rota(async (req, res) => {
      const novo = req.body?.status;
      if (!['ativa', 'pausada', 'aguardando_humano'].includes(novo)) throw new ErroHttp(400, 'Estado inválido');
      const contato = await contatoDaChave(req.body?.chave);
      let conversa = acharConversa(contato);
      if (novo === 'ativa') {
        if (!lerConfig().ativo) throw new ErroHttp(400, 'Ligue a IA na tela "IA" primeiro');
        if (!conversa) {
          const chave = chaveDaConversaIa(req.body.chave);
          run(`INSERT INTO ia_conversas (chave, lead_id, phone, jid, origem, status, motivo, ambiente_id) VALUES (?, ?, ?, ?, 'manual', 'ativa', ?, ?)
               ON CONFLICT(chave) DO NOTHING`, [chave, contato.leadId, contato.phone, contato.jid, `Ligada à mão por ${req.user.name}`, req.ambiente?.id || null]);
          conversa = get('SELECT * FROM ia_conversas WHERE chave = ?', [chave]);
        } else {
          run('UPDATE ia_conversas SET status = ?, motivo = ?, ativada_em = ?, atualizada_em = ? WHERE id = ?', [
            'ativa', `Ligada à mão por ${req.user.name}`, agora(), agora(), conversa.id,
          ]);
        }
        // Ligada à mão: só responde o que o lead mandar daqui para frente
        const ultima = get('SELECT max(id) AS id FROM wa_messages WHERE from_me = 0 AND (lead_id = ? OR chat_jid = ?) AND num_dono(instance_id)', [contato.leadId, contato.jid])?.id || 0;
        run('UPDATE ia_conversas SET ultima_lida_id = ?, proxima_em = NULL WHERE id = ?', [ultima, conversa.id]);
      } else if (!conversa) {
        throw new ErroHttp(404, 'A IA não está nesta conversa');
      } else if (novo === 'pausada') {
        run("UPDATE ia_conversas SET status = 'pausada', motivo = ?, proxima_em = NULL, atualizada_em = ? WHERE id = ?", [`Pausada por ${req.user.name}`, agora(), conversa.id]);
        run("UPDATE ia_sugestoes SET status = 'expirada', decidida_em = ? WHERE conversa_id = ? AND status = 'pendente'", [agora(), conversa.id]);
      } else {
        await passarParaHumano(conversa, { motivo: `Transferida à mão por ${req.user.name}`, userId: req.user.id });
      }
      registrar(conversa.id, `estado_${novo}`, req.user.name);
      res.json(estadoDaConversa(get('SELECT * FROM ia_conversas WHERE id = ?', [conversa.id])));
    }));

    // ------------------------------------------------------------ copiloto
    // Aprovar a sugestão manda a mensagem ao lead: exige a mesma permissão de enviar pelo WhatsApp
    r.post('/sugestoes/:id/aprovar', exigirPermissao('whatsapp_enviar'), rota(async (req, res) => {
      const id = idValido(req.params.id);
      const mensagens = Array.isArray(req.body?.mensagens) ? req.body.mensagens.map((m) => String(m).slice(0, 2000)) : null;
      res.json(await aprovarSugestao(id, { mensagens, userId: req.user.id }));
    }));

    r.post('/sugestoes/:id/descartar', rota((req, res) => {
      res.json({ ok: descartarSugestao(idValido(req.params.id), req.user.id) });
    }));

    // ------------------------------------------------------------ follow-up da Alice e lembretes de reunião
    const painel = () => ({ followup: followup.painelFollowup(), lembretes: lembretes.painelLembretes() });
    r.get('/followup', rota((req, res) => res.json(painel())));

    r.put('/followup/config', exigirConfigAmbiente, rota((req, res) => {
      if (req.body?.followup) followup.salvarConfigFollowup(req.body.followup);
      if (req.body?.lembretes) lembretes.salvarConfigLembretes(req.body.lembretes);
      res.json(painel());
    }));

    // Escreve a mensagem do próximo toque de um lead sem enviar (para ajustar o prompt e as orientações)
    r.post('/followup/testar', exigirConfigAmbiente, rota(async (req, res) => {
      const leadId = idValido(req.body?.lead_id);
      if (!get('SELECT 1 AS ok FROM leads WHERE id = ? AND amb_ok(ambiente_id)', [leadId])) throw new ErroHttp(404, 'Lead não encontrado');
      res.json(await followup.simularToque(leadId));
    }));

    // "Aprender meu jeito de fazer follow-up": estudo das conversas reais em segundo plano (o resultado vai para a tela revisar e salvar)
    r.get('/followup/estudo/previa', exigirConfigAmbiente, rota((req, res) => {
      const dias = Math.min(365, Math.max(7, Math.round(Number(req.query.dias) || estiloFollowup.DIAS_PADRAO)));
      res.json({ dias, ...estiloFollowup.previaDoEstudo(dias) });
    }));

    r.post('/followup/estudo', exigirConfigAmbiente, rota((req, res) => {
      const cfg = followup.lerConfigFollowup();
      const b = req.body || {};
      res.json(estiloFollowup.iniciarEstudo(b.tipo, {
        dias: b.dias ?? cfg.estudo_dias,
        modelo: b.modelo || cfg.modelo_estudo,
        atual: typeof b.atual === 'string' ? b.atual.slice(0, estiloFollowup.LIMITE_ESTILO) : cfg.estilo,
        lidoAte: b.lido_ate === undefined ? cfg.estilo_lido_ate : b.lido_ate,
        usuario: req.user?.name || null,
      }));
    }));

    r.post('/followup/estudo/dispensar', exigirConfigAmbiente, rota((req, res) => res.json(estiloFollowup.dispensarEstudo())));

    app.use('/api/ia', r);
  },
  start() {
    iniciarRelogio();
    iniciarRevisao();
    iniciarRelogioPlaybook();
    followup.iniciarRelogioFollowup();
    lembretes.iniciarRelogioLembretes();
    const cfg = lerConfig();
    console.log(`[ia] primeiro contato ${cfg.ativo ? `ligado (modo ${cfg.modo === 'automatico' ? 'automático' : 'copiloto'})` : 'desligado'}`);
  },
  stop() {
    pararRelogio();
    pararRevisao();
    pararRelogioPlaybook();
    followup.pararRelogioFollowup();
    lembretes.pararRelogioLembretes();
  },
};
