// Fonction serveur « garmin » (Supabase Edge Function, Deno).
// Elle garde la clé API personnelle Garmin côté serveur et va chercher, pour l'utilisateur connecté,
// ses activités et ses pas quotidiens dans l'API personnelle de Garmin Connect.
// Documentation Garmin : https://developer.garmin.com/gc-developer-program/personal/
//
// Actions (POST, corps JSON { action, ... }) :
//   status                          → { connected }
//   save-key { key }                → vérifie la clé auprès de Garmin puis l'enregistre
//   delete-key                      → oublie la clé
//   activities { startDate, endDate } → { activities: [...] }
//   steps { startDate, endDate }      → { steps: [{ date, steps }] }

import { createClient } from 'npm:@supabase/supabase-js@2'

const GARMIN = 'https://personal.connectapi.garmin.com'
const TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

// Erreur renvoyée à l'app avec un code qu'elle sait traduire
class Fail extends Error {
  constructor(
    public code: string,
    public status = 400,
    public detail = '', // étape et code HTTP de Garmin, pour comprendre une panne
  ) {
    super(code)
  }
}

// Garmin répond « 500 » à certaines requêtes venant du serveur alors que la même clé marche depuis un PC.
// On essaie donc plusieurs présentations, et on garde celle qui marche pour les appels suivants.
const VARIANTS: Record<string, string>[] = [
  { 'User-Agent': 'curl/8.9.1' },
  { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) WindowsPowerShell/5.1.26100.1', 'Content-Type': 'application/x-www-form-urlencoded' },
  {},
]
let variant = 0
const headers = () => VARIANTS[variant]

// Garmin a répondu autrement que prévu : on garde une trace (sans clé ni jeton) et on renvoie un code clair
async function garminError(step: string, res: Response): Promise<Fail> {
  const body = (await res.text().catch(() => '')).slice(0, 300)
  console.error(`Garmin ${step} : HTTP ${res.status}`, body)
  const detail = `${step} ${res.status}`
  if (res.status === 401 || res.status === 403) return new Fail('garmin_key_invalid', 400, detail)
  if (res.status === 429) return new Fail('garmin_rate_limited', 429, detail)
  return new Fail('garmin_unavailable', 502, detail)
}

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
})

const DATE = /^\d{4}-\d{2}-\d{2}$/

function checkRange(body: Record<string, unknown>): { start: string; end: string } {
  const start = String(body.startDate ?? '')
  const end = String(body.endDate ?? '')
  if (!DATE.test(start) || !DATE.test(end) || start > end) throw new Fail('bad_range')
  if ((Date.parse(end) - Date.parse(start)) / 86_400_000 > 400) throw new Fail('bad_range')
  return { start, end }
}

// Échange la clé contre un jeton d'accès (valable 24 h au plus)
async function exchangeKey(key: string): Promise<{ token: string; expiresAt: string }> {
  let res: Response | null = null
  for (let i = 0; i < VARIANTS.length; i++) {
    const v = (variant + i) % VARIANTS.length
    res = await fetch(GARMIN + TOKEN_PATH, { method: 'POST', body: '', headers: { ...VARIANTS[v], Accept: '*/*', Authorization: `ApiKey ${key}` } })
    console.log(`Garmin jeton, essai ${v} : HTTP ${res.status}`)
    if (res.status < 500) {
      variant = v
      break
    }
    await res.body?.cancel()
  }
  if (!res) throw new Fail('garmin_unavailable', 502, 'jeton')
  if (res.status === 404) throw new Fail('garmin_key_invalid', 400, 'jeton 404')
  if (!res.ok) throw await garminError('jeton', res)
  let token = (await res.text()).trim()
  // Le jeton peut arriver seul ou dans un objet JSON
  if (token.startsWith('{')) {
    try {
      const o = JSON.parse(token)
      token = String(o.access_token ?? o.accessToken ?? o.token ?? '')
    } catch {
      token = ''
    }
  }
  if (token.startsWith('"')) token = token.replace(/^"|"$/g, '')
  if (!token) throw new Fail('garmin_unavailable', 502, 'jeton vide')
  let exp = Date.now() / 1000 + 3600
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    if (typeof payload.exp === 'number') exp = payload.exp
  } catch {
    // jeton sans date lisible : on le considère valable une heure
  }
  return { token, expiresAt: new Date(exp * 1000).toISOString() }
}

