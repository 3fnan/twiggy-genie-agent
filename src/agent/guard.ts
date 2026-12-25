import { ALLERGENS, allergensFor, type Allergen } from '../domain/rules.ts'

// Pure functions that read the user's own words, so the safety rules never depend on what the model understood.

const YES = 'yes|yeah|yep|yup|ok|okay|sure|haan ji|ji haan|haan|theek hai'
const DO_IT = 'go ahead|do it|proceed|confirm(?: it| order| the order)?|order(?: it)?|place it|place (?:the |my )?order|(?:order )?kar do'
const CLEAR_YES = new RegExp(`^(?:(?:${YES})(?: please)?(?: (?:${DO_IT}))?|(?:please )?(?:${DO_IT}))(?: please)?$`)

/** True only when the whole message is an approval. "Yes, but make it two" is a change, not a yes. */
export function isClearYes(text: string): boolean {
  if (text.includes('?')) return false
  return CLEAR_YES.test(text.toLowerCase().replace(/[.,!]+/g, ' ').replace(/\s+/g, ' ').trim())
}

export type StatedLimits = { avoid_allergens: Allergen[]; untracked: string[]; max_total?: number; max_eta_minutes?: number }

const AT_MOST = '(?:under|below|within|less than|at most|not more than|no more than|max(?:imum)?|up ?to)'
const MINUTES = '(?:minutes?|mins?)\\b'
const PRICE = [
  new RegExp(`(?:${AT_MOST}|budget(?: is| of|:)?)\\s*(?:₹|rs\\.?|inr)?\\s*(\\d[\\d,]*)(?!\\d|\\s*(?:${MINUTES}|each|per\\b|hours?))`),
  /(?:₹|rs\.?\s*)?(\d[\d,]*)\s*(?:rupees\s*|rs\s*)?(?:max\b|se kam|ke andar|tak\b)/,
]
const TIME = [new RegExp(`(?:\\bin|${AT_MOST})\\s*(\\d+)\\s*${MINUTES}(?!\\s*ago)`), new RegExp(`(\\d+)\\s*${MINUTES}\\s*(?:max|mein\\b|ke andar)`)]

/** "no paneer" is a dislike, so after "no" only the allergen's own name counts. After "allergic to", any food does. */
const OWN_NAMES = new Set([...ALLERGENS, 'nut', 'milk', 'lactose', 'wheat', 'soya', 'groundnut', 'doodh', 'gehu', 'mungfali', 'moongfali', 'anda', 'ande'])
const ownName = (food: string) => OWN_NAMES.has(food.replace(/[\s-]+/g, '_').replace(/s$/, ''))

const FILLER = new Set(['a', 'an', 'any', 'anything', 'no', 'my', 'the', 'food', 'severe', 'bad', 'have', 'has', 'is', 'nothing', 'some', 'these', 'other', 'of', 'mild', 'serious', 'this', 'that', 'it'])

/** The allergen at the start of the text ("tree nuts please"), with the words that name it. */
function leadingFood(text: string): string | undefined {
  const words = text.trim().split(/\s+/)
  return [words.slice(0, 2).join(' '), words[0]!].find(w => w && allergensFor(w))
}

export function readLimits(message: string): StatedLimits {
  const text = message.toLowerCase().replace(/[’]/g, "'")
  const avoid = new Set<Allergen>()
  const untracked = new Set<string>()
  const add = (food: string) => { for (const a of allergensFor(food) ?? []) avoid.add(a) }
  const listItems = (list: string) => list.split(/,|&|\/|\band\b|\bor\b|\baur\b/).map(s => s.trim().replace(/^(?:no|any|all) /, '')).filter(Boolean)

  for (const sentence of text.split(/[.;!?\n]|\bbut\b/)) {
    for (const m of sentence.matchAll(/(\bnot )?\ballerg(?:ic|y) to (.+)/g)) {
      if (m[1]) continue
      for (const [i, item] of listItems(m[2]!).entries()) {
        const food = leadingFood(item)
        const words = item.split(/\s+/)
        if (food) add(food)
        // Later items count only when they are short: "fish and mustard", not "fish and I want a biryani".
        else if (!FILLER.has(words[0]!) && (i === 0 || words.length <= 2)) untracked.add(words[0]!)
      }
    }
    for (const m of sentence.matchAll(/(\bno )?\b((?:[a-z]+[ -])?[a-z]+)(?: se)? allerg(?:y|ies)\b/g)) {
      if (m[1]) continue
      const food = m[2]!.replace(/ se$/, '') // "kaju se allergy"
      const last = food.split(/[ -]/).at(-1)!
      if (food.startsWith('no ')) continue
      if (allergensFor(food)) add(food)
      else if (allergensFor(last)) add(last)
      else if (!FILLER.has(last)) untracked.add(last)
    }
    for (const m of sentence.matchAll(/(?:\bno|\bwithout|\bavoid|(?:can't|cannot|can not|don't) (?:have|eat)|\bbina) (.+)/g)) {
      for (const item of listItems(m[1]!)) {
        const food = leadingFood(item)
        if (!food || !ownName(food) || /^\S+(?: \S+)? allerg/.test(item)) break
        add(food)
      }
    }
    // "peanut-free", and Hinglish: "mungfali ke bina", "anda nahi khata", "peanut mat dalna"
    for (const m of sentence.matchAll(/\b((?:tree[ -])?[a-z]+)(?:[ -]free| ke bina| mat| nahin?)\b/g)) if (ownName(m[1]!)) add(m[1]!)
  }

  const number = (patterns: RegExp[]) => {
    const found = patterns.map(p => text.match(p)?.[1]).find(Boolean)
    return found ? Number(found.replaceAll(',', '')) : undefined
  }
  const max_total = number(PRICE)
  const max_eta_minutes = /\b(?:in|within|under) half an hour/.test(text) ? 30 : /\b(?:in|within|under) an hour/.test(text) ? 60 : number(TIME)
  return { avoid_allergens: [...avoid], untracked: [...untracked], ...(max_total && { max_total }), ...(max_eta_minutes && { max_eta_minutes }) }
}
