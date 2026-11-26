const timeoutMs = 15000;


// Fotos de perfil enviadas pelos corretores no CRM (Amparo). Cache de 5 min; se falhar, a TV usa as fotos fixas.
const FOTOS_TTL_MS = 5 * 60_000;
let fotosCache = null;
const normFoto = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/s+/g, ' ').trim();
async function fotosTv() {
  if (!process.env.AMPARO_FOTOS_URL || !process.env.RANKING_FOTOS_SECRET) return [];
  if (fotosCache && Date.now() - fotosCache.at < FOTOS_TTL_MS) return fotosCache.lista;
  try {
    const r = await fetch(process.env.AMPARO_FOTOS_URL, { headers: { Authorization: 'Bearer ' + process.env.RANKING_FOTOS_SECRET }, signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const lista = Array.isArray(j.fotos) ? j.fotos : [];
    fotosCache = { at: Date.now(), lista };
    return lista;
  } catch (e) {
    console.error('[ranking-fotos]', e.message);
    return fotosCache?.lista ?? [];
  }
}
function fotoPara(lista, nome) {
  const n = normFoto(nome);
  if (!n) return null;
  const exata = lista.find(f => f.nomes.includes(n));
  if (exata) return exata.url;
  const parcial = lista.find(f => f.nomes.some(x => x && (x.includes(n) || n.includes(x))));
  return parcial ? parcial.url : null;
}
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método não permitido' });

  const baseUrl = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!baseUrl || !anonKey) {
    return res.status(503).json({ error: 'Integração com o Amparo não configurada' });
  }

  try {
    const endpoint = new URL('/functions/v1/tv-ranking', baseUrl);
    endpoint.searchParams.set('resource', 'ranking');

    const response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        apikey: anonKey,
        Authorization: 'Bearer ' + anonKey,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    });
    const data = await response.json();
    if (!response.ok) {
      console.error('[ranking-amparo]', response.status, data?.error || 'Falha na Edge Function');
      return res.status(502).json({ error: 'Não foi possível atualizar os dados do Amparo', retryable: true });
    }
    const fotos = await fotosTv();
    const ranking = Array.isArray(data?.ranking) ? data.ranking.map(x => ({ ...x, foto: fotoPara(fotos, x.name) })) : data?.ranking;
    return res.status(200).json({ ...data, ...(ranking ? { ranking } : {}) });
  } catch (error) {
    console.error('[ranking-amparo]', error.message);
    return res.status(502).json({ error: 'Amparo temporariamente indisponível', retryable: true });
  }
};
