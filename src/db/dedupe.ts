import type { Base, Exercise, Food, MealEntry, Recipe, Template, Workout } from './types'

// Doublons : quand deux appareils avaient chacun leurs données de départ (exercices, séances types,
// aliments, recettes), la synchronisation les a réunies et tout apparaît en double.
// On fusionne les éléments de même nom : on garde le plus petit identifiant (le même choix sur
// tous les appareils), avec le contenu de la copie modifiée le plus récemment, et on redirige
// les séances, séances types et repas vers l'élément gardé.

const key = (name: string) => name.trim().toLowerCase().normalize('NFC')

interface Merge<T> {
  keep: T[] // éléments gardés, dont le contenu a changé
  drop: T[] // doublons à marquer supprimés
  map: Map<string, string> // identifiant supprimé → identifiant gardé
}

function mergeByName<T extends Base & { name: string }>(rows: T[], now: string, same: (a: T) => string = (a) => key(a.name)): Merge<T> {
  const groups = new Map<string, T[]>()
  for (const r of rows) if (!r.deleted) groups.set(same(r), [...(groups.get(same(r)) ?? []), r])
  const out: Merge<T> = { keep: [], drop: [], map: new Map() }
  for (const list of groups.values()) {
    if (list.length < 2) continue
    const byId = [...list].sort((a, b) => (a.id < b.id ? -1 : 1))
    const newest = [...list].sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : a.id < b.id ? -1 : 1))[0]
    const kept = byId[0]
    out.keep.push({ ...newest, id: kept.id, deleted: false, updated_at: now })
    for (const r of byId.slice(1)) {
      out.drop.push({ ...r, deleted: true, updated_at: now })
      out.map.set(r.id, kept.id)
    }
  }
  return out
}

export interface DedupePlan {
  exercises: Exercise[]
  templates: Template[]
  workouts: Workout[]
  foods: Food[]
  recipes: Recipe[]
  meals: MealEntry[]
}

export function planDedupe(
  data: { exercises: Exercise[]; templates: Template[]; workouts: Workout[]; foods: Food[]; recipes: Recipe[]; meals: MealEntry[] },
  now: string,
): DedupePlan {
  const ex = mergeByName(data.exercises, now)
  const tpl = mergeByName(data.templates, now)
  // Aliments : seulement ceux de même nom ET même marque
  const food = mergeByName(data.foods, now, (f) => `${key(f.name)}|${key(f.brand ?? '')}`)
  const rec = mergeByName(data.recipes, now)

  // Séances types : rediriger les exercices, sans doublon dans la liste
  const templates = new Map<string, Template>()
  for (const t of [...tpl.keep, ...data.templates.filter((t) => !t.deleted && !tpl.map.has(t.id))]) {
    const ids = t.exerciseIds.map((id) => ex.map.get(id) ?? id)
    const unique = ids.filter((id, i) => ids.indexOf(id) === i)
    const links = t.links?.map((id) => ex.map.get(id) ?? id)
    const changed = unique.join() !== t.exerciseIds.join() || (links ?? []).join() !== (t.links ?? []).join()
    if (changed || tpl.keep.includes(t)) templates.set(t.id, { ...t, exerciseIds: unique, ...(links ? { links } : {}), updated_at: now })
  }
  for (const t of tpl.drop) templates.set(t.id, t)

  const workouts: Workout[] = []
  for (const w of data.workouts) {
    if (w.deleted) continue
    const templateId = w.templateId ? (tpl.map.get(w.templateId) ?? w.templateId) : null
    const entries = w.entries.map((e) => ({ ...e, exerciseId: ex.map.get(e.exerciseId) ?? e.exerciseId }))
    if (templateId !== w.templateId || entries.some((e, i) => e.exerciseId !== w.entries[i].exerciseId))
      workouts.push({ ...w, templateId, entries, updated_at: now })
  }

  const meals: MealEntry[] = []
  for (const m of data.meals) {
    if (m.deleted) continue
    const foodId = m.foodId ? (food.map.get(m.foodId) ?? m.foodId) : null
    const recipeId = m.recipeId ? (rec.map.get(m.recipeId) ?? m.recipeId) : null
    if (foodId !== m.foodId || recipeId !== m.recipeId) meals.push({ ...m, foodId, recipeId, updated_at: now })
  }

  return {
    exercises: [...ex.keep, ...ex.drop],
    templates: [...templates.values()],
    workouts,
    foods: [...food.keep, ...food.drop],
    recipes: [...rec.keep, ...rec.drop],
    meals,
  }
}

export const planSize = (p: DedupePlan) => Object.values(p).reduce((n, list) => n + list.length, 0)
