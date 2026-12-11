// Edge Function ler-nfce: recebe { link } (página detalhada da SEFAZ-DF com token) ou { texto } (nota colada)
// e devolve o resumo de cestou_registrar_nfce. Sem console.log: nada da nota vai para o log.
import { processar, registrarPeloPostgrest } from './ler.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const responder = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });

const registrar = registrarPeloPostgrest(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return responder(405, { erro: 'Use POST.' });
  let pedido;
  try {
    pedido = await req.json();
  } catch {
    return responder(400, { erro: 'Pedido inválido.' });
  }
  if (!pedido || typeof pedido !== 'object') return responder(400, { erro: 'Pedido inválido.' });
  const [status, corpo] = await processar(pedido, fetch, registrar);
  return responder(status, corpo);
});
