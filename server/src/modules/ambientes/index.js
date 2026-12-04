// Ambientes: cada pessoa tem o seu (WhatsApp, Alice SDR, playbook, follow-up, kanban, Selene, Calendly, estatísticas).
//
// Rotas (/api/ambientes):
//   GET  /                         ambientes que a pessoa pode abrir (seletor do topo)
//   GET  /destinos                 ambientes ativos (para transferir lead)
//   POST /transferir-lead          { lead_id, destino_id, primeiro_contato } — o cartão vai inteiro para o destino
//   Administração (ADM; gerente vê/concede só o que pode):
//   GET  /admin                    ambientes, pessoas, acessos, números (dono, acesso, Alice, rodízio), perfis do Instagram
//   PUT  /:id/acessos/:userId      { permissoes } — libera (ou ajusta) o acesso de alguém ao ambiente
//   DELETE /:id/acessos/:userId    tira o acesso
//   PATCH /numeros/:id             { ambiente_id?, ia_atende?, rodizio? } — dono do número e Alice
//   PUT  /numeros/:id/acessos      { ambientes: [ids] } — outros ambientes que usam o número (sem IA)
//   PATCH /ig-perfis/:id           { ambiente_id } — dono do perfil do Instagram
//   PUT  /ig-perfis/:id/acessos    { ambientes: [ids] }
//   GET/PUT /distribuicao          como os leads do Yay! Forms são distribuídos
//   GET  /modelo                   resumo do modelo base e as partes que podem ser copiadas
//   POST /modelo/salvar            { ambiente_id } — o modelo base passa a ser a configuração desse ambiente (sem playbook)
//   POST /:id/aplicar-modelo       { partes } — aplica o modelo base no ambiente
//   POST /:id/copiar-de            { origem_id, partes } — copia a configuração de outro ambiente
//   POST /:id/arquivar | /reativar
//   GET  /auditoria                quem fez o quê em qual ambiente
//   GET  /relatorio                relatório da separação (migração)
//   GET  /api/leads/:id/historico-anterior   conversa do lead por números que este ambiente não usa (só leitura)
import { Router } from 'express';
import { get, all, run, tx } from '../../db.js';
import { lerJson } from '../../events.js';
import { lerEstado } from '../../estado.js';
import { emitir } from '../../tempoReal.js';
import { idValido, ErroHttp } from '../../util.js';
import { exigirLogin, exigirAdmin, exigirGestor, exigirPermissao } from '../auth/middleware.js';
import {
  ehAdm, cargoDe, permissoesNoAmbiente, ambientesDoUsuario, resolverPermissoes, validarPermissoes, PERMISSOES,
} from '../auth/permissoes.js';
import {
  listarAmbientes, dadosDoAmbiente, nomeDoAmbiente, recarregarAmbientes, auditar, ambientePrincipal, numerosDoAmbiente,
  perfisDoAmbiente, semAmbiente, ambienteDoUsuario,
} from '../../ambiente.js';
import { prepararAmbientes } from './preparar.js';
import { PARTES, partesValidas, resumoModelo, salvarModeloDoAmbiente, aplicarModelo, copiarDoAmbiente } from './modelo.js';
import { lerDistribuicao, salvarDistribuicao, MODOS } from './distribuicao.js';
import { transferirLead, historicoAnterior } from './transferencia.js';
import { arquivarAmbienteDoUsuario, reativarAmbienteDoUsuario } from './arquivo.js';

const rota = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof ErroHttp || err?.status) return res.status(err.status || 400).json({ erro: err.message });
    throw err;
  }
};

const existe = (id) => {
  const a = dadosDoAmbiente(id);
  if (!a) throw new ErroHttp(404, 'Ambiente não encontrado');
  return a;
};

// Gerente: só mexe nos ambientes de funcionários que ele mesmo pode abrir (e só dá as permissões que tem)
function gerentePodeNoAmbiente(user, ambienteId) {
  if (ehAdm(user)) return true;
  const a = dadosDoAmbiente(ambienteId);
  if (!a) return false;
  const dono = a.user_id ? get('SELECT role, cargo FROM users WHERE id = ?', [a.user_id]) : null;
  if (dono && cargoDe(dono) !== 'funcionario' && a.user_id !== user.id) return false;
  return Boolean(permissoesNoAmbiente(user, ambienteId));
}

// Pode configurar este ambiente (modelo, cópia)? ADM ou quem tem "configurar" nele
function podeConfigurar(user, ambienteId) {
  return ehAdm(user) || Boolean(permissoesNoAmbiente(user, ambienteId)?.configurar);
}

