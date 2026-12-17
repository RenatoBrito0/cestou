import 'dotenv/config';
import cron from 'node-cron';
import { rodarColeta, type ModoColeta } from './coletor.js';
import { pool } from './db.js';

const HORARIO = process.env.CRON_HORARIO ?? '0 6,12,18 * * *'; // 06h, 12h e 18h, como no GitHub Actions
// --reconferir: só o preço dos produtos que já estão no banco (sem refazer a busca)
const MODO: ModoColeta = process.argv.includes('--reconferir') ? 'reconferir' : 'completa';
// ALVO=atacadaobr14: só esse seller (o GitHub Actions roda um job por seller). Vazio: todos.
const ALVO = process.env.ALVO?.trim() || null;

if (process.argv.includes('--agora')) {
  // npm run coletar: roda uma vez e sai (bom para teste e para cron externo)
  rodarColeta(MODO, ALVO)
    .then(async (resumos) => {
      await pool.end();
      // Código de saída 1 se alguma loja falhou ou foi bloqueada: o GitHub Actions mostra a execução em vermelho
      if (resumos.some((r) => r.status === 'falhou' || r.status === 'bloqueado')) process.exitCode = 1;
    })
    .catch(async (e) => {
      console.error('[robô] falha geral', e);
      await pool.end();
      process.exit(1);
    });
} else {
  cron.schedule(
    HORARIO,
    () => {
      rodarColeta(MODO).catch((e) => console.error('[robô] falha geral', e));
    },
    { timezone: 'America/Sao_Paulo' },
  );
  console.log(`[robô] agendado: "${HORARIO}" (horário de Brasília). Ctrl+C para sair.`);
}
