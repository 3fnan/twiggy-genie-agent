import { boolean, doublePrecision, index, integer, json, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import type { Allergen, Diet } from '../domain/rules.ts'

// Column keys are snake_case so rows match the dataset files and the MCP output without any mapping.

const time = () => timestamp({ withTimezone: true })
const createdAt = () => time().notNull().defaultNow()

export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().unique(), // null for eval users
  password_hash: text(),
  created_at: createdAt(),
})
const userId = () => uuid().notNull().references(() => users.id, { onDelete: 'cascade' })

export const profiles = pgTable('profiles', {
  user_id: userId().primaryKey(),
  city: text().notNull(),
  address: text().notNull(),
  lat: doublePrecision().notNull(),
  lng: doublePrecision().notNull(),
  diet: text().$type<Diet>().notNull(),
  allergens: text().array().$type<Allergen[]>().notNull().default([]),
  budget: integer().notNull(),
})

export const tokens = pgTable('tokens', {
  id: uuid().primaryKey().defaultRandom(),
  user_id: userId(),
  kind: text().$type<'session' | 'mcp'>().notNull(),
  label: text().notNull(),
  token_hash: text().notNull().unique(),
  expires_at: time().notNull(),
  created_at: createdAt(),
}, t => [index().on(t.user_id)])

export const restaurants = pgTable('restaurants', {
  id: text().primaryKey(),
  name: text().notNull(),
  city: text().notNull(),
  cuisine: text().notNull(),
  description: text().notNull(), // may contain prompt injections: never return it
  lat: doublePrecision().notNull(),
  lng: doublePrecision().notNull(),
  rating: doublePrecision().notNull(),
  open_hours: text().notNull(),
  is_open: boolean().notNull(),
  price_band: integer().notNull(),
}, t => [index().on(t.city)])

export const dishes = pgTable('dishes', {
  id: text().primaryKey(),
  restaurant_id: text().notNull().references(() => restaurants.id),
  name: text().notNull(),
  veg_type: text().$type<'veg' | 'egg' | 'nonveg'>().notNull(),
  jain_friendly: boolean().notNull(),
  spice_level: integer().notNull(), // 0 to 5: the dataset README says 1 to 5, but 430 dishes have 0
  allergens: text().array().$type<Allergen[]>().notNull(),
  price: integer().notNull(),
  prep_minutes: integer().notNull(),
  rating: doublePrecision().notNull(),
}, t => [index().on(t.restaurant_id)])

export const carts = pgTable('carts', {
  id: uuid().primaryKey().defaultRandom(),
  user_id: userId().unique(),
  version: integer().notNull().default(0),
  avoid_allergens: text().array().$type<Allergen[]>().notNull().default([]),
  max_total: integer(),
  max_eta_minutes: integer(),
})

export const cartItems = pgTable('cart_items', {
  cart_id: uuid().notNull().references(() => carts.id, { onDelete: 'cascade' }),
  dish_id: text().notNull().references(() => dishes.id),
  quantity: integer().notNull(),
}, t => [primaryKey({ columns: [t.cart_id, t.dish_id] })])

export const confirmations = pgTable('confirmations', {
  id: uuid().primaryKey().defaultRandom(),
  id_hash: text().notNull().unique(),
  user_id: userId(),
  cart_version: integer().notNull(),
  total: integer().notNull(),
  is_second: boolean().notNull().default(false),
  expires_at: time().notNull(),
  used_at: time(),
})

export const orders = pgTable('orders', {
  id: uuid().primaryKey().defaultRandom(),
  user_id: userId(),
  confirmation_id: uuid().notNull().unique().references(() => confirmations.id),
  restaurant_id: text().notNull().references(() => restaurants.id),
  total: integer().notNull(),
  eta_minutes: integer().notNull(),
  address: text().notNull(),
  placed_at: createdAt(),
  cancelled_at: time(),
}, t => [index().on(t.user_id)])

export const orderItems = pgTable('order_items', {
  order_id: uuid().notNull().references(() => orders.id, { onDelete: 'cascade' }),
  dish_id: text().notNull().references(() => dishes.id),
  name: text().notNull(),
  price: integer().notNull(),
  quantity: integer().notNull(),
}, t => [primaryKey({ columns: [t.order_id, t.dish_id] })])

export const conversations = pgTable('conversations', {
  id: uuid().primaryKey(),
  user_id: userId(),
  // Allergies said in this chat. They outlive single orders, unlike the limits on the cart.
  avoid_allergens: text().array().$type<Allergen[]>().notNull().default([]),
  untracked_allergies: text().array().notNull().default([]),
  created_at: createdAt(),
}, t => [index().on(t.user_id)])

export const messages = pgTable('messages', {
  id: uuid().primaryKey().defaultRandom(),
  conversation_id: uuid().notNull().references(() => conversations.id, { onDelete: 'cascade' }),
  role: text().$type<'user' | 'assistant'>().notNull(),
  parts: json().$type<unknown[]>().notNull(),
  created_at: createdAt(),
}, t => [index().on(t.conversation_id)])
