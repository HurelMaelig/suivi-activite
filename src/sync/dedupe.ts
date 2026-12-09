import { db } from '../db/db'
import { planDedupe, planSize } from '../db/dedupe'
import { onSynced, scheduleSync } from '.'

// Après chaque synchronisation (jamais avant : tous les appareils voient alors les mêmes données),
// fusionner les exercices, séances types, aliments et recettes en double.
export async function dedupeNow(): Promise<number> {
  const plan = await db.transaction('rw', [db.exercises, db.templates, db.workouts, db.foods, db.recipes, db.meals], async () => {
    const p = planDedupe(
      {
        exercises: await db.exercises.toArray(),
        templates: await db.templates.toArray(),
        workouts: await db.workouts.toArray(),
        foods: await db.foods.toArray(),
        recipes: await db.recipes.toArray(),
        meals: await db.meals.toArray(),
      },
      new Date().toISOString(),
    )
    if (p.exercises.length) await db.exercises.bulkPut(p.exercises)
    if (p.templates.length) await db.templates.bulkPut(p.templates)
    if (p.workouts.length) await db.workouts.bulkPut(p.workouts)
    if (p.foods.length) await db.foods.bulkPut(p.foods)
    if (p.recipes.length) await db.recipes.bulkPut(p.recipes)
    if (p.meals.length) await db.meals.bulkPut(p.meals)
    return p
  })
  return planSize(plan)
}

export function initDedupe() {
  onSynced(() => {
    void dedupeNow().then((n) => {
      if (n) scheduleSync(1000)
    })
  })
}
