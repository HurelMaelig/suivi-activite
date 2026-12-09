import { useSyncExternalStore } from 'react'
import { db } from '../db/db'
import { addDays, today } from '../lib/dates'
import { fromGarmin, planActivities, planSteps, type GarminActivity, type ImportedActivity } from '../lib/imports/merge'
import { currentUserId, onSynced, scheduleSync, supabaseClient } from '.'

// Connexion Garmin : la clé API personnelle est envoyée une seule fois à la fonction serveur « garmin »,
// qui la garde. L'app demande ensuite les activités et les pas, puis les range sans doublons.

export type GarminStatus = 'unknown' | 'disconnected' | 'connected' | 'importing' | 'error'

export interface GarminState {
  status: GarminStatus
  lastImport: string | null
  message: string | null
}

let state: GarminState = { status: 'unknown', lastImport: null, message: null }
const listeners = new Set<() => void>()
const set = (patch: Partial<GarminState>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

export function useGarmin(): GarminState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

const MESSAGES: Record<string, string> = {
  garmin_key_invalid: 'Clé Garmin refusée : elle est fausse, expirée ou supprimée. Crée une nouvelle clé sur Garmin Connect.',
  garmin_not_connected: 'Aucune clé Garmin enregistrée.',
  garmin_rate_limited: 'Garmin limite le nombre de demandes : réessaie plus tard.',
  garmin_unavailable: 'Garmin ne répond pas pour le moment : réessaie plus tard.',
  not_signed_in: 'Connecte-toi d’abord (Compte et synchronisation).',
}
const FALLBACK = 'Import Garmin impossible (réseau, serveur en pause ou fonction non installée). Tes données restent sur le téléphone.'

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const client = supabaseClient()
  if (!client || !currentUserId()) throw new Error(MESSAGES.not_signed_in)
  const { data, error } = await client.functions.invoke('garmin', { body })
  if (error) {
    // Le corps de la réponse porte un code d'erreur traduisible
    let code = ''
    let detail = ''
    try {
      const ctx = (error as { context?: Response }).context
      if (ctx && typeof ctx.json === 'function') {
        const b = await ctx.json()
        code = b?.error ?? ''
        detail = b?.detail ?? ''
      }
    } catch {
      // réponse illisible
    }
    // Le détail (étape et code de Garmin) aide à comprendre une panne
    const text = MESSAGES[code] ?? FALLBACK
    throw new Error(detail ? `${text} (détail : ${detail})` : code && !MESSAGES[code] ? `${text} (détail : ${code})` : text)
  }
  return data as T
}

// « garmin2 » : nouvelle clé pour réimporter une fois les 30 derniers jours et récupérer le D+
const metaKey = () => `garmin2:${currentUserId()}`
function readLast(): string | null {
  try {
    return localStorage.getItem(metaKey())
  } catch {
    return null
  }
}
function writeLast(iso: string) {
  try {
    localStorage.setItem(metaKey(), iso)
  } catch {
    // sans stockage, le prochain import reprendra un peu plus de jours
  }
}

export async function refreshGarmin() {
  try {
    const r = await call<{ connected: boolean }>({ action: 'status' })
    set({ status: r.connected ? 'connected' : 'disconnected', lastImport: readLast(), message: null })
  } catch (e) {
    set({ status: 'error', message: e instanceof Error ? e.message : FALLBACK })
  }
}

export async function saveGarminKey(key: string) {
  await call({ action: 'save-key', key })
  set({ status: 'connected', message: null })
  await importGarmin(true)
}

export async function removeGarminKey() {
  await call({ action: 'delete-key' })
  set({ status: 'disconnected', message: null })
}

// Range des activités importées (Garmin ou fichier) dans la base locale. Renvoie le nombre d'ajouts.
export async function storeActivities(list: ImportedActivity[]): Promise<{ added: number; skipped: number; touched: number }> {
  const now = new Date().toISOString()
  const existing = await db.cardio.toArray()
  const ids = new Set(existing.map((c) => c.id))
  const plan = planActivities(list, existing, await db.workouts.toArray(), now)
  await db.transaction('rw', db.cardio, db.workouts, async () => {
    if (plan.cardio.length) await db.cardio.bulkPut(plan.cardio)
    if (plan.workouts.length) await db.workouts.bulkPut(plan.workouts)
  })
  const updated = plan.cardio.filter((c) => ids.has(c.id)).length
  return { added: plan.cardio.length + plan.workouts.length - updated, skipped: plan.skipped - updated, touched: updated }
}

const FIRST_DAYS = 30 // premier import : le dernier mois
const OVERLAP_DAYS = 3 // les imports suivants reprennent quelques jours (activités synchronisées en retard)
const AUTO_EVERY_MS = 30 * 60_000

let running = false
let lastAttempt = 0 // évite de réessayer toutes les 5 minutes après une erreur

export async function importGarmin(force = false) {
  if (running || state.status === 'disconnected') return
  const last = readLast()
  if (!force && last && Date.now() - Date.parse(last) < AUTO_EVERY_MS) return
  if (!force && Date.now() - lastAttempt < AUTO_EVERY_MS) return
  running = true
  lastAttempt = Date.now()
  set({ status: 'importing', message: null })
  try {
    const end = today()
    const start = last ? addDays(last.slice(0, 10), -OVERLAP_DAYS) : addDays(end, -FIRST_DAYS)
    const range = { startDate: start, endDate: end }
    const { activities } = await call<{ activities: GarminActivity[] }>({ action: 'activities', ...range })
    const { steps } = await call<{ steps: { date: string; steps: number }[] }>({ action: 'steps', ...range })
    const { added, touched } = await storeActivities(fromGarmin(activities))
    const stepRows = planSteps(steps, await db.steps.toArray(), new Date().toISOString())
    if (stepRows.length) await db.steps.bulkPut(stepRows)
    const now = new Date().toISOString()
    writeLast(now)
    set({
      status: 'connected',
      lastImport: now,
      message: added ? `${added} nouvelle${added > 1 ? 's' : ''} activité${added > 1 ? 's' : ''} importée${added > 1 ? 's' : ''}.` : null,
    })
    if (added || touched || stepRows.length) scheduleSync(2000)
  } catch (e) {
    const message = e instanceof Error ? e.message : FALLBACK
    set({ status: message === MESSAGES.garmin_not_connected ? 'disconnected' : 'error', message })
  } finally {
    running = false
  }
}

// Après chaque synchronisation réussie : vérifier la connexion Garmin, puis importer si c'est le moment.
let checked = false
export function initGarmin() {
  onSynced(() => {
    void (async () => {
      if (!checked || state.status === 'unknown') {
        checked = true
        await refreshGarmin()
      }
      if (state.status === 'connected') await importGarmin()
    })()
  })
}
