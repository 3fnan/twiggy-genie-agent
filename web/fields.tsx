import { ALLERGENS, DIETS, type Allergen, type Diet } from '../src/domain/rules.ts'
import { CITIES } from './api.ts'

const DIET_NAMES: Record<Diet, string> = { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'I eat everything' }
const ALLERGEN_NAMES: Record<Allergen, string> = { dairy: 'Dairy', gluten: 'Gluten', soy: 'Soy', peanut: 'Peanut', tree_nut: 'Tree nuts', egg: 'Egg', shellfish: 'Shellfish' }

export type FoodValues = { city: string; diet: Diet; allergens: Allergen[]; budget: number }
export const allergenName = (a: Allergen) => ALLERGEN_NAMES[a]

/** City, diet, allergies and budget: the same questions at sign-up and in the profile. */
export function FoodFields({ value, onChange }: { value: FoodValues; onChange: (v: FoodValues) => void }) {
  const toggle = (a: Allergen) =>
    onChange({ ...value, allergens: value.allergens.includes(a) ? value.allergens.filter(x => x !== a) : [...value.allergens, a] })
  return (
    <>
      <label>City
        <select value={value.city} onChange={e => onChange({ ...value, city: e.target.value })}>
          {CITIES.map(c => <option key={c}>{c}</option>)}
        </select>
      </label>
      <label>Diet
        <select value={value.diet} onChange={e => onChange({ ...value, diet: e.target.value as Diet })}>
          {DIETS.map(d => <option key={d} value={d}>{DIET_NAMES[d]}</option>)}
        </select>
      </label>
      <fieldset>
        <legend>Allergies</legend>
        <p className="note">Dishes with these are never ordered. We cannot check for anything else, such as fish or sesame.</p>
        <div className="checks">
          {ALLERGENS.map(a => (
            <label key={a} className="check"><input type="checkbox" checked={value.allergens.includes(a)} onChange={() => toggle(a)} />{ALLERGEN_NAMES[a]}</label>
          ))}
        </div>
      </fieldset>
      <label>Usual budget per order, in rupees
        <input type="number" min={1} max={100000} required value={value.budget || ''} onChange={e => onChange({ ...value, budget: e.target.valueAsNumber || 0 })} />
      </label>
    </>
  )
}