function painelAdmin(user) {
  const adm = ehAdm(user);
  const ambientes = listarAmbientes({ incluirArquivados: adm }).filter((a) => adm || gerentePodeNoAmbiente(user, a.id));
  const ids = new Set(ambientes.map((a) => a.id));
  const pessoas = all('SELECT id, name, email, role, cargo, active, photo_at AS foto FROM users ORDER BY active DESC, name')
    .map((u) => ({ ...u, cargo: cargoDe(u), active: Boolean(u.active), ambiente_id: ambienteDoUsuario(u.id) }));
  const acessos = all(`SELECT a.ambiente_id, a.user_id, a.permissoes, a.concedido_em, u.name AS concedido_por
                         FROM ambiente_acessos a LEFT JOIN users u ON u.id = a.concedido_por`)
    .filter((x) => ids.has(x.ambiente_id))
    .map((x) => ({ ...x, permissoes: lerJson(x.permissoes, {}) || {} }));
  const numeros = semAmbiente(() => all('SELECT id, name, phone, ambiente_id, ia_atende, rodizio FROM wa_instances ORDER BY id'))
    .map((n) => ({
      ...n, ia_atende: Boolean(n.ia_atende), rodizio: Boolean(n.rodizio), ambiente_id: n.ambiente_id || ambientePrincipal(),
      dono: nomeDoAmbiente(n.ambiente_id || ambientePrincipal()),
      acessos: all('SELECT ambiente_id FROM ambiente_numeros WHERE instance_id = ?', [n.id]).map((r) => r.ambiente_id),
    }))
    .filter((n) => adm || ids.has(n.ambiente_id));
  const perfis = adm ? semAmbiente(() => all('SELECT id, username, nome, ativo, ambiente_id, alice_ativa FROM ig_perfis ORDER BY id'))
    .map((p) => ({
      ...p, ativo: Boolean(p.ativo), alice_ativa: Boolean(p.alice_ativa), ambiente_id: p.ambiente_id || ambientePrincipal(),
      dono: nomeDoAmbiente(p.ambiente_id || ambientePrincipal()),
      acessos: all('SELECT ambiente_id FROM ambiente_ig_perfis WHERE perfil_id = ?', [p.id]).map((r) => r.ambiente_id),
    })) : [];
  const resumo = (a) => ({
    ...a,
    dono_cargo: cargoDe(pessoas.find((p) => p.id === a.user_id) || {}),
    leads: semAmbiente(() => get('SELECT count(*) AS n FROM leads WHERE COALESCE(ambiente_id, ?) = ?', [ambientePrincipal(), a.id]).n),
    numeros: numerosDoAmbiente(a.id, { acesso: false }).length,
    alice_em: semAmbiente(() => all('SELECT name FROM wa_instances WHERE COALESCE(ambiente_id, ?) = ? AND ia_atende = 1', [ambientePrincipal(), a.id]).map((n) => n.name)),
    origem: get('SELECT origem FROM ambientes WHERE id = ?', [a.id])?.origem || null,
  });
  return {
    ambientes: ambientes.map(resumo),
    pessoas: adm ? pessoas : pessoas.filter((p) => p.cargo === 'funcionario' || p.id === user.id),
    acessos,
    numeros,
    perfis,
    permissoes: PERMISSOES,
    principal: ambientePrincipal(),
    pode: { tudo: adm },
  };
}

