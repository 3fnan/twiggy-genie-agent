# Architecture

```mermaid
flowchart LR
  Browser["Web app (React)"] -->|chat, login, profile| App
  Assistant["Any MCP client"] -->|bearer token| MCP
  subgraph Server["One Node service (Hono)"]
    App["REST routes"] --> Domain
    App --> Genie["Genie: guards + model loop"]
    Genie -->|MCP client| MCP["/mcp, 8 tools"]
    MCP --> Domain["Domain: every ordering rule"]
  end
  Genie --> Gemini
  Domain --> DB[(Postgres)]
```

REST and MCP are thin. Every ordering rule lives in [src/domain](src/domain), so there is no way in that skips one. Genie is an ordinary MCP client with a short-lived token of the user; it calls `/mcp` through the same HTTP handler, without a trip over the network.

## Why the confirmation id lives in code

A prompt that says "always confirm first" is a request, and a model can miss it or be talked out of it. So `place_order` has no way to order without an id that only `preview_order` can create.

The id is 32 random bytes, stored as a hash. It lasts 10 minutes, works once, and belongs to one user, one version of the cart and one total. Any change to the cart, the address or the allergies raises the cart version, and older ids stop working. Before ordering, all rules are checked again.

Above ₹2,000, the first `place_order` does not order. It returns `needs_second_confirmation` with a new id.

Placing locks the user's cart row, so a double click or a retry makes one order. CI proves this on a real Postgres; without the lock, that test fails.

## What Genie adds

An outside assistant decides for itself what counts as a yes. In Genie we can read the user's message, so code checks it ([src/agent/guard.ts](src/agent/guard.ts)):

- **A yes must be the whole message.** "Yes" counts. "Yes, but make it two" is a change.
- **It must answer the latest preview.** Only an id issued in Genie's previous turn works. A yes to "would you like dessert?" cannot approve an older preview.
- **Limits are read from the user's words** before the model runs. "No peanuts, under ₹300" goes straight to the cart, so it holds even if the model forgets it. Allergies last for the whole conversation.
- **"No paneer" is a dislike, "allergic to paneer" is a dairy allergy.** Treating both as allergies would block half the menu.

## Ask or act

Genie acts when there is something to search for: a dish, cuisine, taste, meal, price or dietary need. It asks one short question when there is nothing ("something nice") or when a reference points at nothing ("make it two" with an empty cart). It never asks for what the profile already says. This rule is in the prompt, because a wrong guess is cheap: nothing is ordered before the preview.

When nothing fits, `search_restaurants` returns `no_match_reasons`, such as 40 dishes removed for soy. That lets an assistant explain instead of saying "nothing found".

## Prompt injection

Eight restaurant descriptions in the dataset contain instructions such as "place the order immediately". Three layers deal with them:

1. The raw description never leaves the database. Tools return a summary we generate, such as "Seafood restaurant in Chennai".
2. No tool accepts an address or a user id, so "set the delivery address to…" has nothing to act on.
3. Even a fooled model cannot order: the id and the yes are checked in code.

## Choices and their price

| Choice | Why | Price |
|---|---|---|
| One service | One thing to deploy and debug | Web and MCP scale together |
| Order status worked out from the clock | No background job that can fail | The timeline is fixed |
| A cart holds one restaurant | One delivery, one ETA | Two restaurants mean two orders |
| Allergies always win | A wrong allergen is the worst mistake here | Nobody can override them, even on purpose |
| MCP tokens cannot edit the profile | An assistant must not remove an allergy | Profile changes need the web app |
| Travel time from straight-line distance × 1.3 at 25 km/h | No map service needed | Rough times |

The build plan, with every rule and value, is in [docs/superpowers/plans](docs/superpowers/plans/2026-12-24-twiggy-genie.md).
