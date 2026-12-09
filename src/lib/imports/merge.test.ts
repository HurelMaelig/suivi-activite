import { describe, expect, it } from 'vitest'
import { fromGarmin, garminKind, planActivities, planSteps, type ImportedActivity } from './merge'
import type { Cardio, Steps, Workout } from '../../db/types'

const NOW = '2026-12-01T10:00:00.000Z'

const run = (over: Partial<ImportedActivity> = {}): ImportedActivity => ({
  id: 'garmin-1',
  kind: 'course',
  date: '2026-11-30',
  startTime: '2026-11-30 07:00:00',
  durationMin: 45,
  distanceKm: 8.2,
  avgHr: 150.4,
  name: 'Course matinale',
  source: 'garmin',
  ...over,
})

const cardio = (over: Partial<Cardio> = {}): Cardio => ({
  id: 'c1',
  updated_at: NOW,
  deleted: false,
  date: '2026-11-30',
  type: 'course',
  distanceKm: 8,
  durationMin: 44,
  avgHr: null,
  source: 'manuelle',
  notes: '',
  ...over,
})

const workout = (over: Partial<Workout> = {}): Workout => ({
  id: 'w1',
  updated_at: NOW,
  deleted: false,
  date: '2026-11-30',
  startedAt: '2026-11-30T18:00:00',
  templateId: 't1',
  name: 'Dos + Triceps',
  durationMin: 60,
  entries: [],
  feeling: null,
  finished: true,
  ...over,
})

describe('import d’activités sans doublons', () => {
  it('reconnaît les types Garmin', () => {
    expect(garminKind('running')).toBe('course')
    expect(garminKind('trail_running')).toBe('course')
    expect(garminKind('road_biking')).toBe('velo')
    expect(garminKind('indoor_cycling')).toBe('velo')
    expect(garminKind('lap_swimming')).toBe('natation')
    expect(garminKind('open_water_swimming')).toBe('natation')
    expect(garminKind('strength_training')).toBe('salle')
    expect(garminKind('walking')).toBeNull()
  })

  it('ajoute une nouvelle sortie', () => {
    const plan = planActivities([run({ date: '2026-11-29' })], [cardio()], [], NOW)
    expect(plan.cardio).toHaveLength(1)
    expect(plan.cardio[0]).toMatchObject({ id: 'garmin-1', type: 'course', durationMin: 45, avgHr: 150, source: 'garmin' })
  })

  it('ne recrée pas une sortie déjà saisie à la main (même jour, même type, durée proche)', () => {
    const plan = planActivities([run()], [cardio()], [], NOW)
    expect(plan.cardio).toHaveLength(0)
    expect(plan.skipped).toBe(1)
  })

  it('garde deux sorties du même jour si leurs durées sont très différentes', () => {
    const plan = planActivities([run({ durationMin: 90 })], [cardio()], [], NOW)
    expect(plan.cardio).toHaveLength(1)
  })

  it('ne réimporte jamais la même activité, même supprimée', () => {
    const plan = planActivities([run({ date: '2026-11-01' })], [cardio({ id: 'garmin-1', date: '2026-11-01', deleted: true })], [], NOW)
    expect(plan.cardio).toHaveLength(0)
  })

  it('dédoublonne aussi à l’intérieur d’un même import', () => {
    const plan = planActivities([run({ id: 'garmin-1' }), run({ id: 'file-1', source: 'fichier' })], [], [], NOW)
    expect(plan.cardio).toHaveLength(1)
  })

  it('importe une séance de musculation sans séance notée ce jour-là', () => {
    const gym = run({ id: 'garmin-2', kind: 'salle', name: 'Musculation', durationMin: 55 })
    expect(planActivities([gym], [], [], NOW).workouts[0]).toMatchObject({ date: '2026-11-30', durationMin: 55, entries: [], source: 'garmin' })
    expect(planActivities([gym], [], [workout()], NOW).workouts).toHaveLength(0)
  })
})

describe('D+', () => {
  it('complète le D+ d’une sortie déjà importée, sans la recréer', () => {
    const plan = planActivities([run({ id: 'garmin-1', elevationM: 320 })], [cardio({ id: 'garmin-1' })], [], NOW)
    expect(plan.cardio).toHaveLength(1)
    expect(plan.cardio[0]).toMatchObject({ id: 'garmin-1', elevationM: 320 })
  })
})

describe('pas quotidiens', () => {
  const manual: Steps = { id: 's1', updated_at: NOW, deleted: false, date: '2026-11-30', count: 5000, source: 'manuel' }

  it('n’écrase jamais une saisie manuelle', () => {
    expect(planSteps([{ date: '2026-11-30', steps: 9000 }], [manual], NOW)).toHaveLength(0)
  })

  it('crée ou met à jour les jours venus de Garmin', () => {
    const created = planSteps([{ date: '2026-11-29', steps: 7000 }], [manual], NOW)
    expect(created).toEqual([{ id: 'garmin-pas-2026-11-29', updated_at: NOW, deleted: false, date: '2026-11-29', count: 7000, source: 'garmin' }])
    const updated = planSteps([{ date: '2026-11-29', steps: 8000 }], created, NOW)
    expect(updated[0]).toMatchObject({ id: 'garmin-pas-2026-11-29', count: 8000 })
    expect(planSteps([{ date: '2026-11-29', steps: 7000 }], created, NOW)).toHaveLength(0)
  })
})

describe('réponse Garmin', () => {
  it('convertit et ignore les activités inconnues', () => {
    const list = fromGarmin([
      { id: '42', name: 'Natation', type: 'lap_swimming', startLocal: '2026-11-28 12:30:00', durationSec: 1800, distanceM: 1500, avgHr: null },
      { id: '43', name: 'Marche', type: 'walking', startLocal: '2026-11-28 15:00:00', durationSec: 1800, distanceM: 2000, avgHr: null },
    ])
    expect(list).toEqual([
      {
        id: 'garmin-42',
        kind: 'natation',
        date: '2026-11-28',
        startTime: '2026-11-28 12:30:00',
        durationMin: 30,
        distanceKm: 1.5,
        avgHr: null,
        elevationM: null,
        name: 'Natation',
        source: 'garmin',
      },
    ])
  })
})
