import type { CardioType, MealSlot, Muscle } from '../db/types'

export const MUSCLE_LABEL: Record<Muscle, string> = {
  dos: 'Dos',
  pecs: 'Pectoraux',
  jambes: 'Jambes',
  fessiers: 'Fessiers',
  mollets: 'Mollets',
  epaules: 'Épaules',
  biceps: 'Biceps',
  triceps: 'Triceps',
  'avant-bras': 'Avant-bras',
  abdos: 'Abdos',
  autre: 'Autre',
}

// Exercices enchaînés : 2 du même muscle = biset, 2 de muscles différents = superset, 3 = triset
export function linkLabel(muscles: Muscle[]): string {
  if (muscles.length >= 4) return 'Circuit'
  if (muscles.length === 3) return 'Triset'
  return muscles[0] === muscles[1] ? 'Biset' : 'Superset'
}

export const CARDIO_LABEL: Record<CardioType, string> = { course: 'Course', velo: 'Vélo', natation: 'Natation' }

export const MEAL_LABEL: Record<MealSlot, string> = {
  'petit-dejeuner': 'Petit-déjeuner',
  dejeuner: 'Déjeuner',
  collation: 'Collation',
  diner: 'Dîner',
}
