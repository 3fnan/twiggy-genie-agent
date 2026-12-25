export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const
export type Diet = (typeof DIETS)[number]

export const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'] as const
export type Allergen = (typeof ALLERGENS)[number]
