// Módulo Calendly: sincroniza as reuniões a cada CALENDLY_INTERVALO_MIN minutos (padrão 5).
// Não precisa de endereço público nem de plano pago: o CRM consulta a API com o token pessoal.
import { all, get } from '../../db.js';
import { config } from '../../config.js';
import { exigirLogin, exigirPermissao, TELAS_COM_LEADS, exigirConfigAmbiente as exigirAdmin } from '../auth/middleware.js';
import { paraCadaAmbiente, estadoPorAmbiente } from '../../ambiente.js';
import { idValido } from '../../util.js';
import { unirDuplicadosAntigos } from './duplicados.js';
import { sincronizarCalendly } from './sincronizar.js';
import { lembreteSeguradoPelaConversa } from '../ia/lembretes.js';
import { tokenCalendly, conectarComToken, removerToken, montarStatus } from './token.js';

let timer = null;

export default {
  name: 'calendly',
  register(app) {
    try {
      unirDuplicadosAntigos();
    } catch (err) {
      console.error('[calendly] não consegui unir os cartões duplicados antigos:', err.message);
    }
    app.get('/api/calendly/status', exigirLogin, exigirAdmin, (req, res) => {
      res.json(montarStatus());
    });

    // Cola o token pelo CRM: confere com o Calendly, guarda só no servidor e já começa a sincronizar
    app.post('/api/calendly/token', exigirLogin, exigirAdmin, async (req, res) => {
      try {
        const conta = await conectarComToken(req.body?.token);
        sincronizarCalendly().catch(() => {});
        res.json({ ok: true, conta });
      } catch (err) {
        res.status(err.status === 400 || err.status === 502 ? err.status : 500).json({ erro: err.message });
      }
    });

    app.delete('/api/calendly/token', exigirLogin, exigirAdmin, (req, res) => {
      removerToken();
      res.json({ ok: true });
    });

    app.post('/api/calendly/sincronizar', exigirLogin, exigirAdmin, async (req, res) => {
      if (!tokenCalendly()) return res.status(400).json({ erro: 'Conecte o Calendly primeiro: cole o token em Equipe e integrações.' });
      try {
        // { dias } opcional: "buscar reuniões antigas" (até 365 dias para trás)
        res.json({ ok: true, resumo: await sincronizarCalendly({ dias: req.body?.dias }) });
      } catch (err) {
        res.status(502).json({ erro: err.message });
      }
    });

    app.get('/api/leads/:id/reunioes', exigirLogin, exigirPermissao(...TELAS_COM_LEADS), (req, res) => {
      const id = idValido(req.params.id);
      res.json({
        reunioes: all(
          `SELECT uri, event_name, start_time, end_time, status, join_url, booked_at, no_show FROM calendly_events
            WHERE lead_id = ? AND lead_id IN (SELECT id FROM leads WHERE amb_ok(ambiente_id)) ORDER BY start_time DESC LIMIT 20`,
          [id]
        ).map((r) => ({
          ...r,
          // Lembrete da Alice que não saiu porque a conversa não parou (só interessa antes da reunião)
          lembrete_segurado: r.status === 'active' && !r.no_show && Date.parse(r.start_time) > Date.now() ? lembreteSeguradoPelaConversa(r.uri, r.start_time) : null,
        })),
      });
    });
  },

  start() {
    // O token pode ser colado na tela depois que o CRM já está ligado: o relógio roda sempre e só trabalha com token
    // Roda a cada CALENDLY_INTERVALO_MIN; enquanto a IA estiver segurando a 1ª mensagem de algum lead do formulário
    // (esperando ele agendar), olha a cada minuto para a reunião aparecer no CRM o quanto antes.
    // Cada ambiente sincroniza o Calendly dele (o token é de cada um)
    const ULTIMA_VOLTA = estadoPorAmbiente(0);
    const iaEsperandoAgendamento = () => {
      try {
        return Boolean(get("SELECT 1 AS ok FROM ia_conversas WHERE status = 'ativa' AND espera_formulario_ate > ? AND amb_ok(ambiente_id) LIMIT 1", [new Date().toISOString()]));
      } catch {
        return false;
      }
    };
    const rodar = (forcar = false) => paraCadaAmbiente(() => {
      if (!tokenCalendly()) return;
      const venceu = Date.now() - ULTIMA_VOLTA.get() >= config.calendly.intervaloMin * 60 * 1000 - 5000;
      if (!forcar && !venceu && !iaEsperandoAgendamento()) return;
      ULTIMA_VOLTA.set(Date.now());
      sincronizarCalendly().catch(() => {});
    }).catch(() => {});
    setTimeout(() => rodar(true), 5000).unref();
    timer = setInterval(() => rodar(), 60 * 1000);
    timer.unref();
    console.log(tokenCalendly()
      ? `[calendly] sincronizando a cada ${config.calendly.intervaloMin} min`
      : '[calendly] sem token — cole o token em Equipe e integrações para ligar');
  },

  stop() {
    if (timer) clearInterval(timer);
  },
};