async function accessToken(userId: string): Promise<string> {
  const { data, error } = await admin.from('garmin_keys').select('api_key, access_token, token_expires_at').eq('user_id', userId).maybeSingle()
  if (error) throw new Fail('server_error', 500)
  if (!data) throw new Fail('garmin_not_connected')
  // Jeton encore valable plus de 10 minutes : on le réutilise
  if (data.access_token && data.token_expires_at && Date.parse(data.token_expires_at) - Date.now() > 10 * 60_000) return data.access_token
  const fresh = await exchangeKey(data.api_key)
  await admin.from('garmin_keys').update({ access_token: fresh.token, token_expires_at: fresh.expiresAt }).eq('user_id', userId)
  return fresh.token
}

async function garminGet(token: string, path: string): Promise<unknown> {
  const res = await fetch(GARMIN + path, { headers: { ...headers(), Accept: 'application/json', Authorization: `Bearer ${token}` } })
  if (!res.ok) throw await garminError(path.split('/')[1] ?? 'donnees', res)
  const text = await res.text()
  return text ? JSON.parse(text) : null
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

// Seuls les champs utiles à l'app sont renvoyés
async function activities(token: string, start: string, end: string) {
  const out = []
  const limit = 99 // valeur par défaut de Garmin
  for (let page = 0; page < 20; page++) {
    const params = new URLSearchParams({ start: String(page * limit), limit: String(limit), startDate: start, endDate: end })
    const list = await garminGet(token, `/activitylist-service/activities/search/activities?${params}`)
    if (!Array.isArray(list)) break
    for (const a of list) {
      out.push({
        id: String(a.activityId),
        name: typeof a.activityName === 'string' ? a.activityName : '',
        type: a.activityType?.typeKey ?? '',
        parentType: a.activityType?.parentTypeId ?? null,
        startLocal: typeof a.startTimeLocal === 'string' ? a.startTimeLocal : '',
        durationSec: num(a.duration) ?? num(a.elapsedDuration) ?? 0,
        distanceM: num(a.distance) ?? 0,
        avgHr: num(a.averageHR),
        elevationM: num(a.elevationGain),
      })
    }
    if (list.length < limit) break
  }
  return out
}

// Pas quotidiens, demandés par tranches de 28 jours
async function steps(token: string, start: string, end: string) {
  const out: { date: string; steps: number }[] = []
  let from = start
  while (from <= end) {
    const toDate = new Date(Date.parse(from) + 27 * 86_400_000).toISOString().slice(0, 10)
    const to = toDate < end ? toDate : end
    const list = await garminGet(token, `/usersummary-service/stats/steps/daily/${from}/${to}`)
    if (Array.isArray(list)) {
      for (const d of list) {
        const n = num(d.totalSteps)
        if (typeof d.calendarDate === 'string' && n !== null) out.push({ date: d.calendarDate, steps: Math.round(n) })
      }
    }
    from = new Date(Date.parse(to) + 86_400_000).toISOString().slice(0, 10)
  }
  return out
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  try {
    // Qui appelle ? Le jeton de connexion Supabase de l'app est vérifié ici.
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    const { data: auth, error: authError } = await admin.auth.getUser(jwt)
    if (authError || !auth.user) throw new Fail('not_signed_in', 401)
    const userId = auth.user.id

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
    switch (body.action) {
      case 'status': {
        const { data, error } = await admin.from('garmin_keys').select('updated_at').eq('user_id', userId).maybeSingle()
        if (error) throw new Fail('server_error', 500)
        return json({ connected: !!data, since: data?.updated_at ?? null })
      }
      case 'save-key': {
        const key = String(body.key ?? '').trim()
        if (key.length < 10 || key.length > 4000 || /\s/.test(key)) throw new Fail('garmin_key_invalid')
        const fresh = await exchangeKey(key) // vérifie la clé avant de l'enregistrer
        const { error } = await admin.from('garmin_keys').upsert({
          user_id: userId,
          api_key: key,
          access_token: fresh.token,
          token_expires_at: fresh.expiresAt,
          updated_at: new Date().toISOString(),
        })
        if (error) throw new Fail('server_error', 500)
        return json({ connected: true })
      }
      case 'delete-key': {
        const { error } = await admin.from('garmin_keys').delete().eq('user_id', userId)
        if (error) throw new Fail('server_error', 500)
        return json({ connected: false })
      }
      case 'activities': {
        const { start, end } = checkRange(body)
        return json({ activities: await activities(await accessToken(userId), start, end) })
      }
      case 'steps': {
        const { start, end } = checkRange(body)
        return json({ steps: await steps(await accessToken(userId), start, end) })
      }
      default:
        throw new Fail('unknown_action')
    }
  } catch (e) {
    if (e instanceof Fail) return json({ error: e.code, detail: e.detail }, e.status)
    console.error(e)
    return json({ error: 'server_error', detail: e instanceof Error ? e.message.slice(0, 120) : '' }, 500)
  }
})
