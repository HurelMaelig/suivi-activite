import type { Cardio, CardioType, Steps, Workout } from '../../db/types'

// Activités venues de Garmin ou d'un fichier, ramenées à un format commun,
// puis rangées dans l'app sans créer de doublons.

export type ImportKind = CardioType | 'salle'

export interface ImportedActivity {
  id: string // identifiant stable : la même activité importée deux fois garde le même id
  kind: ImportKind
  date: string // AAAA-MM-JJ, heure locale
  startTime: string // AAAA-MM-JJ HH:MM:SS, heure locale
  durationMin: number
  distanceKm: number
  avgHr: number | null
  elevationM?: number | null // D+ en mètres
  name: string
  source: 'garmin' | 'fichier'
}

// Types d'activité Garmin (typeKey) → onglet de l'app. Les autres (marche, yoga…) sont ignorés.
export function garminKind(typeKey: string): ImportKind | null {
  const k = typeKey.toLowerCase()
  if (/swim/.test(k)) return 'natation'
  if (/running|trail|treadmill|track_run|ultra_run/.test(k)) return 'course'
  if (/cycling|biking|bike|ride|spinning/.test(k)) return 'velo'
  if (/strength|weight|fitness_?equipment|hiit/.test(k)) return 'salle'
  return null
}

// Deux sorties du même type, le même jour, de durée proche : c'est la même.
function sameOuting(a: { date: string; type: CardioType; durationMin: number }, b: ImportedActivity): boolean {
  if (a.date !== b.date || a.type !== b.kind) return false
  const gap = Math.abs(a.durationMin - b.durationMin)
  return gap <= Math.max(3, 0.1 * Math.max(a.durationMin, b.durationMin))
}

export interface MergePlan {
  cardio: Cardio[]
  workouts: Workout[]
  skipped: number
}

// existingCardio / existingWorkouts : toutes les lignes, supprimées comprises
// (une activité importée puis supprimée par l'utilisateur ne revient pas).
export function planActivities(incoming: ImportedActivity[], existingCardio: Cardio[], existingWorkouts: Workout[], now: string): MergePlan {
  const ids = new Set([...existingCardio, ...existingWorkouts].map((r) => r.id))
  const cardioAlive = existingCardio.filter((c) => !c.deleted)
  const gymDays = new Set(existingWorkouts.filter((w) => !w.deleted).map((w) => w.date))
  const plan: MergePlan = { cardio: [], workouts: [], skipped: 0 }
  const byId = new Map(existingCardio.map((c) => [c.id, c]))

  for (const a of incoming) {
    // Sortie déjà importée avant l'ajout du D+ : on complète seulement le D+
    const known = byId.get(a.id)
    if (known && !known.deleted && known.elevationM == null && a.elevationM != null && a.elevationM > 0) {
      plan.cardio.push({ ...known, elevationM: Math.round(a.elevationM), updated_at: now })
      plan.skipped++
      continue
    }
    if (ids.has(a.id) || !(a.durationMin > 0)) {
      plan.skipped++
      continue
    }
    if (a.kind === 'salle') {
      // Une séance déjà notée ce jour-là (avec ses séries) vaut mieux qu'une durée seule.
      if (gymDays.has(a.date)) {
        plan.skipped++
        continue
      }
      gymDays.add(a.date)
      plan.workouts.push({
        id: a.id,
        updated_at: now,
        deleted: false,
        date: a.date,
        startedAt: a.startTime.replace(' ', 'T'),
        templateId: null,
        name: a.name || 'Musculation',
        durationMin: Math.round(a.durationMin),
        entries: [],
        feeling: null,
        finished: true,
        source: a.source,
      })
    } else {
      if (cardioAlive.some((c) => sameOuting(c, a)) || plan.cardio.some((c) => sameOuting(c, a))) {
        plan.skipped++
        continue
      }
      plan.cardio.push({
        id: a.id,
        updated_at: now,
        deleted: false,
        date: a.date,
        type: a.kind,
        distanceKm: Math.round(a.distanceKm * 1000) / 1000,
        durationMin: Math.round(a.durationMin * 10) / 10,
        avgHr: a.avgHr ? Math.round(a.avgHr) : null,
        elevationM: a.elevationM != null && a.elevationM > 0 ? Math.round(a.elevationM) : null,
        source: a.source,
        notes: a.name,
        startTime: a.startTime,
      })
    }
    ids.add(a.id)
  }
  return plan
}

// Pas quotidiens : une saisie manuelle n'est jamais écrasée ; sinon la valeur de Garmin est reprise.
export function planSteps(incoming: { date: string; steps: number }[], existing: Steps[], now: string): Steps[] {
  const out: Steps[] = []
  for (const d of incoming) {
    if (!(d.steps > 0)) continue
    const same = existing.filter((s) => s.date === d.date && !s.deleted)
    if (same.some((s) => s.source === 'manuel')) continue
    const current = same[0]
    if (current) {
      if (current.count !== d.steps) out.push({ ...current, count: d.steps, source: 'garmin', updated_at: now })
    } else {
      out.push({ id: `garmin-pas-${d.date}`, updated_at: now, deleted: false, date: d.date, count: d.steps, source: 'garmin' })
    }
  }
  return out
}

// Réponse de la fonction serveur → format commun
export interface GarminActivity {
  id: string
  name: string
  type: string
  startLocal: string
  durationSec: number
  distanceM: number
  avgHr: number | null
  elevationM?: number | null
}

export function fromGarmin(list: GarminActivity[]): ImportedActivity[] {
  const out: ImportedActivity[] = []
  for (const g of list) {
    const kind = garminKind(g.type)
    if (!kind || !/^\d{4}-\d{2}-\d{2}/.test(g.startLocal)) continue
    out.push({
      id: `garmin-${g.id}`,
      kind,
      date: g.startLocal.slice(0, 10),
      startTime: g.startLocal.slice(0, 19),
      durationMin: g.durationSec / 60,
      distanceKm: g.distanceM / 1000,
      avgHr: g.avgHr,
      elevationM: g.elevationM ?? null,
      name: g.name,
      source: 'garmin',
    })
  }
  return out
}
