# Bet Tournament

A NestJS service that turns bet events from RabbitMQ into tournament points and serves a leaderboard from PostgreSQL.

- 1 point for every whole USD paid out on a winning bet, converted at the rate from the config.
- `bet.rollback` takes back exactly what the bet earned.
- Duplicated, reordered and concurrent events lead to the same standings.

The reasoning behind each rule is in [DECISIONS.md](DECISIONS.md), the notes for coding agents in [AGENTS.md](AGENTS.md).

| Requirement                               | Code                                                                                                       | Tests                                                                                                          |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Points for won bets, currencies in config | [points.ts](src/tournament/points.ts), [usd-rates.json](config/usd-rates.json)                             | [points.spec.ts](src/tournament/points.spec.ts), [tournament.e2e-spec.ts](test/tournament.e2e-spec.ts)         |
| `bet.settled` and `bet.rollback`          | [tournament.service.ts](src/tournament/tournament.service.ts)                                              | [tournament.e2e-spec.ts](test/tournament.e2e-spec.ts), [concurrency.e2e-spec.ts](test/concurrency.e2e-spec.ts) |
| Reading from the queue                    | [bet-events.consumer.ts](src/tournament/bet-events.consumer.ts), [topology.ts](src/tournament/topology.ts) | [delivery.e2e-spec.ts](test/delivery.e2e-spec.ts)                                                              |
| Event schema and producer                 | [bet-events.ts](src/tournament/bet-events.ts), [producer](src/producer)                                    | [bet-events.spec.ts](src/tournament/bet-events.spec.ts), the `smoke` job in [CI](.github/workflows/ci.yml)     |
| Top 100 and the player's position         | [leaderboard.service.ts](src/leaderboard/leaderboard.service.ts)                                           | [tournament.e2e-spec.ts](test/tournament.e2e-spec.ts)                                                          |

## Run it

You need Docker.

```bash
docker compose up -d --build --wait app
docker compose run --rm producer scenario
curl -s localhost:3000/leaderboard -H 'X-Player-Id: alice'
```

The scenario sends a duplicate, a refund, a rollback, a rollback that arrives before its bet, an unknown currency and broken JSON, then prints the standings to expect. Its bet ids are fixed, so running it again changes nothing.

To try it by hand, start the test page and open <http://localhost:3001>:

```bash
docker compose up -d --wait ui
```

It shows the live leaderboard and the parked events, sends bets, rollbacks and arbitrary JSON, and has a button that checks each scoring rule against the running service.

For a larger random stream:

```bash
docker compose run --rm producer random --count 5000 --players 200
```

The RabbitMQ console is at <http://localhost:15673> (guest / guest). `docker compose down -v` removes everything, data included.

If port 3000 is taken, start with `PORT=3100 docker compose up -d --build --wait app`. `UI_PORT` does the same for the test page.

## API

Swagger UI is at <http://localhost:3000/docs>, the OpenAPI document at `/docs-json`.

### `GET /leaderboard`

| Header        | Required | Meaning                             |
| ------------- | -------- | ----------------------------------- |
| `X-Player-Id` | yes      | The player whose position to return |

```json
{
  "top": [
    { "rank": 1, "playerId": "bob", "points": 108 },
    { "rank": 2, "playerId": "carol", "points": 100 },
    { "rank": 3, "playerId": "alice", "points": 100 }
  ],
  "player": { "rank": 3, "playerId": "alice", "points": 100 }
}
```

`top` holds up to 100 players. `player.rank` is `null` while the player has no points. A missing or blank header gives 400.

## Events

Publish to the topic exchange `bets` with the event type as the routing key.

| Routing key    | Payload                                                      |
| -------------- | ------------------------------------------------------------ |
| `bet.settled`  | `{ betId, playerId, currency, stake, winAmount, settledAt }` |
| `bet.rollback` | The same schema; only `betId` is read                        |

- `stake` and `winAmount` are in major units (`25.5` is 25 dollars 50 cents), as a JSON number or a decimal string. Prefer strings for more than 15 significant digits, because JSON numbers lose precision beyond that.
- `winAmount` is the whole payout, the returned stake included.
- `settledAt` is ISO 8601 with seconds and an offset, such as `2026-12-26T10:00:00Z` or `2026-12-26T12:00:00+02:00`.

## How it works

```mermaid
flowchart LR
  P[Producer] -->|bet.settled, bet.rollback| X((bets))
  X --> I((inbox)) --> Q[tournament.bets]
  Q --> C[Consumer]
  C -->|one transaction| DB[(bets + player_scores)]
  C -->|temporary failure| R[tournament.bets.retry]
  R -->|after RETRY_DELAY_MS| I
  C -->|bad event or retries spent| D[tournament.bets.dead]
  DB --> A[GET /leaderboard]
```

- **`bets`** is the ledger, one row per `betId`, with the rate and the points it was given. Its primary key makes scoring idempotent.
- **`player_scores`** is the running total, updated in the same transaction. An index in leaderboard order serves the top 100.
- **Messages** are acknowledged only after the transaction commits, or after the broker confirms the copy in the dead letter queue. That copy carries the headers `x-event-type`, `x-error` and `x-attempts`.

## Operations

| Endpoint            | Answer                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health/live`  | 200 while the process runs                                                                                                                  |
| `GET /health/ready` | 503 without the database; 200 with `status: degraded` without RabbitMQ or without a consumer, because the leaderboard can still be served   |
| `GET /metrics`      | Prometheus: `bet_events_total{type,outcome}`, `bet_event_duration_seconds{type}`, `tournament_drifted_players`, and Node.js process metrics |

`outcome` is `processed`, `retried` or `parked`. Alert on any increase of `parked`: each one is an event that needs a person. Alert also on `tournament_drifted_players` above zero: a total no longer matches the ledger.

### Load

One instance with the default configuration, everything in Docker on one MacBook (Apple M4 Pro), measured with `npm run bench -- --bets 20000`:

| Measurement                                    | Result                                                   |
| ---------------------------------------------- | -------------------------------------------------------- |
| Burst of 24,000 events (20,000 bets)           | 3,200 to 3,500 events/s                                  |
| `GET /leaderboard`, 50 connections, 10 seconds | about 2,100 requests/s, p50 about 23 ms, p99 about 34 ms |

Two runs on one machine, meant to show the order of magnitude.

## Configuration

Rates are in [config/usd-rates.json](config/usd-rates.json): the USD value of one unit of each currency. Environment variables and their defaults are in [.env.example](.env.example). The service refuses to start on an invalid configuration.

## Development

You need Docker and an LTS version of Node.js, 22.12 or newer.

```bash
npm install
cp .env.example .env
docker compose up -d postgres rabbitmq
npm run db:migrate
npm run start:dev
```

| Command            | What it does                                                            |
| ------------------ | ----------------------------------------------------------------------- |
| `npm test`         | Unit tests: points, event schemas, configuration                        |
| `npm run test:e2e` | Events in, HTTP out, against real RabbitMQ and PostgreSQL containers    |
| `npm run check`    | Formatting, lint, types and all tests                                   |
| `npm run lint:fix` | Formats the code and applies safe lint fixes                            |
| `npm run bench`    | Load test of a running service, after `npm run build`. Adds random bets |
| `npm run produce`  | The producer without Docker, after `npm run build`                      |