export default {
  name: 'ambientes',
  register(app) {
    // Na subida (depois das migrações e antes dos outros módulos ligarem): cada pessoa com o seu ambiente, configurações
    // antigas no ambiente principal, modelo base e colunas. Idempotente.
    try {
      prepararAmbientes();
    } catch (err) {
      console.error('[ambientes] preparação:', err.message);
    }

    const r = Router();
    r.use(exigirLogin);

    r.get('/', (req, res) => {
      res.json({
        ativo: req.ambiente?.id ?? null,
        meu: req.ambiente?.meu ?? null,
        ambientes: ambientesDoUsuario(req.user).map((a) => ({ id: a.id, nome: a.nome, meu: a.meu, principal: a.principal, arquivado: a.arquivado })),
      });
    });

    // Para onde dá para transferir um lead: qualquer ambiente ativo (menos o atual)
    r.get('/destinos', (req, res) => {
      res.json({ ambientes: listarAmbientes().filter((a) => a.id !== req.ambiente?.id).map((a) => ({ id: a.id, nome: a.nome })) });
    });

    r.post('/transferir-lead', exigirPermissao('leads_editar'), rota(async (req, res) => {
      const leadId = idValido(req.body?.lead_id);
      const destino = idValido(req.body?.destino_id);
      if (!leadId || !destino) throw new ErroHttp(400, 'Escolha o lead e o ambiente de destino');
      res.json(await transferirLead({ leadId, destinoId: destino, userId: req.user.id, primeiroContato: Boolean(req.body?.primeiro_contato) }));
    }));

    // ---------------------------------------------------------------- Administração
    r.get('/admin', exigirGestor, (req, res) => res.json(painelAdmin(req.user)));

    r.put('/:id/acessos/:userId', exigirGestor, rota((req, res) => {
      const amb = idValido(req.params.id);
      const alvoId = idValido(req.params.userId);
      const a = existe(amb);
      const alvo = get('SELECT id, role, cargo, active FROM users WHERE id = ?', [alvoId]);
      if (!alvo) throw new ErroHttp(404, 'Pessoa não encontrada');
      if (a.user_id === alvoId) throw new ErroHttp(400, 'Este é o ambiente da própria pessoa');
      if (alvo.role === 'admin') throw new ErroHttp(400, 'ADM já acessa todos os ambientes');
      if (!ehAdm(req.user)) {
        if (!gerentePodeNoAmbiente(req.user, amb)) throw new ErroHttp(403, 'Você não pode liberar acesso a este ambiente');
        if (cargoDe(alvo) !== 'funcionario') throw new ErroHttp(403, 'Gerente só libera acesso para funcionários');
      }
      let permissoes = validarPermissoes(req.body?.permissoes);
      if (!ehAdm(req.user)) {
        const minhas = permissoesNoAmbiente(req.user, amb) || resolverPermissoes(req.user);
        permissoes = Object.fromEntries(Object.entries(permissoes).map(([k, v]) => [k, Boolean(v && minhas[k])]));
      }
      run(`INSERT INTO ambiente_acessos (ambiente_id, user_id, permissoes, concedido_por) VALUES (?, ?, ?, ?)
           ON CONFLICT (ambiente_id, user_id) DO UPDATE SET permissoes = excluded.permissoes, concedido_por = excluded.concedido_por,
                                                           concedido_em = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
      [amb, alvoId, JSON.stringify(permissoes), req.user.id]);
      recarregarAmbientes();
      auditar({ userId: req.user.id, ambienteId: amb, acao: 'acesso_liberado', detalhe: { usuario: alvoId, permissoes } });
      emitir('ambientes', { acessos: true, ambiente_id: null });
      res.json({ ok: true });
    }));

    r.delete('/:id/acessos/:userId', exigirGestor, rota((req, res) => {
      const amb = idValido(req.params.id);
      const alvoId = idValido(req.params.userId);
      existe(amb);
      if (!ehAdm(req.user)) {
        const alvo = get('SELECT role, cargo FROM users WHERE id = ?', [alvoId]);
        if (!gerentePodeNoAmbiente(req.user, amb) || cargoDe(alvo || {}) !== 'funcionario') throw new ErroHttp(403, 'Você não pode tirar este acesso');
      }
      run('DELETE FROM ambiente_acessos WHERE ambiente_id = ? AND user_id = ?', [amb, alvoId]);
      recarregarAmbientes();
      auditar({ userId: req.user.id, ambienteId: amb, acao: 'acesso_removido', detalhe: { usuario: alvoId } });
      emitir('ambientes', { acessos: true, ambiente_id: null });
      res.json({ ok: true });
    }));

    // Dono do número, Alice e rodízio (regra de ouro: um número tem UM dono; só a Alice do dono atende nele)
    r.patch('/numeros/:id', exigirAdmin, rota((req, res) => {
      const id = idValido(req.params.id);
      const n = semAmbiente(() => get('SELECT id, name, ambiente_id FROM wa_instances WHERE id = ?', [id]));
      if (!n) throw new ErroHttp(404, 'Número não encontrado');
      const mudou = {};
      tx(() => {
        if (req.body?.ambiente_id !== undefined) {
          const novo = idValido(req.body.ambiente_id);
          const a = existe(novo);
          if (a.arquivado_em) throw new ErroHttp(400, 'Esse ambiente está arquivado');
          if (novo !== (n.ambiente_id || ambientePrincipal())) {
            // Novo dono: a Alice fica desligada até o novo dono ligar; quem era dono perde o acesso (pode ser liberado de novo)
            run('UPDATE wa_instances SET ambiente_id = ?, ia_atende = 0 WHERE id = ?', [novo, id]);
            run('DELETE FROM ambiente_numeros WHERE instance_id = ? AND ambiente_id = ?', [id, novo]);
            run(`UPDATE ia_conversas SET status = 'pausada', motivo = 'O número mudou de ambiente', proxima_em = NULL
                  WHERE status IN ('ativa', 'erro', 'aguardando_humano') AND instance_id = ?`, [id]);
            mudou.ambiente_id = novo;
          }
        }
        for (const campo of ['ia_atende', 'rodizio']) {
          if (req.body?.[campo] === undefined) continue;
          run(`UPDATE wa_instances SET ${campo} = ? WHERE id = ?`, [req.body[campo] ? 1 : 0, id]);
          mudou[campo] = Boolean(req.body[campo]);
        }
      });
      if (!Object.keys(mudou).length) throw new ErroHttp(400, 'Nada para alterar');
      recarregarAmbientes();
      auditar({ userId: req.user.id, ambienteId: mudou.ambiente_id || n.ambiente_id, acao: 'numero_alterado', detalhe: { numero_id: id, nome: n.name, ...mudou } });
      emitir('whatsapp', { numeros: true, ambiente_id: null });
      res.json({ ok: true });
    }));

    r.put('/numeros/:id/acessos', exigirAdmin, rota((req, res) => {
      const id = idValido(req.params.id);
      const n = semAmbiente(() => get('SELECT id, ambiente_id FROM wa_instances WHERE id = ?', [id]));
      if (!n) throw new ErroHttp(404, 'Número não encontrado');
      const dono = n.ambiente_id || ambientePrincipal();
      const lista = [...new Set((Array.isArray(req.body?.ambientes) ? req.body.ambientes : []).map(idValido).filter(Boolean))]
        .filter((a) => a !== dono && dadosDoAmbiente(a));
      tx(() => {
        run('DELETE FROM ambiente_numeros WHERE instance_id = ?', [id]);
        for (const a of lista) run('INSERT INTO ambiente_numeros (ambiente_id, instance_id, concedido_por) VALUES (?, ?, ?)', [a, id, req.user.id]);
      });
      recarregarAmbientes();
      auditar({ userId: req.user.id, ambienteId: dono, acao: 'numero_compartilhado', detalhe: { numero_id: id, ambientes: lista } });
      emitir('whatsapp', { numeros: true, ambiente_id: null });
      res.json({ ok: true, ambientes: lista });
    }));

    r.patch('/ig-perfis/:id', exigirAdmin, rota((req, res) => {
      const id = idValido(req.params.id);
      const p = semAmbiente(() => get('SELECT id, username, ambiente_id FROM ig_perfis WHERE id = ?', [id]));
      if (!p) throw new ErroHttp(404, 'Perfil não encontrado');
      const novo = idValido(req.body?.ambiente_id);
      const a = existe(novo);
      if (a.arquivado_em) throw new ErroHttp(400, 'Esse ambiente está arquivado');
      tx(() => {
        run('UPDATE ig_perfis SET ambiente_id = ? WHERE id = ?', [novo, id]);
        run('DELETE FROM ambiente_ig_perfis WHERE perfil_id = ? AND ambiente_id = ?', [id, novo]);
      });
      recarregarAmbientes();
      auditar({ userId: req.user.id, ambienteId: novo, acao: 'perfil_ig_alterado', detalhe: { perfil_id: id, username: p.username, de: p.ambiente_id } });
      emitir('instagram', { perfis: true, ambiente_id: null });
      res.json({ ok: true });
    }));

    r.put('/ig-perfis/:id/acessos', exigirAdmin, rota((req, res) => {
      const id = idValido(req.params.id);
      const p = semAmbiente(() => get('SELECT id, ambiente_id FROM ig_perfis WHERE id = ?', [id]));
      if (!p) throw new ErroHttp(404, 'Perfil não encontrado');
      const dono = p.ambiente_id || ambientePrincipal();
      const lista = [...new Set((Array.isArray(req.body?.ambientes) ? req.body.ambientes : []).map(idValido).filter(Boolean))]
        .filter((a) => a !== dono && dadosDoAmbiente(a));
      tx(() => {
        run('DELETE FROM ambiente_ig_perfis WHERE perfil_id = ?', [id]);
        for (const a of lista) run('INSERT INTO ambiente_ig_perfis (ambiente_id, perfil_id, concedido_por) VALUES (?, ?, ?)', [a, id, req.user.id]);
      });
      recarregarAmbientes();
      auditar({ userId: req.user.id, ambienteId: dono, acao: 'perfil_ig_compartilhado', detalhe: { perfil_id: id, ambientes: lista } });
      emitir('instagram', { perfis: true, ambiente_id: null });
      res.json({ ok: true, ambientes: lista });
    }));

    // Distribuição dos leads do formulário (a empresa toda: só ADM)
    r.get('/distribuicao', exigirAdmin, (req, res) => {
      const numeros = semAmbiente(() => all('SELECT id, name, phone, ambiente_id, rodizio FROM wa_instances ORDER BY id'))
        .map((n) => ({ ...n, rodizio: Boolean(n.rodizio), ambiente: nomeDoAmbiente(n.ambiente_id || ambientePrincipal()) }));
      res.json({ distribuicao: lerDistribuicao(), modos: MODOS, numeros });
    });
    r.put('/distribuicao', exigirAdmin, rota((req, res) => {
      const d = salvarDistribuicao(req.body || {});
      auditar({ userId: req.user.id, acao: 'distribuicao_alterada', detalhe: { modo: d.modo, numero_id: d.numero_id, reserva: d.reserva, espera_min: d.espera_min } });
      res.json({ distribuicao: d });
    }));

    // Modelo base e cópia entre ambientes
    r.get('/modelo', (req, res) => res.json({ modelo: resumoModelo(), partes: PARTES }));
    r.post('/modelo/salvar', exigirAdmin, rota((req, res) => {
      const amb = idValido(req.body?.ambiente_id) || req.ambiente?.id;
      existe(amb);
      res.json({ modelo: salvarModeloDoAmbiente(amb, req.user.id) });
    }));
    r.post('/:id/aplicar-modelo', rota((req, res) => {
      const amb = idValido(req.params.id);
      existe(amb);
      if (!podeConfigurar(req.user, amb)) throw new ErroHttp(403, 'Você não pode configurar este ambiente');
      res.json({ feito: aplicarModelo(amb, partesValidas(req.body?.partes), { userId: req.user.id }) });
    }));
    r.post('/:id/copiar-de', rota((req, res) => {
      const amb = idValido(req.params.id);
      const origem = idValido(req.body?.origem_id);
      existe(amb);
      existe(origem);
      if (!podeConfigurar(req.user, amb)) throw new ErroHttp(403, 'Você não pode configurar este ambiente');
      if (!ehAdm(req.user) && !permissoesNoAmbiente(req.user, origem)) throw new ErroHttp(403, 'Você não tem acesso ao ambiente de origem');
      res.json({ feito: copiarDoAmbiente(origem, amb, partesValidas(req.body?.partes), { userId: req.user.id }) });
    }));

    r.post('/:id/arquivar', exigirAdmin, rota(async (req, res) => {
      const a = existe(idValido(req.params.id));
      if (!a.user_id) throw new ErroHttp(400, 'Ambiente sem dono');
      if (a.id === ambientePrincipal()) throw new ErroHttp(400, 'O ambiente principal não pode ser arquivado');
      res.json(await arquivarAmbienteDoUsuario(a.user_id, { porUserId: req.user.id, transferirPara: idValido(req.body?.transferir_leads_para) }));
    }));
    r.post('/:id/reativar', exigirAdmin, rota((req, res) => {
      const a = existe(idValido(req.params.id));
      res.json(reativarAmbienteDoUsuario(a.user_id, { porUserId: req.user.id }));
    }));

    r.get('/auditoria', exigirAdmin, (req, res) => {
      const amb = idValido(req.query.ambiente);
      const limite = Math.min(500, Math.max(1, Number(req.query.limite) || 200));
      const linhas = all(
        `SELECT x.id, x.acao, x.detalhe, x.criado_em, x.ambiente_id, u.name AS usuario
           FROM ambiente_auditoria x LEFT JOIN users u ON u.id = x.user_id
          ${amb ? 'WHERE x.ambiente_id = ?' : ''} ORDER BY x.id DESC LIMIT ?`,
        amb ? [amb, limite] : [limite]
      ).map((l) => ({ ...l, ambiente: nomeDoAmbiente(l.ambiente_id), detalhe: lerJson(l.detalhe, l.detalhe) }));
      res.json({ registros: linhas });
    });

    r.get('/relatorio', exigirAdmin, (req, res) => res.json({ relatorio: lerEstado('ambientes').relatorio || null }));

    app.use('/api/ambientes', r);

    // Histórico anterior do lead (por números que este ambiente não usa): só leitura
    app.get('/api/leads/:id/historico-anterior', exigirLogin, exigirPermissao('whatsapp', 'kanban'), rota((req, res) => {
      const id = idValido(req.params.id);
      if (!id) throw new ErroHttp(400, 'ID inválido');
      res.json({ numeros: historicoAnterior(id) });
    }));
  },
};
