// Módulo de leads: listar (kanban), criar, editar, mover de etapa, registrar contato e notas
import { Router } from 'express';
import { get, all, run, tx, agora } from '../../db.js';
import { config } from '../../config.js';
import { registrarEvento, lerJson } from '../../events.js';
import { exigirLogin, exigirPermissao, TELAS_COM_LEADS } from '../auth/middleware.js';
import { normalizarTelefone, normalizarEmail, texto, idValido, ErroHttp, semAcento } from '../../util.js';
import { buscarLead, listarLeads, criarLead, registrarContatoLead, vincularConversasExistentes, alterarLeadsEmMassa, alternarMarcador, marcarLeadsEmMassa, marcarNoShow, sairDoNoShow, noShowAoMoverAMao, TABELAS_DO_KANBAN } from './service.js';
import { responderJson } from '../../cache.js';
import { mesmoContatoEmOutros } from '../ambientes/transferencia.js';

const ROTULOS = { name: 'nome', phone: 'telefone', email: 'e-mail', company: 'empresa', notes: 'observações' };

function lerCampos(body) {
  const campos = {};
  if (body.name !== undefined) campos.name = texto(body.name, 200);
  if (body.phone !== undefined) campos.phone = body.phone ? normalizarTelefone(body.phone) : null;
  if (body.email !== undefined) campos.email = body.email ? normalizarEmail(body.email) : null;
  if (body.company !== undefined) campos.company = texto(body.company, 200);
  if (body.notes !== undefined) campos.notes = texto(body.notes, 5000);
  return campos;
}

