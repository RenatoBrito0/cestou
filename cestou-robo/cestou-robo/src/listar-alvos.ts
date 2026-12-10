// Lista os alvos ativos (config ativa + loja ativa) como JSON, para a matrix do GitHub Actions:
//   npm run -s listar-alvos   ->   ["atacadaobr14","atacadaobr295",...]
// Só o JSON vai para a saída padrão (o workflow lê direto). Nada de segredo aqui: só os ids dos sellers.
import 'dotenv/config';
import { carregarAlvos, pool } from './db.js';

try {
  const alvos = await carregarAlvos();
  console.log(JSON.stringify([...new Set(alvos.map((a) => a.idExternoLoja))]));
} finally {
  await pool.end();
}
