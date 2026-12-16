// Módulo de equipe: listar, criar e editar usuários
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { get, all, run } from '../../db.js';
import { exigirLogin, exigirGestor } from '../auth/middleware.js';
import {
  resolverPermissoes, validarPermissoes, PERMISSOES, CARGOS, cargoDe, ehAdm, garantirAmbienteDoUsuario,
} from '../auth/permissoes.js';
import { ambienteDoUsuario, recarregarAmbientes, auditar, nomeDoAmbiente } from '../../ambiente.js';
import { arquivarAmbienteDoUsuario, reativarAmbienteDoUsuario, leadsAbertosDoUsuario } from '../ambientes/arquivo.js';
import { normalizarEmail, texto, idValido } from '../../util.js';
import { salvarFoto, removerFoto, arquivoDaFoto, lerImagem } from './foto.js';
import { encerrarSessoesDoUsuario } from '../../sessoes.js';
import { conferirSenhaNova, conferirSenhaAtual, limiteConfirmar } from '../auth/senha.js';
import { encerrarPedidosDoUsuario } from '../auth/recuperacao.js';
import { temDoisFatores, desligar as desligarDoisFatores } from '../auth/doisFatores.js';
import { avisarConta } from '../auth/avisos.js';

// foto = versão da foto (data em que mudou) ou null; a imagem vem de /api/users/:id/foto?v=<foto>
// cargo: adm (role admin, acesso total) | gerente (gestão da equipe, acessos dados pelos ADMs) | funcionario
const CAMPOS = 'id, name, email, role, cargo, criado_por, active, last_login_at, created_at, photo_at AS foto, permissoes';
// permissoes = efetivas (o que a pessoa pode usar agora); permissoes_salvas = o que o administrador marcou
const mapear = (u) => {
  if (!u) return null;
  const { permissoes, ...resto } = u;
  let salvas = {};
  try { salvas = JSON.parse(permissoes || '{}') || {}; } catch { /* vazio */ }
  const ambiente = ambienteDoUsuario(u.id);
  return { ...resto, cargo: cargoDe(u), active: Boolean(u.active), permissoes: resolverPermissoes(u), permissoes_salvas: salvas, ambiente_id: ambiente, ambiente_nome: ambiente ? nomeDoAmbiente(ambiente) : null, dois_fatores: temDoisFatores(u.id) };
};

// Cargo pedido pela tela (aceita o "role" antigo: admin/member)
function cargoPedido(body) {
  if (CARGOS.includes(body?.cargo)) return body.cargo;
  if (body?.role === 'admin') return 'adm';
  if (body?.role === 'member') return 'funcionario';
  return null;
}
const roleDoCargo = (cargo) => (cargo === 'adm' ? 'admin' : 'member');
const admsAtivos = (excetoId = 0) => get("SELECT count(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?", [excetoId]).n;

// Gerente só dá o que ele mesmo tem: o que ele não pode, o funcionário também não
function limitarAoGerente(req, permissoes) {
  if (ehAdm(req.user)) return permissoes;
  const minhas = resolverPermissoes(req.user);
  return Object.fromEntries(Object.entries(permissoes).map(([k, v]) => [k, Boolean(v && minhas[k])]));
}

// Gerente mexe só em funcionários (nunca em ADM ou outro gerente)
function podeGerenciar(req, alvo) {
  if (ehAdm(req.user)) return true;
  return cargoDe(alvo) === 'funcionario';
}
const buscar = (id) => mapear(get(`SELECT ${CAMPOS} FROM users WHERE id = ?`, [id]));

