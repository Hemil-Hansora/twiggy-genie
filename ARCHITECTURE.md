# Architecture

One Node process hosts the web UI, JSON commerce API and stateless Streamable HTTP MCP transport. Genie uses the official SDK client over loopback HTTP. Third-party clients call the same endpoint and handlers. The browser receives newline-delimited JSON tool events and a final response. After checkout, a bearer-authenticated SSE stream pushes status changes into chat.

## State and trust boundaries

The catalogue is immutable. Only allowlisted restaurant fields reach MCP clients. Restaurant descriptions are discarded during loading. Dish records supply the authoritative prices, diet labels and allergens. Search and cart writes intersect request filters with the signed-in user's profile. ETA uses prep time plus 2.5 minutes per kilometre, with a local planar distance approximation. Coordinates default to the profile city's centre. Open status follows the dataset snapshot.

SQLite stores password hashes, expiring hashed bearer sessions, and one transactional commerce document per user. Every operation gets its user ID from authentication. A synchronous SQLite transaction covers validation, cart mutations and order creation. An exception rolls the transaction back. Profile replacement clears the cart and outstanding preview. A five-minute single-use preview is invalidated by cart changes. High-value orders require a separate second confirmation in Genie. External MCP clients are responsible for collecting human consent before sending the confirmation arguments.

Order state follows elapsed wall-clock time since placement, advancing every 30 seconds. Reads compute the current status even after server downtime. Cancellation is available until preparation starts.

## Operational scope

Use one application replica with a persistent local SQLite volume. Set PORT and DB_PATH at deployment. Terminate HTTPS at the host or reverse proxy and disable buffering for chat and tracking. Public deployment should rate-limit account creation, login and the intentionally unauthenticated evaluation token issuer. There is no payment processor or real restaurant dispatch.
