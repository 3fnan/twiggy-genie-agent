# Twiggy Genie

Order food by chatting. Twiggy is a small food-delivery backend, an MCP server any AI assistant can order through, and **Genie**, a web chat agent that uses the same MCP tools.

- **Live app:** _added at deployment_
- **MCP endpoint:** `<live app>/mcp`
- **How it works and why:** [ARCHITECTURE.md](ARCHITECTURE.md)

## Run it

You need Node 24 or newer. No database to install: without `DATABASE_URL` it uses a local file database in `.data/`.

```bash
npm install
npm run build
npm start          # http://localhost:3000
```

The chat needs a Gemini key. Copy `.env.example` to `.env` and set `GOOGLE_GENERATIVE_AI_API_KEY`. Everything else, including `/mcp`, works without it.

## Get a test token

Each call creates a fresh user and returns a bearer token that works for 7 days on `/mcp` and on the REST API.

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
# {"token": "..."}
```

`diet` is `veg`, `jain`, `eggetarian` or `nonveg`. `city` is Bengaluru, Chennai, Delhi, Hyderabad, Mumbai or Pune. `allergens` can be dairy, gluten, soy, peanut, tree_nut, egg and shellfish; everyday names such as "milk" and "prawns" work too. An allergen we cannot check gives an error instead of being ignored.

With an account in the web app, you can also create and revoke tokens under **Profile**.

## Connect an assistant

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp --transport http \
  --header "Authorization: Bearer <token>" --method tools/list
```

**Cursor** (`.cursor/mcp.json`)

```json
{ "mcpServers": { "twiggy": { "url": "http://localhost:3000/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
```

**Claude Code**

```bash
claude mcp add --transport http twiggy http://localhost:3000/mcp --header "Authorization: Bearer <token>"
```

| Tool | What it does |
|---|---|
| `search_restaurants` | Finds dishes this user can eat, and says why when nothing fits |
| `get_menu` | One full menu, with the reason for every dish the user cannot order |
| `add_to_cart` | Adds, changes or removes a dish; stores limits the user stated |
| `view_cart` | Items, total, delivery time, limits and problems |
| `preview_order` | Checks everything and returns a `confirmation_id` |
| `place_order` | Orders, only with a valid, unexpired, unused `confirmation_id` |
| `track_order` | Status of the latest or a given order |
| `cancel_order` | Works until the restaurant starts preparing |

## Test it

```bash
npm test                 # rules, API, MCP with two client versions, agent guards
npm run typecheck
npm run test:e2e         # browser test; first run: npx playwright install chromium
npm run eval             # 67 conversations against the real model; needs the key
node scripts/smoke.ts https://your-host
```

## Eval results

_Added after the first full runs._ The eval script plays all 40 sample intents and 27 cases of our own, 10 of them in Hinglish, through the real chat. It scores what was stored in carts and orders; no model judges another model. 17 of the sample intents ask for something that is not sold, or not safe, in that user's city, for example chicken biryani in Delhi. Those pass only if Genie says so and orders nothing.

## Known limits

- **A confirmation id proves that a preview was made, not that a person said yes.** In Genie, code also checks the user's own words. In someone else's assistant, that part is up to the assistant.
- **Fish, sesame and other allergies are not in the dataset.** Genie says so and adds a warning to every preview.
- Orders follow a simulated timeline: accepted after 15 seconds, delivered after 4 minutes. `SIM_SPEED` changes the pace.
- **Speak** uses the browser's own speech recognition. Chrome sends that audio to Google.
- Prices have no fees or taxes, and there is no payment.
- Rate limits are kept in memory, so they cover one server instance.