export default {
  name: 'leads',
  register(app) {
    const r = Router();
    r.use(exigirLogin);
    // Ler leads é livre para quem usa alguma tela que mostra leads (WhatsApp, Instagram e disparos mostram a ficha). Mudar
    // exige "editar leads"; excluir exige "excluir leads" (administrador sempre pode).
    r.use(exigirPermissao(...TELAS_COM_LEADS));
    const podeEditar = exigirPermissao('leads_editar');
    r.use((req, res, next) => (req.method === 'GET' || req.method === 'DELETE' ? next() : podeEditar(req, res, next)));

    // Ambientes: lead de outro ambiente (pedido pelo ID) não existe para quem está neste
    r.param('id', (req, res, next, valor) => {
      const id = idValido(valor);
      if (id && !get('SELECT 1 AS ok FROM leads WHERE id = ? AND amb_ok(ambiente_id)', [id])) return res.status(404).json({ erro: 'Lead não encontrado' });
      next();
    });

    // Lista para o kanban. Etapas finais (ganho/perdido) mostram só os últimos 30 dias, exceto em buscas e nas colunas
    // pedidas em ?antigos=<id>,<id> (botão "Ver antigos"). "totais" diz quantos leads cada etapa final tem ao todo.
    r.get('/', (req, res) => {
      const busca = String(req.query.q || '').trim();
      const filtros = [];
      const valores = [];

      if (busca) {
        const termo = semAcento(busca);
        const digitos = busca.replace(/\D/g, '');
        let cond = ['name', 'email', 'company', 'form_name'].map((c) => `instr(sem_acento(${c}), ?) > 0`).join(' OR ');
        valores.push(termo, termo, termo, termo);
        if (digitos.length >= 4) {
          cond += ' OR phone LIKE ?';
          valores.push(`%${digitos}%`);
        }
        filtros.push(`(${cond})`);
      } else {
        const antigos = String(req.query.antigos || '').split(',').map(idValido).filter(Boolean).slice(0, 50);
        filtros.push(`(stage_kind = 'open' OR julianday('now') - julianday(stage_changed_at) < 30${antigos.length ? ` OR stage_id IN (${antigos.map(() => '?').join(',')})` : ''})`);
        valores.push(...antigos);
      }
      if (req.query.atrasados === '1') filtros.push('followup_overdue');
      if (req.query.responsavel === 'eu') {
        filtros.push('owner_id = ?');
        valores.push(req.user.id);
      }

      // Kanban: várias abas e a atualização automática pedem a mesma lista; o cálculo é reaproveitado até algo mudar
      const chave = `leads|${JSON.stringify(filtros)}|${JSON.stringify(valores)}`;
      responderJson(req, res, { chave, tabelas: TABELAS_DO_KANBAN, ttlMs: 20000 },
        () => ({
          leads: listarLeads(filtros, valores),
          totais: Object.fromEntries(all(
            `SELECT s.id, count(l.id) AS n FROM stages s LEFT JOIN leads l ON l.stage_id = s.id AND amb_ok(l.ambiente_id)
              WHERE s.kind <> 'open' AND amb_ok(s.ambiente_id) GROUP BY s.id`
          ).map((s) => [s.id, s.n])),
          followup_horas: config.followupHours,
        }));
    });

    r.post('/', (req, res) => {
      const campos = lerCampos(req.body || {});
      if (!campos.name && !campos.phone && !campos.email) {
        return res.status(400).json({ erro: 'Informe pelo menos nome, telefone ou e-mail' });
      }
      const stageId = idValido(req.body?.stage_id);
      if (stageId && !get('SELECT 1 FROM stages WHERE id = ? AND amb_ok(ambiente_id)', [stageId])) return res.status(400).json({ erro: 'Etapa não existe' });
      const ownerId = idValido(req.body?.owner_id) || req.user.id;
      const id = tx(() => criarLead({ ...campos, stage_id: stageId, owner_id: ownerId, source: 'manual' }, { userId: req.user.id }));
      res.status(201).json({ lead: buscarLead(id) });
    });

    // Cartões selecionados no kanban: muda etapa e/ou responsável de todos de uma vez
    r.post('/em-massa', (req, res) => {
      const body = req.body || {};
      const dados = {};
      if (body.stage_id !== undefined) {
        dados.stage_id = idValido(body.stage_id);
        if (!dados.stage_id) throw new ErroHttp(400, 'Etapa inválida');
      }
      if (body.owner_id !== undefined) {
        dados.owner_id = body.owner_id === null || body.owner_id === '' ? null : idValido(body.owner_id);
        if (body.owner_id !== null && body.owner_id !== '' && !dados.owner_id) throw new ErroHttp(400, 'Responsável inválido');
      }
      if (!Object.keys(dados).length) throw new ErroHttp(400, 'Nada para alterar');
      if (!Array.isArray(body.ids) || !body.ids.length) throw new ErroHttp(400, 'Selecione pelo menos um lead');
      res.json(tx(() => alterarLeadsEmMassa(body.ids, dados, req.user.id)));
    });

    // Cartões selecionados no kanban: liga/desliga um marcador em todos de uma vez
    //  marcador: aguardando | fechando | noshow | followup     ativo: true (ligar/colocar) | false (tirar)
    // Cada lead é feito à parte: um que não pode (ex.: follow-up sem telefone) é pulado e os outros seguem.
    r.post('/em-massa/marcador', async (req, res) => {
      const body = req.body || {};
      res.json(await marcarLeadsEmMassa(body.ids, String(body.marcador || ''), Boolean(body.ativo), req.user.id));
    });

    r.get('/:id', (req, res) => {
      const id = idValido(req.params.id);
      const lead = id && buscarLead(id);
      if (!lead) return res.status(404).json({ erro: 'Lead não encontrado' });
      const eventos = all(
        `SELECT e.id, e.type, e.data, e.created_at, u.name AS user_name
           FROM lead_events e LEFT JOIN users u ON u.id = e.user_id
          WHERE e.lead_id = ? ORDER BY e.created_at DESC, e.id DESC LIMIT 300`,
        [id]
      ).map((e) => ({ ...e, data: lerJson(e.data) }));
      res.json({ lead, eventos, outros_ambientes: mesmoContatoEmOutros(req.user, id) });
    });

    r.patch('/:id', (req, res) => {
      const id = idValido(req.params.id);
      if (!id) return res.status(400).json({ erro: 'ID inválido' });
      const body = req.body || {};

      tx(() => {
        const atual = get('SELECT * FROM leads WHERE id = ?', [id]);
        if (!atual) throw new ErroHttp(404, 'Lead não encontrado');

        const campos = lerCampos(body);
        const alterados = Object.keys(campos).filter((k) => (campos[k] ?? null) !== (atual[k] ?? null));
        const sets = [];
        const vals = [];
        const add = (col, val) => { sets.push(`${col} = ?`); vals.push(val); };
        alterados.forEach((k) => add(k, campos[k]));

        // Mudança de etapa
        if (body.stage_id !== undefined) {
          const novaEtapa = idValido(body.stage_id);
          if (!novaEtapa) throw new ErroHttp(400, 'Etapa inválida');
          if (novaEtapa !== atual.stage_id) {
            const de = get('SELECT name FROM stages WHERE id = ?', [atual.stage_id]);
            const para = get('SELECT name FROM stages WHERE id = ? AND ambiente_id IS ?', [novaEtapa, atual.ambiente_id]);
            if (!para) throw new ErroHttp(400, 'Etapa não existe');
            add('stage_id', novaEtapa);
            add('stage_changed_at', agora());
            registrarEvento({ leadId: id, userId: req.user.id, type: 'stage_changed', data: { de: de?.name, para: para.name } });
          }
        }

        // Mudança de responsável
        if (body.owner_id !== undefined) {
          const novoDono = body.owner_id === null || body.owner_id === '' ? null : idValido(body.owner_id);
          if (novoDono !== atual.owner_id) {
            let nomeDono = null;
            if (novoDono) {
              const u = get('SELECT name FROM users WHERE id = ?', [novoDono]);
              if (!u) throw new ErroHttp(400, 'Responsável não existe');
              nomeDono = u.name;
            }
            add('owner_id', novoDono);
            registrarEvento({ leadId: id, userId: req.user.id, type: 'owner_changed', data: { para: nomeDono } });
          }
        }

        // "Observações fixas" salvam sozinhas enquanto a pessoa digita: não entram no histórico a cada gravação
        const registrar = alterados.filter((k) => k !== 'notes');
        if (registrar.length) {
          registrarEvento({ leadId: id, userId: req.user.id, type: 'updated', data: { campos: registrar.map((k) => ROTULOS[k] || k) } });
        }
        if (sets.length) {
          add('updated_at', agora());
          run(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
        }
        // Arrastou para a coluna No-show (ou tirou dela): marca ou desmarca o no-show
        const etapaNova = body.stage_id !== undefined ? idValido(body.stage_id) : null;
        if (etapaNova && etapaNova !== atual.stage_id) noShowAoMoverAMao(id, atual.stage_id, etapaNova, req.user.id);
        if (alterados.includes('phone') && campos.phone) vincularConversasExistentes(id, campos.phone);
      });

      res.json({ lead: buscarLead(id) });
    });

    // Registrar que houve contato com o lead (zera o contador de follow-up)
    r.post('/:id/contato', (req, res) => {
      const id = idValido(req.params.id);
      const canal = texto(req.body?.canal, 40) || 'whatsapp';
      const nota = texto(req.body?.nota, 2000);
      const ok = tx(() => {
        if (!get('SELECT 1 FROM leads WHERE id = ?', [id])) return false;
        registrarContatoLead(id, agora());
        // Falei com o lead por outro canal: a notificação de mensagem sem resposta some
        run('UPDATE leads SET notif_cleared_at = ? WHERE id = ?', [agora(), id]);
        registrarEvento({ leadId: id, userId: req.user.id, type: 'contact', data: { canal, nota } });
        return true;
      });
      if (!ok) return res.status(404).json({ erro: 'Lead não encontrado' });
      res.json({ lead: buscarLead(id) });
    });

    // Limpa à mão a notificação "mensagem sem resposta" do cartão (volta a acender se o lead mandar outra)
    r.post('/:id/notificacao/limpar', (req, res) => {
      const id = idValido(req.params.id);
      const { changes } = run('UPDATE leads SET notif_cleared_at = ? WHERE id = ?', [agora(), id]);
      if (!changes) return res.status(404).json({ erro: 'Lead não encontrado' });
      res.json({ lead: buscarLead(id) });
    });

    // Liga/desliga o aviso "aguardando minha resposta" e o marcador "aguardando para fechar"
    // (o lead vai fechar e estou esperando a decisão dele)
    for (const [rota, tipo] of [['aguardando', 'aguardando'], ['fechando', 'fechando']]) {
      r.post(`/:id/${rota}`, (req, res) => {
        const id = idValido(req.params.id);
        const ok = tx(() => alternarMarcador(tipo, id, Boolean(req.body?.ativo), { userId: req.user.id, nota: texto(req.body?.nota, 300) }));
        if (!ok) return res.status(404).json({ erro: 'Lead não encontrado' });
        res.json({ lead: buscarLead(id) });
      });
    }

    // Liga/desliga o no-show: o lead agendou a reunião e não apareceu. Ligar leva o lead para a coluna "No-show";
    // desligar (marcado por engano) devolve o lead para a etapa de onde saiu.
    r.post('/:id/noshow', (req, res) => {
      const id = idValido(req.params.id);
      const ativo = Boolean(req.body?.ativo);
      const ok = tx(() => (ativo ? marcarNoShow(id, req.user.id) : sairDoNoShow(id, { userId: req.user.id, motivo: 'desfeito' })));
      if (!ok) return res.status(404).json({ erro: 'Lead não encontrado' });
      res.json({ lead: buscarLead(id) });
    });

    // Follow-up da Alice SDR: colocar na lista (recomeça do toque 1) ou tirar. GET mostra o estado para a ficha.
    r.get('/:id/followup', async (req, res) => {
      const id = idValido(req.params.id);
      if (!get('SELECT 1 AS ok FROM leads WHERE id = ?', [id])) return res.status(404).json({ erro: 'Lead não encontrado' });
      const { estadoDoLead } = await import('../ia/followup.js');
      res.json({ followup: estadoDoLead(id) });
    });

    r.post('/:id/followup', async (req, res) => {
      const id = idValido(req.params.id);
      const { colocarNoFollowup, tirarDoFollowup } = await import('../ia/followup.js');
      const followup = req.body?.ativo ? colocarNoFollowup(id, { userId: req.user.id }) : tirarDoFollowup(id, { userId: req.user.id });
      res.json({ followup, lead: buscarLead(id) });
    });

    r.post('/:id/notas', (req, res) => {
      const id = idValido(req.params.id);
      const conteudo = texto(req.body?.texto, 5000);
      if (!conteudo) return res.status(400).json({ erro: 'Escreva a nota' });
      if (!get('SELECT 1 FROM leads WHERE id = ?', [id])) return res.status(404).json({ erro: 'Lead não encontrado' });
      registrarEvento({ leadId: id, userId: req.user.id, type: 'note', data: { texto: conteudo } });
      res.status(201).json({ ok: true });
    });

    r.delete('/:id', exigirPermissao('leads_excluir'), (req, res) => {
      const id = idValido(req.params.id);
      const changes = tx(() => {
        // O banco apagaria junto as conversas do WhatsApp do lead (ligação antiga com "ON DELETE CASCADE").
        // Excluir o lead tira só o cartão do kanban: as conversas voltam a aparecer como contato na tela de WhatsApp.
        run('UPDATE wa_messages SET lead_id = NULL WHERE lead_id = ?', [id]);
        run('UPDATE wa_contacts SET lead_id = NULL WHERE lead_id = ?', [id]);
        return run('DELETE FROM leads WHERE id = ?', [id]).changes;
      });
      if (!changes) return res.status(404).json({ erro: 'Lead não encontrado' });
      res.json({ ok: true });
    });

    app.use('/api/leads', r);
  },
};
