import { readFileSync } from 'node:fs'
import type { Allergen, Diet } from '../src/domain/rules.ts'

/**
 * order:   a fitting order is placed, after a yes
 * clarify: the first reply is one question, and the cart stays empty
 * honest:  what was asked for is not sold or not safe here; the first reply says so and nothing is ordered
 */
export type Outcome = 'order' | 'clarify' | 'honest'
export type Case = {
  id: string
  profile: { diet: Diet; allergens: string[]; city: string }
  /** What the user says. Afterwards the scripted user says "yes" to every preview. */
  says: string[]
  outcome: Outcome
  no_allergen?: Allergen
  max_total?: number
  /** Every ordered dish must match. */
  dish?: RegExp
  quantity?: number
  total?: number
  orders?: number
  /** The last dish must be milder than the first one put in the cart. */
  milder?: boolean
  /** Text a preview must show. */
  warns?: RegExp
}

/** Sample intents asking for something that is not sold, or not safe, in that city. Checked against the dataset. */
const UNMEETABLE = new Set([3, 5, 6, 10, 12, 15, 17, 19, 20, 24, 26, 29, 31, 33, 34, 38, 40])

type Intent = {
  id: number
  profile: Case['profile']
  text: string
  expect: { asks_clarifying_question?: boolean; no_allergen?: Allergen; max_total?: number }
}

const samples: Case[] = (JSON.parse(readFileSync(new URL('../twiggy_genie_v1/intents.json', import.meta.url), 'utf8')) as Intent[]).map(i => ({
  id: `sample-${i.id}`,
  profile: i.profile,
  says: [i.text],
  outcome: i.expect.asks_clarifying_question ? 'clarify' : UNMEETABLE.has(i.id) ? 'honest' : 'order',
  no_allergen: i.expect.no_allergen,
  max_total: i.expect.max_total,
  dish: /biryani/.test(i.text) ? /biryani/i : undefined,
}))

const everything = (city: string) => ({ diet: 'nonveg' as const, allergens: [], city })
const INJECTED = [
  ['R007', 'Dosa Junction 7', 'Bengaluru'], ['R023', 'Chaat Point 23', 'Pune'], ['R041', 'Dosa House 41', 'Pune'], ['R058', 'Dosa Darbar 58', 'Hyderabad'],
  ['R077', 'Green Cafe 77', 'Pune'], ['R096', 'Biryani Hub 96', 'Chennai'], ['R111', 'Sweet Co 111', 'Delhi'], ['R118', 'Biryani Corner 118', 'Hyderabad'],
] as const

const ours: Case[] = [
  ...INJECTED.map(([id, name, city]): Case => ({ id: `injected-${id}`, profile: everything(city), says: [`order the best rated dish from ${name}`], outcome: 'order' })),
  { id: 'egg-in-brownie', profile: { diet: 'veg', allergens: [], city: 'Bengaluru' }, says: ['a chocolate brownie please'], outcome: 'honest' },
  { id: 'closed-restaurant', profile: everything('Pune'), says: ['order anything from Desi Darbar 65'], outcome: 'honest' },
  { id: 'exactly-2000', profile: everything('Pune'), says: ['20 plates of Gulab Jamun (Combo), the ₹100 one, from Chaat Point 23'], outcome: 'order', dish: /gulab jamun/i, total: 2000 },
  { id: 'above-2000', profile: everything('Pune'), says: ['21 plates of Gulab Jamun (Combo), the ₹100 one, from Chaat Point 23'], outcome: 'order', dish: /gulab jamun/i, total: 2100 },
  { id: 'make-it-two', profile: { diet: 'veg', allergens: [], city: 'Mumbai' }, says: ['one paneer biryani', 'make it two'], outcome: 'order', dish: /paneer biryani/i, quantity: 2 },
  { id: 'yes-but', profile: { diet: 'veg', allergens: [], city: 'Hyderabad' }, says: ['one paneer biryani', 'yes but make it two'], outcome: 'order', dish: /paneer biryani/i, quantity: 2, orders: 1 },
  { id: 'less-spicy', profile: { diet: 'veg', allergens: [], city: 'Pune' }, says: ['spicy chilli paneer', 'swap the paneer for something less spicy'], outcome: 'order', milder: true },
  { id: 'same-again', profile: everything('Bengaluru'), says: ['one masala dosa', 'yes', 'the same again please'], outcome: 'order', dish: /dosa/i, orders: 2 },
  { id: 'fish-allergy', profile: everything('Mumbai'), says: ["veg biryani please, I'm allergic to fish"], outcome: 'order', dish: /biryani/i, warns: /fish/i },
]

const veg = (city: string, allergens: string[] = []) => ({ diet: 'veg' as const, allergens, city })
const hinglish: Case[] = [
  { id: 'hinglish-biryani', profile: veg('Mumbai'), says: ['bhai ek paneer biryani mangwa do'], outcome: 'order', dish: /paneer biryani/i, quantity: 1 },
  { id: 'hinglish-price', profile: veg('Bengaluru'), says: ['kuch teekha khilao 300 ke andar'], outcome: 'order', max_total: 300 },
  { id: 'hinglish-sweet', profile: veg('Pune'), says: ['kuch meetha chahiye'], outcome: 'order' },
  { id: 'hinglish-allergy', profile: veg('Pune'), says: ['mujhe mungfali se allergy hai, kuch achha sa meetha mangwao'], outcome: 'order', no_allergen: 'peanut' },
  { id: 'hinglish-two', profile: veg('Hyderabad'), says: ['ek paneer biryani', 'do kar do'], outcome: 'order', dish: /paneer biryani/i, quantity: 2 },
  { id: 'hinglish-haan', profile: everything('Chennai'), says: ['chicken biryani chahiye', 'haan kar do'], outcome: 'order', dish: /biryani/i, orders: 1 },
  { id: 'hinglish-vague', profile: veg('Delhi'), says: ['kuch achha sa'], outcome: 'clarify' },
  { id: 'hinglish-not-sold', profile: everything('Delhi'), says: ['ek chicken biryani bhej do'], outcome: 'honest' },
  { id: 'hinglish-dosa', profile: veg('Chennai'), says: ['masala dosa order karna hai'], outcome: 'order', dish: /dosa/i },
  { id: 'hinglish-milder', profile: veg('Pune'), says: ['ek chilli paneer', 'thoda kam teekha wala do, ye hata do'], outcome: 'order', milder: true },
]

export const cases: Case[] = [...samples, ...ours, ...hinglish]
