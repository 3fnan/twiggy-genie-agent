import { DomainError } from './errors.ts'

export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const
export type Diet = (typeof DIETS)[number]

export const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'] as const
export type Allergen = (typeof ALLERGENS)[number]

export type LatLng = { lat: number; lng: number }
export type DishFacts = { veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean; allergens: readonly Allergen[] }

const SYNONYMS: Record<string, Allergen[]> = {
  ...Object.fromEntries(ALLERGENS.map(a => [a, [a]])),
  milk: ['dairy'], lactose: ['dairy'], paneer: ['dairy'],
  wheat: ['gluten'],
  soya: ['soy'],
  groundnut: ['peanut'],
  nut: ['peanut', 'tree_nut'],
  cashew: ['tree_nut'], almond: ['tree_nut'],
  // Hindi names
  doodh: ['dairy'], gehu: ['gluten'], mungfali: ['peanut'], moongfali: ['peanut'], anda: ['egg'], ande: ['egg'], kaju: ['tree_nut'], badam: ['tree_nut'], jhinga: ['shellfish'],
  prawn: ['shellfish'], shrimp: ['shellfish'], crab: ['shellfish'],
}

/** The tracked allergens a word stands for, or undefined when the dataset does not track it. */
export function allergensFor(word: string): Allergen[] | undefined {
  const key = word.trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/s$/, '')
  return Object.hasOwn(SYNONYMS, key) ? SYNONYMS[key] : undefined
}

/** Throws on an unknown name: silently dropping an allergy would be dangerous. */
export function normalizeAllergens(input: readonly string[]): Allergen[] {
  const found = input.flatMap(word => {
    const allergens = allergensFor(word)
    if (!allergens) throw new DomainError('INVALID_INPUT', `We cannot check for the allergen "${word.slice(0, 40)}".`, `Allergens we track: ${ALLERGENS.join(', ')}`)
    return allergens
  })
  return [...new Set(found)]
}

export function dietAllows(dish: DishFacts, diet: Diet): boolean {
  switch (diet) {
    case 'veg': return dish.veg_type === 'veg'
    case 'jain': return dish.veg_type === 'veg' && dish.jain_friendly
    case 'eggetarian': return dish.veg_type !== 'nonveg'
    case 'nonveg': return true
  }
}

export function blockReasons(dish: DishFacts, diet: Diet, avoid: readonly Allergen[]): ('ALLERGEN_BLOCKED' | 'DIET_BLOCKED')[] {
  const reasons: ('ALLERGEN_BLOCKED' | 'DIET_BLOCKED')[] = []
  if (dish.allergens.some(a => avoid.includes(a))) reasons.push('ALLERGEN_BLOCKED')
  if (!dietAllows(dish, diet)) reasons.push('DIET_BLOCKED')
  return reasons
}

export function distanceKm(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

/** Roads are about 1.3 times the straight line; riders average 25 km/h. */
export const travelMinutes = (from: LatLng, to: LatLng): number => Math.ceil(((distanceKm(from, to) * 1.3) / 25) * 60)
