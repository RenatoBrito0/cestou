// Núcleo da Edge Function ler-nfce, sem Deno: o mesmo código roda no Supabase, no servidor demo e nos testes.
//
// Privacidade (regra combinada): o link com token e o HTML da SEFAZ nunca são gravados nem registrados em log.
// A página só existe dentro de buscarPagina/lerNfceDetalhadaDF e é descartada assim que os itens saem dela.
// O leitor (cestou-robo/src/nfce.ts) ignora Destinatário (CPF/nome) e Cobrança (pagamento).
import { acharLinkDetalhado, ErroNfce, lerNfceDetalhadaDF, lerTextoNfce } from '../../../cestou-robo/cestou-robo/src/nfce.ts';
import type { NotaNfce } from '../../../cestou-robo/cestou-robo/src/nfce.ts';

export interface Pedido { link?: unknown; texto?: unknown; dispositivo?: unknown }
export type Buscar = (url: string, init: RequestInit) => Promise<Response>;
export type Registrar = (nota: NotaNfce, verificada: boolean, dispositivo: string | null) => Promise<unknown>;

/** Erro de banco com mensagem para a pessoa (raise exception do 012). */
export class ErroRegistro extends Error {}

const UA = 'CestouBot/0.1 (+contato@cestou.app)';
const MAX_TEXTO = 200_000;        // texto colado
const MAX_PAGINA = 5_000_000;     // a página detalhada real tem ~1 MB
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LINK_EXPIRADO = 'A SEFAZ não abriu a nota por esse link (ele vale por pouco tempo). Leia o QR Code de novo, toque em "Visualizar NFC-e Detalhada" e compartilhe com o Cestou.';

async function buscarPagina(link: string, buscar: Buscar): Promise<string> {
  let r: Response;
  try {
    r = await buscar(link, { redirect: 'manual', signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': UA, Accept: 'text/html' } });
  } catch {
    throw new ErroNfce('A SEFAZ não respondeu agora. Tente de novo em instantes.');
  }
  if (r.status !== 200) { await r.body?.cancel(); throw new ErroNfce(LINK_EXPIRADO); }
  const tamanho = Number(r.headers.get('content-length') ?? 0);
  if (tamanho > MAX_PAGINA) { await r.body?.cancel(); throw new ErroNfce('A página da nota veio grande demais.'); }
  const html = await r.text();
  if (html.length > MAX_PAGINA) throw new ErroNfce('A página da nota veio grande demais.');
  return html;
}

/** Link com token (verificada) ou texto colado (vai para conferência). */
export async function lerPedido(p: Pedido, buscar: Buscar): Promise<{ nota: NotaNfce; verificada: boolean }> {
  const link = typeof p.link === 'string' ? p.link.slice(0, 2000) : '';
  const texto = typeof p.texto === 'string' ? p.texto : '';
  if (texto.length > MAX_TEXTO) throw new ErroNfce('O texto colado é grande demais para uma nota.');

  // Quem compartilha a página às vezes manda o link dentro do texto ("Veja esta nota: https://…")
  const achado = acharLinkDetalhado(link) ?? acharLinkDetalhado(texto);
  if (achado) {
    const nota = lerNfceDetalhadaDF(await buscarPagina(achado.link, buscar), achado.chave);
    return { nota, verificada: true };
  }
  if (/sefaz\.go\.gov\.br|fazenda\.df\.gov\.br/i.test(link) || (!texto.trim() && /^https?:/i.test(link))) {
    throw new ErroNfce('Esse link ainda não é o da nota detalhada. Abra-o, passe pela verificação da SEFAZ, toque em "Visualizar NFC-e Detalhada" e compartilhe essa página com o Cestou.');
  }
  if (!texto.trim()) throw new ErroNfce('Envie o link da nota detalhada ou o texto da nota.');
  return { nota: lerTextoNfce(texto), verificada: false };
}

/** Responde [status, corpo]. Nunca devolve nem registra o link, o HTML ou o texto recebido. */
export async function processar(p: Pedido, buscar: Buscar, registrar: Registrar): Promise<[number, unknown]> {
  try {
    const { nota, verificada } = await lerPedido(p, buscar);
    const dispositivo = typeof p.dispositivo === 'string' && UUID.test(p.dispositivo) ? p.dispositivo : null;
    return [200, await registrar(nota, verificada, dispositivo)];
  } catch (e) {
    if (e instanceof ErroNfce || e instanceof ErroRegistro) return [422, { erro: e.message }];
    return [500, { erro: 'Não conseguimos ler a nota agora. Tente de novo em instantes.' }];
  }
}

/** cestou_registrar_nfce pelo PostgREST com a chave service_role (só existe nos secrets da função). */
export function registrarPeloPostgrest(url: string, chave: string, buscar: Buscar = fetch): Registrar {
  return async (nota, verificada, dispositivo) => {
    const r = await buscar(`${url}/rest/v1/rpc/cestou_registrar_nfce`, {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
      headers: { apikey: chave, Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_nota: nota, p_verificada: verificada, p_dispositivo: dispositivo }),
    });
    const corpo = await r.json().catch(() => null) as { code?: string; message?: string } | null;
    if (r.ok) return corpo;
    // P0001 = raise exception do 012, com mensagem escrita para a pessoa
    if (corpo?.code === 'P0001' && corpo.message) throw new ErroRegistro(corpo.message);
    throw new Error('falha ao registrar');
  };
}
