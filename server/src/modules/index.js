// Lista de módulos ativos. Para adicionar uma integração nova (ex.: Trello):
// crie a pasta em src/modules/<nome>/index.js exportando { name, register(app), start?(), stop?() }
// e acrescente aqui. start() roda depois que o servidor liga; stop() antes de desligar.
import auth from './auth/index.js';
import email from './email/index.js';
import users from './users/index.js';
import stages from './stages/index.js';
import leads from './leads/index.js';
import followup from './followup/index.js';
import yayforms from './yayforms/index.js';
import calendly from './calendly/index.js';
import agenda from './agenda/index.js';
import whatsapp from './whatsapp/index.js';
import estatisticas from './estatisticas/index.js';
import disparos from './disparos/index.js';
import sistema from './sistema/index.js';
import ia from './ia/index.js';
import organizador from './organizador/index.js';
import agente from './agente/index.js';
import instagram from './instagram/index.js';
import reunioes from './reunioes/index.js';
import notificacoes from './notificacoes/index.js';
import logs from './logs/index.js';
import grupos from './grupos/index.js';
import ambientes from './ambientes/index.js';

// ambientes vem logo depois dos logs: prepara os ambientes (configurações antigas → ambiente principal) antes de os
// outros módulos lerem configuração ou ligarem os relógios.
// logs vem primeiro: ao ligar, ele registra como terminou a execução anterior antes dos outros módulos começarem
export const modulos = [logs, ambientes, auth, email, users, stages, leads, followup, yayforms, calendly, agenda, whatsapp, grupos, instagram, disparos, estatisticas, ia, organizador, agente, reunioes, notificacoes, sistema];
