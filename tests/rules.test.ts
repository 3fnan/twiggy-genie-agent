import { DomainError } from '../src/domain/errors.ts'
import { blockReasons, normalizeAllergens, travelMinutes } from '../src/domain/rules.ts'

const brownie = { veg_type: 'egg', jain_friendly: false, allergens: ['egg', 'gluten'] } as const

test('allergen names are normalised and never dropped', () => {
  expect(normalizeAllergens(['Peanuts', 'milk'])).toEqual(['peanut', 'dairy'])
  expect(normalizeAllergens(['nuts'])).toEqual(['peanut', 'tree_nut'])
  expect(normalizeAllergens(['Tree Nuts', 'tree-nut', 'prawns'])).toEqual(['tree_nut', 'shellfish'])
  expect(() => normalizeAllergens(['peanut', 'fish'])).toThrow(DomainError)
})

test('an egg brownie is blocked for a vegetarian', () => {
  expect(blockReasons(brownie, 'veg', [])).toEqual(['DIET_BLOCKED'])
  expect(blockReasons(brownie, 'eggetarian', [])).toEqual([])
  expect(blockReasons(brownie, 'eggetarian', ['egg'])).toEqual(['ALLERGEN_BLOCKED'])
  expect(blockReasons(brownie, 'nonveg', [])).toEqual([])
})

test('jain needs both veg and jain friendly', () => {
  expect(blockReasons({ veg_type: 'veg', jain_friendly: false, allergens: [] }, 'jain', [])).toEqual(['DIET_BLOCKED'])
  expect(blockReasons({ veg_type: 'veg', jain_friendly: true, allergens: [] }, 'jain', [])).toEqual([])
  expect(blockReasons({ veg_type: 'egg', jain_friendly: true, allergens: [] }, 'jain', [])).toEqual(['DIET_BLOCKED'])
})

test('travel time follows distance', () => {
  const here = { lat: 12.97, lng: 77.59 }
  expect(travelMinutes(here, here)).toBe(0)
  // 0.1 degree of latitude is 11.12 km: 11.12 * 1.3 / 25 * 60 = 34.7
  expect(travelMinutes(here, { lat: 13.07, lng: 77.59 })).toBe(35)
})
