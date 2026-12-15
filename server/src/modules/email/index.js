// Administração → E-mail do CRM (só ADM): por qual caixa saem os códigos de senha e os avisos de segurança.
//   GET    /api/email         configuração (sem a senha)
//   PUT    /api/email         salva, depois de conferir que o login funciona
//   DELETE /api/email         apaga a configuração da tela
//   POST   /api/email/teste   manda um e-mail de teste para quem está logado
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { exigirLogin, exigirAdmin } from '../auth/middleware.js';
import { auditar } from '../../ambiente.js';
import { criarRota } from '../../util.js';
import { configParaTela, salvarConfig, removerConfig, enviarEmail } from './envio.js';
import { emailTeste } from './mensagens.js';

const rota = criarRota('email');
const limite = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  keyGenerator: (req) => `email:${req.user.id}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { erro: 'Muitos testes seguidos. Aguarde alguns minutos.' },
});

export default {
  name: 'email',
  register(app) {
    const r = Router();
    r.use(exigirLogin, exigirAdmin);
    r.get('/', rota((req, res) => res.json({ config: configParaTela() })));
    r.put('/', limite, rota(async (req, res) => {
      const config = await salvarConfig(req.body);
      auditar({ userId: req.user.id, acao: 'email_configurado', detalhe: { host: config.host, usuario: config.usuario } });
      res.json({ config });
    }));
    r.delete('/', rota((req, res) => {
      const config = removerConfig();
      auditar({ userId: req.user.id, acao: 'email_removido' });
      res.json({ config });
    }));
    r.post('/teste', limite, rota(async (req, res) => {
      await enviarEmail({ para: req.user.email, ...emailTeste(req.user.name) });
      res.json({ ok: true, para: req.user.email, config: configParaTela() });
    }));
    app.use('/api/email', r);
  },
};
