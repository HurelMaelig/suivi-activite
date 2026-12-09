import { describe, expect, it } from 'vitest'
import { planDedupe } from './dedupe'
import type { Exercise, Template, Workout } from './types'

const ex = (id: string, name: string, updated_at = '2026-01-01', extra: Partial<Exercise> = {}): Exercise => ({
  id,
  name,
  updated_at,
  deleted: false,
  muscle: 'jambes',
  kind: 'poly',
  repMin: 6,
  repMax: 10,
  sets: 3,
  restSec: 120,
  bodyweight: false,
  ...extra,
})
const tpl = (id: string, name: string, exerciseIds: string[]): Template => ({ id, name, exerciseIds, optional: false, order: 1, updated_at: '2026-01-01', deleted: false })
const NOW = '2026-12-10T00:00:00.000Z'
const empty = { exercises: [], templates: [], workouts: [], foods: [], recipes: [], meals: [] }

describe('doublons', () => {
  it('garde le plus petit identifiant avec le contenu le plus récent, et redirige les séances', () => {
    const workout: Workout = {
      id: 'w',
      updated_at: '2026-01-01',
      deleted: false,
      date: '2026-11-01',
      startedAt: '',
      templateId: 't2',
      name: 'Jambes',
      durationMin: 60,
      entries: [{ exerciseId: 'b', name: 'Squat', sets: [] }],
      feeling: null,
      finished: true,
    }
    const p = planDedupe(
      {
        ...empty,
        exercises: [ex('a', 'Squat'), ex('b', 'squat ', '2026-06-01', { sets: 5 }), ex('c', 'Presse')],
        templates: [tpl('t1', 'Jambes', ['a', 'c']), tpl('t2', 'Jambes', ['b', 'c'])],
        workouts: [workout],
      },
      NOW,
    )
    const kept = p.exercises.find((e) => !e.deleted)!
    expect(kept).toMatchObject({ id: 'a', sets: 5 })
    expect(p.exercises.find((e) => e.id === 'b')?.deleted).toBe(true)
    expect(p.templates.find((t) => t.id === 't1')).toMatchObject({ deleted: false, exerciseIds: ['a', 'c'] })
    expect(p.templates.find((t) => t.id === 't2')?.deleted).toBe(true)
    expect(p.workouts[0]).toMatchObject({ templateId: 't1', entries: [{ exerciseId: 'a' }] })
  })

  it('ne change rien sans doublon', () => {
    const p = planDedupe({ ...empty, exercises: [ex('a', 'Squat'), ex('c', 'Presse')], templates: [tpl('t1', 'Jambes', ['a'])] }, NOW)
    expect(Object.values(p).flat()).toHaveLength(0)
  })
})
