import { isClearYes, readLimits } from '../src/agent/guard.ts'

test.each(['yes', 'Yes, order', 'YES!', 'yes please', 'ok', 'go ahead', 'Yes, place the order.', 'confirm', 'haan', 'haan kar do', 'haan ji', 'order kar do'])(
  '%s approves', t => expect(isClearYes(t)).toBe(true))
test.each(['yes but make it two', 'yes?', 'no', 'not yet', 'ok what about dessert', 'haan par do kar do', 'please', '', 'yes yes no', "don't order", 'yesterday', 'order biryani', 'okay cancel it'])(
  '"%s" does not approve', t => expect(isClearYes(t)).toBe(false))

const none = { avoid_allergens: [], untracked: [] }

test('limits are read from the message itself', () => {
  expect(readLimits('something spicy under ₹300 in 30 minutes, no peanuts')).toEqual({ avoid_allergens: ['peanut'], untracked: [], max_total: 300, max_eta_minutes: 30 })
})

test.each([
  ['under 300', 300], ['below Rs. 1,500', 1500], ['max 250 rupees', 250], ['up to ₹400', 400], ['300 se kam', 300], ['₹300 max', 300], ['my budget is 350', 350],
])('price: %s', (text, max_total) => expect(readLimits(text)).toEqual({ ...none, max_total }))

test.each([
  ['within 30 minutes', 30], ['in 45 mins please', 45], ['under 20 min', 20], ['in half an hour', 30], ['within an hour', 60], ['30 min max', 30], ['30 minute mein', 30], ['20 minute ke andar', 20],
])('time: %s', (text, max_eta_minutes) => expect(readLimits(text)).toEqual({ ...none, max_eta_minutes }))

test.each([
  'two dosas under 200 each', 'I ordered 10 minutes ago', 'get me 2 biryanis', 'no onions please', 'no paneer today', 'no problem', 'I am not allergic to peanuts',
  'I have no allergies', 'no prawns', 'yes', '', 'pyaaz mat dalna', 'nahi chahiye', 'peanut chikki, spicy nahi',
])('"%s" sets nothing', text => expect(readLimits(text)).toEqual(none))

test.each([
  ['no dairy or eggs', ['dairy', 'egg']], ['without nuts', ['peanut', 'tree_nut']], ['gluten-free pasta', ['gluten']], ['nut free please', ['peanut', 'tree_nut']],
  ["I'm allergic to paneer", ['dairy']], ['allergic to tree nuts, soy and prawns', ['tree_nut', 'soy', 'shellfish']], ['I have a peanut allergy', ['peanut']],
  ["I can't have milk", ['dairy']], ['mujhe peanut se allergy hai', ['peanut']], ['allergic to peanuts and I want biryani', ['peanut']], ['avoid shellfish', ['shellfish']],
  ['no peanuts, no soy', ['peanut', 'soy']], ['bina mungfali ke kuch', ['peanut']], ['mungfali ke bina', ['peanut']], ['mujhe doodh se allergy hai', ['dairy']],
  ['anda nahi khata', ['egg']], ['mungfali mat dalna', ['peanut']], ['kaju se allergy hai', ['tree_nut']],
])('allergy: %s', (text, expected) => {
  const r = readLimits(text)
  expect(r.avoid_allergens.toSorted()).toEqual(expected.toSorted())
  expect(r.untracked).toEqual([])
})

test.each([
  ["I'm allergic to fish", ['fish'], []], ['allergic to sesame and dairy', ['sesame'], ['dairy']], ['allergic to peanuts and mustard', ['mustard'], ['peanut']], ['fish allergy here', ['fish'], []],
])('an allergy we cannot check is reported: %s', (text, untracked, avoid_allergens) => expect(readLimits(text)).toEqual({ untracked, avoid_allergens }))