export default {
  name: 'users',
  register(app) {
    const r = Router();
    r.use(exigirLogin);

    r.get('/', (req, res) => {
      const lista = all(`SELECT ${CAMPOS} FROM users ORDER BY active DESC, name`).map(mapear);
      // ADM e gerente veem tudo de quem gerenciam (gerente: só os funcionários). Os outros recebem o que as telas usam (nome e
      // foto dos cartões): o e-mail é o login da pessoa, e quem tem dois fatores ou quando entrou não é da conta dos colegas
      const daEquipe = ({ id, name, cargo, role, active, foto, ambiente_id, ambiente_nome }) => ({ id, name, cargo, role, active, foto, ambiente_id, ambiente_nome });
      const gestor = ehAdm(req.user) || req.user.cargo === 'gerente';
      res.json({
        users: lista.map((u) => (gestor && (ehAdm(req.user) || u.cargo === 'funcionario') ? u : daEquipe(u))),
        cargos: CARGOS,
      });
    });

    // Lista das permissões que existem (telas e funções), para a tela de permissões
    r.get('/permissoes', exigirGestor, (req, res) => res.json({ permissoes: PERMISSOES }));

    // Pessoa nova: ganha o próprio ambiente (vazio, com as colunas do modelo base). Gerente cria só funcionário, com no
    // máximo as permissões que ele tem, e ganha acesso ao ambiente do funcionário que criou.
    r.post('/', exigirGestor, async (req, res) => {
      const name = texto(req.body?.name, 120);
      const email = normalizarEmail(req.body?.email);
      const cargo = cargoPedido(req.body) || 'funcionario';
      if (!ehAdm(req.user) && cargo !== 'funcionario') return res.status(403).json({ erro: 'Gerente só cadastra funcionários' });
      const role = roleDoCargo(cargo);
      const permissoes = JSON.stringify(limitarAoGerente(req, validarPermissoes(req.body?.permissoes)));
      if (!name || !email) return res.status(400).json({ erro: 'Nome e e-mail válidos são obrigatórios' });
      const senha = conferirSenhaNova(req.body?.senha, email);
      // Foto opcional já no cadastro: confere antes de criar, para não sobrar usuário pela metade
      if (req.body?.foto) lerImagem(req.body.foto);
      if (get('SELECT 1 FROM users WHERE lower(email) = ?', [email])) {
        return res.status(409).json({ erro: 'Já existe um usuário com esse e-mail' });
      }
      const hash = await bcrypt.hash(senha, 12);
      const { lastInsertRowid } = run('INSERT INTO users (name, email, password_hash, role, cargo, permissoes, criado_por) VALUES (?, ?, ?, ?, ?, ?, ?)', [name, email, hash, role, cargo, permissoes, req.user.id]);
      const id = Number(lastInsertRowid);
      if (req.body?.foto) salvarFoto(id, req.body.foto);
      const ambiente = garantirAmbienteDoUsuario({ id, name });
      if (ambiente && !ehAdm(req.user)) {
        run(`INSERT INTO ambiente_acessos (ambiente_id, user_id, permissoes, concedido_por) VALUES (?, ?, ?, ?)
             ON CONFLICT (ambiente_id, user_id) DO NOTHING`, [ambiente, req.user.id, JSON.stringify(resolverPermissoes(req.user)), req.user.id]);
        recarregarAmbientes();
      }
      auditar({ userId: req.user.id, ambienteId: ambiente, acao: 'usuario_criado', detalhe: { usuario: id, cargo } });
      res.status(201).json({ user: buscar(id) });
    });

    // Foto da pessoa (qualquer um da equipe vê; é a que aparece no cartão do kanban)
    r.get('/:id/foto', (req, res) => {
      const arq = arquivoDaFoto(idValido(req.params.id));
      if (!arq) return res.status(404).json({ erro: 'Sem foto' });
      res.setHeader('Content-Type', arq.mime);
      res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(arq.caminho);
    });

    // Trocar/remover a foto: o administrador muda a de qualquer pessoa; cada um muda a própria
    const podeMudarFoto = (req, res, next) => {
      const id = idValido(req.params.id);
      if (!id) return res.status(400).json({ erro: 'ID inválido' });
      if (!ehAdm(req.user) && req.user.id !== id) return res.status(403).json({ erro: 'Você só pode mudar a sua própria foto' });
      req.alvoId = id;
      next();
    };
    r.put('/:id/foto', podeMudarFoto, (req, res) => {
      salvarFoto(req.alvoId, req.body?.foto);
      res.json({ user: buscar(req.alvoId) });
    });
    r.delete('/:id/foto', podeMudarFoto, (req, res) => {
      removerFoto(req.alvoId);
      res.json({ user: buscar(req.alvoId) });
    });

    const seConfirmaSenha = (req, res, next) => (req.body?.senha_atual !== undefined ? limiteConfirmar(req, res, next) : next());
    r.patch('/:id', exigirGestor, seConfirmaSenha, async (req, res) => {
      const id = idValido(req.params.id);
      if (!id) return res.status(400).json({ erro: 'ID inválido' });
      const alvo = get('SELECT id, email, role, cargo, active FROM users WHERE id = ?', [id]);
      if (!alvo) return res.status(404).json({ erro: 'Usuário não encontrado' });
      if (!podeGerenciar(req, alvo)) return res.status(403).json({ erro: 'Gerente só altera funcionários' });

      const sets = [];
      const vals = [];
      const add = (col, val) => { sets.push(`${col} = ?`); vals.push(val); };

      if (req.body?.name !== undefined) {
        const name = texto(req.body.name, 120);
        if (!name) return res.status(400).json({ erro: 'Nome inválido' });
        add('name', name);
      }
      const cargo = req.body?.cargo !== undefined || req.body?.role !== undefined ? cargoPedido(req.body) : null;
      if (cargo) {
        if (id === req.user.id) return res.status(400).json({ erro: 'Você não pode mudar o seu próprio cargo' });
        if (!ehAdm(req.user)) return res.status(403).json({ erro: 'Só um ADM muda o cargo' });
        // Os dois ADMs têm o mesmo poder (um pode rebaixar o outro), mas o CRM nunca fica sem ADM
        if (alvo.role === 'admin' && cargo !== 'adm' && !admsAtivos(id)) return res.status(400).json({ erro: 'O CRM precisa de pelo menos um ADM' });
        add('role', roleDoCargo(cargo));
        add('cargo', cargo);
      }
      if (req.body?.active !== undefined) {
        if (id === req.user.id) return res.status(400).json({ erro: 'Você não pode desativar a si mesmo' });
        if (!req.body.active && alvo.role === 'admin' && !admsAtivos(id)) return res.status(400).json({ erro: 'O CRM precisa de pelo menos um ADM' });
        add('active', Boolean(req.body.active));
      }
      if (req.body?.permissoes !== undefined) {
        // Guarda exatamente o que foi marcado na tela (chaves desconhecidas são ignoradas); gerente só dá o que tem
        add('permissoes', JSON.stringify(limitarAoGerente(req, validarPermissoes(req.body.permissoes))));
      }
      // O e-mail é por onde chega o código de "esqueci minha senha": mudar o próprio pede a senha atual (uma sessão aberta
      // esquecida num computador não basta para desviar os códigos)
      const emailNovo = req.body?.email !== undefined ? normalizarEmail(req.body.email) : null;
      if (req.body?.email !== undefined) {
        if (!emailNovo) return res.status(400).json({ erro: 'E-mail inválido' });
        if (get('SELECT 1 FROM users WHERE lower(email) = ? AND id <> ?', [emailNovo, id])) return res.status(409).json({ erro: 'Já existe um usuário com esse e-mail' });
        if (id === req.user.id) await conferirSenhaAtual(id, req.body?.senha_atual);
        add('email', emailNovo);
      }
      if (req.body?.senha !== undefined) {
        // A própria senha só em Minha conta, que pede a atual
        if (id === req.user.id) return res.status(400).json({ erro: 'Para trocar a sua própria senha, use Minha conta → Trocar minha senha' });
        add('password_hash', await bcrypt.hash(conferirSenhaNova(req.body.senha, emailNovo || alvo.email), 12));
      }
      if (!sets.length) return res.status(400).json({ erro: 'Nada para alterar' });

      run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
      // Código de senha que já tinha saído (para o e-mail antigo, ou antes desta troca) deixa de valer
      if (emailNovo || req.body?.senha !== undefined || req.body?.active === false) encerrarPedidosDoUsuario(id);
      if (emailNovo && emailNovo !== alvo.email) {
        auditar({ userId: req.user.id, ambienteId: ambienteDoUsuario(id), acao: 'email_da_pessoa_alterado', detalhe: { usuario: id, de: alvo.email, para: emailNovo } });
        avisarConta(id, 'email_trocado', { para: alvo.email });
      }
      if (req.body?.senha !== undefined) {
        auditar({ userId: req.user.id, ambienteId: ambienteDoUsuario(id), acao: 'senha_redefinida', detalhe: { usuario: id } });
        avisarConta(id, 'senha_trocada');
      }
      // Senha trocada ou acesso desligado: as sessões abertas dessa pessoa terminam na hora
      if (req.body?.senha !== undefined || req.body?.active === false) encerrarSessoesDoUsuario(id);
      // Saiu da equipe: o ambiente dela é arquivado (nada é apagado; dá para mandar os leads em aberto para outro ambiente).
      // Voltou: o ambiente volta (a Alice fica desligada até alguém ligar).
      let arquivo = null;
      if (req.body?.active === false && alvo.active) {
        arquivo = await arquivarAmbienteDoUsuario(id, { porUserId: req.user.id, transferirPara: idValido(req.body?.transferir_leads_para) });
      } else if (req.body?.active === true && !alvo.active) {
        arquivo = reativarAmbienteDoUsuario(id, { porUserId: req.user.id });
      }
      recarregarAmbientes();
      if (cargo) auditar({ userId: req.user.id, ambienteId: ambienteDoUsuario(id), acao: 'cargo_alterado', detalhe: { usuario: id, cargo } });
      res.json({ user: buscar(id), arquivo });
    });

    // Perdeu o celular e os códigos reserva: o ADM (ou o gerente, para funcionários) remove os dois fatores; o login volta a
    // pedir só a senha. Os próprios não: em Minha conta, com senha e código.
    r.delete('/:id/2fa', exigirGestor, (req, res) => {
      const id = idValido(req.params.id);
      const alvo = id ? get('SELECT id, role, cargo FROM users WHERE id = ?', [id]) : null;
      if (!alvo) return res.status(404).json({ erro: 'Usuário não encontrado' });
      if (id === req.user.id) return res.status(400).json({ erro: 'Para desligar os seus dois fatores, use Minha conta' });
      if (!podeGerenciar(req, alvo)) return res.status(403).json({ erro: 'Gerente só altera funcionários' });
      desligarDoisFatores(id);
      auditar({ userId: req.user.id, ambienteId: ambienteDoUsuario(id), acao: '2fa_removido', detalhe: { usuario: id } });
      avisarConta(id, '2fa_desligado');
      res.json({ user: buscar(id) });
    });

    // Antes de desativar: quantos leads em aberto a pessoa tem (a tela pergunta para quem transferir)
    r.get('/:id/leads-abertos', exigirGestor, (req, res) => {
      const id = idValido(req.params.id);
      if (!id) return res.status(400).json({ erro: 'ID inválido' });
      res.json({ leads: leadsAbertosDoUsuario(id), ambiente_id: ambienteDoUsuario(id) });
    });

    app.use('/api/users', r);
  },
};
