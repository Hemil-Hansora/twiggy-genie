# Twiggy Genie

Order from 120 restaurants across six Indian cities through a browser or an MCP client. The repository includes the supplied catalogue, 3,000 dishes and 40 evaluation intents.

## Hosted demo

[Open Genie](https://fb723de1174e06.app.lhr.life) or connect your MCP client to `https://fb723de1174e06.app.lhr.life/mcp`. This temporary tunnel depends on the workspace host and its domain can rotate. Use the same origin for the evaluation token endpoint.

## Run locally

Use Node 24 or newer. From the repository root:

```sh
npm ci
npm start
```

Open http://localhost:4317 and select **My profile** to sign up, log in or start a guest session. Choose a city, diet, allergens and budget. For address-specific ETA, enter coordinates alongside the delivery address. Saving a replacement profile empties the cart.

Try “something spicy under ₹300”, then “make it two”. Genie shows the cart and asks for confirmation. “Yes” places the order when the preview is valid. Orders above ₹2,000 need a second yes. The cart panel refreshes after each turn. Tracking updates arrive in the conversation. Browsers supporting speech recognition expose a Dictate button and speak subsequent replies.

## Connect an MCP client

Set BASE to the local server or the HTTPS deployment origin. This issues a fresh test user and a bearer valid for 24 hours:

```sh
BASE=http://localhost:4317
TOKEN=$(curl -fsS "$BASE/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' | jq -r .token)
npx @modelcontextprotocol/inspector --cli "$BASE/mcp" --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list
```

Configure remote clients for Streamable HTTP at `/mcp` with an Authorization bearer header. MCP Inspector CLI was used to discover all eight tools. Each tool also accepts JSON at `POST /api/<tool_name>` with the same bearer.

| Tool | Main inputs |
| --- | --- |
| search_restaurants | Optional query, cuisine, veg, diet, min_rating, max_price, max_eta, min_spice, max_spice, exclude_allergens |
| get_menu | restaurant_id and optional filters |
| add_to_cart | dish_id, quantity, mode (add/set/remove), optional replace_dish_id |
| view_cart | Empty object |
| preview_order | Empty object. Returns cart, total, confirmation_id and expires_at in epoch milliseconds |
| place_order | confirmation_id, plus confirm_high_value after separate approval for totals above ₹2,000 |
| track_order / cancel_order | order_id |

Diets are veg, jain, eggetarian and nonveg. Supported allergen labels are peanut, tree_nut, dairy, egg, shellfish, soy and gluten. Budget is a hard cart ceiling. Search prices are per portion. Genie divides the remaining budget by the requested quantity before searching.

## Evaluation

With the server running, use `npm run eval`. Set BASE_URL to test another origin. Run `npm test` for direct commerce checks covering confirmation expiry, replay, invalidation, ownership, dietary restrictions, closed restaurants, cancellation timing and status progression.

| Supplied first-turn intents | Passed | Measured constraint violations | Average MCP calls | Mean chat latency (localhost) | Model cost |
| --- | --- | --- | --- | --- | --- |
| 40 | 34 (85%) | 0 | 2.75 | 21 ms | $0 |

Each case creates a fresh profile, submits the supplied text to the real chat endpoint and inspects the resulting cart. The evaluator checks profile restrictions, sampled outcome flags and premature placement. The timing covers the chat request and its MCP round trips. These checks do not measure unrestricted language understanding or production network latency.

Misses were intents 5, 6, 15, 20, 29 and 34. Genie asked for alternatives when the named restaurant or eligible local dish could not be found. The scorer counts those as misses where the expected outcome calls for a specific selection or high-value prompt. Genie uses a deterministic English intent parser. Supported phrases include dish and cuisine searches, quantity edits, milder swaps and checkout confirmation. Open-ended paraphrases and complex compound requests have limited coverage.

## Deployment

The Dockerfile runs the app as an unprivileged user. Mount a durable volume at /data and route HTTPS to port 4317:

```sh
docker build -t twiggy-genie .
docker run -p 4317:4317 -v twiggy-data:/data twiggy-genie
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the commerce and trust boundaries, simulator and persistence model.
