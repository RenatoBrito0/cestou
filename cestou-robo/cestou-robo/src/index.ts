import 'dotenv/config';
import cron from 'node-cron';
import { rodarColeta } from './coletor.js';
import { pool } from './db.js';

const HORARIO = process.env.CRON_HORARIO ?? '0 6 * * *'; // todo dia às 06:00

if (process.argv.includes('--agora')) {
  // npm run coletar: roda uma vez e sai (bom para teste e para cron externo)
  rodarColeta()
    .then(() => pool.end())
    .catch(async (e) => {
      console.error('[robô] falha geral', e);
      await pool.end();
      process.exit(1);
    });
} else {
  cron.schedule(
    HORARIO,
    () => {
      rodarColeta().catch((e) => console.error('[robô] falha geral', e));
    },
    { timezone: 'America/Sao_Paulo' },
  );
  console.log(`[robô] agendado: "${HORARIO}" (horário de Brasília). Ctrl+C para sair.`);
}
