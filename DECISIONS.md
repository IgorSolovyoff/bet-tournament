# Decisions

The questions the assignment left open, what was decided and why. Each one names what would change the answer.

## Rules of the tournament

### 1. What is "1 USD of a won bet": the payout, the profit or the stake?

**Decision.** The payout, `winAmount`, and only when `winAmount > stake`.

**Why.** `winAmount` is the closest match to the wording. But a payout is not always a win: a voided bet returns the stake, and `winAmount` then equals `stake`. Without the condition, players would earn points by betting on matches that get cancelled. A partial refund (`winAmount < stake`) is not a win either.

**Cost.** There is a step at the boundary: a 10 USD bet that pays 10.01 earns 10 points, and one that pays 10.00 earns none. Scoring the profit (`winAmount - stake`) would remove the step, but the assignment does not describe that formula.

### 2. What happens to a fraction of a dollar?

**Decision.** Round down per bet, after conversion: 10.99 USD gives 10 points.

**Why.** "For every 1 USD" means whole dollars. Rounding per bet makes every award an integer that a rollback can return exactly, and each one can be explained on its own.

**Cost.** Many wins under 1 USD add up to nothing. Rounding the player's sum would fix that, but one rollback could then change the total by a different number than its bet added.

### 3. What if the rate changes?

**Decision.** The rate is applied once, when the event is processed, and stored with the bet. Rates are read at startup. Old bets are not recalculated.

**Why.** A leaderboard that moves without new bets looks broken. The stored rate makes each award auditable.

**Cost.** A retry or a late delivery after a rate change uses the new rate. Accounting normally takes the rate of the transaction date, here `settledAt`. That needs a history of rates, which a config file does not have.

### 4. What does `bet.rollback` look like, and what if it comes first?

**Decision.** The same schema is accepted, but only `betId` is read. A rollback is final. If it comes before `bet.settled`, it is remembered, and the settlement then earns nothing.

**Why.** The assignment gives one schema for all events, and the ledger already knows the rest. RabbitMQ does not guarantee order between parallel consumers or after a retry, so an early rollback is normal and not an error. Dropping it would leave points for a cancelled bet forever.

**Cost.** A rollback with a mistyped `betId` leaves a row that nothing will ever match. Some wallet APIs answer an unknown rollback with an error instead, but a queue has no caller to answer.

A rollback marks the row of the bet as rolled back. A ledger of money would add a reversing entry and never change a row. Points are not money, a bet is rolled back at most once, and its original values stay in the row, so a second entry would add nothing here.

### 5. What if the same bet is settled twice?

**Decision.** The first version counts. An exact repeat is ignored. A repeat with other values changes nothing and goes to the dead letter queue.

**Why.** Delivery is at least once, so repeats are expected. The events carry no version, so there is no reliable way to tell a correction from a stale copy. Only a person can, and a warning in the log is easy to miss. Payment APIs such as Stripe also refuse a repeated key with other parameters.

**Would change if** the producer started to correct settlements. That needs a version field or a separate event.

### 6. Who is higher when points are equal?

**Decision.** Whoever reached the total earlier, judged by the `settledAt` of the player's latest bet that still counts, then `playerId`. Every rank is unique.

**Why.** Prizes need unique places. `settledAt` depends on the game, while the processing time depends on queue delays. After a rollback the time is found again among the remaining bets, so the result does not depend on the order of events.

### 7. Does the tournament have a start and an end?

**Decision.** Not in this version. There is one tournament that is always open.

**Why.** The assignment does not mention dates. `settledAt` is stored for every bet, so a period can be added and applied to past data.

### 8. What if `X-Player-Id` is missing, or the player is unknown?

**Decision.** A missing or blank header gives 400. A player without points gets the top and `rank: null, points: 0`.

**Why.** The assignment makes the player's position part of the response, so a request without a player is a client error. A player who has not won yet is an ordinary case, not a 404. The header is trusted: authentication is expected to happen in front of the service.

## The data contract

### 9. In what form do amounts and dates come?

**Decision.** Amounts are in major units, a JSON number or a decimal string, not negative, with up to 15 integer and 18 fraction digits. All arithmetic is decimal. `settledAt` is ISO 8601 with seconds and an offset written as `Z` or `+02:00`, not earlier than 1970. A currency code has up to 16 characters. Identifiers are strings of up to 128 characters without control characters, and `X-Player-Id` is read as UTF-8.

**Why.** The schema has no types. Accepting both forms of an amount costs little and avoids rejecting a reasonable producer. Binary floats would lose points: `0.29 * 100` is 28.999999999999996. A date without an offset is ambiguous, so it is rejected instead of guessed.

### 10. What happens to an event that cannot be processed?

**Decision.** Events that are wrong in themselves (broken JSON, invalid fields, unknown currency, another version of a recorded bet) go straight to the dead letter queue with the reason. Any other failure is retried every 5 seconds for 5 minutes, then goes there too.

**Why.** Retrying a wrong event only delays the others. A database outage, on the other hand, passes by itself, and dead-lettering everything during a short one would create manual work. An unknown currency is treated as an error even on a lost bet, because it means the config is incomplete.

**Cost.** After an outage longer than 5 minutes, or after a missing rate is added, someone has to move the messages back. They are kept unchanged and carry their type in a header, so "Move messages" to `tournament.bets` in the RabbitMQ console is enough, and doing it twice is harmless. `compose.yaml` enables the shovel plugin that this button needs.

The delay between retries is fixed. Growing delays with a random part are the usual advice, because they spare a dependency that many clients overload. Here the only client is this consumer, limited by its prefetch, and one fixed delay needs one retry queue instead of several.

## Technology

### 11. How is the leaderboard computed?

**Decision.** A table of totals, updated in the same transaction as the ledger of bets.

**Why.** Summing all bets on every request gets slower as the tournament goes on. Redis sorted sets give fast ranks but add a second store that can disagree with the first. With one transaction, the total always matches the ledger.

**Measured** on 1,000,000 players on a laptop: the top 100 takes under 1 ms from the index. The rank is a count of the players ahead, about 20 ms for a player in the middle.

**Would change if** ranks were requested very often for millions of players. A short cache comes first, Redis after that.

### 12. How is it kept correct when events are processed in parallel?

**Decision.** `INSERT ... ON CONFLICT DO NOTHING` on `betId` decides who counts the bet. Totals change through atomic updates. A rollback locks the player's row before it looks for the latest remaining bet. Locks are always taken in the order bet, then player.

**Why.** This works for any number of consumers and instances, without depending on message order. The end-to-end tests cover it: one sends 400 bets with duplicates and rollbacks in random order, another races rollbacks against newer wins. Removing the lock makes the second one fail.

### 13. Why Prisma 7 and not 8?

**Decision.** Prisma 7.10.

**Why.** Prisma 8.0.1 was published four days before this was written, with a different migration workflow, and the NestJS documentation still recommends 7. The places Prisma cannot express, an upsert with `GREATEST` and `SELECT ... FOR UPDATE`, are two short parameterized queries.

`package.json` overrides `effect` and `mysql2`, which only the Prisma CLI uses, with versions that fix known vulnerabilities.

### 14. Why one process for the consumer and the API?

**Decision.** One application with two modules, scoring and leaderboard, that share only the database.

**Why.** It is the smallest thing that works. Neither of the two imports the other, so they can be split into two deployments when their load differs. The health check knows about both and would be split with them.

### 15. Why quorum queues?

**Decision.** All three queues are quorum queues, and the two that dead-letter do it at least once.

**Why.** RabbitMQ recommends them over classic queues when data safety matters: they are replicated in a cluster. Retries depend on dead-lettering, which in a classic queue removes the message before the next queue has confirmed it. A lost `bet.rollback` would leave points for a cancelled bet, and nobody would notice.

**Cost.** Scoring is about 15% slower in the load test: 3,200 to 3,500 events/s instead of 3,900. On one node, as in `compose.yaml`, there is no replication, only the safer dead-lettering.

### 16. Why Biome?

**Decision.** Biome formats, lints and sorts imports, in place of Prettier and oxlint.

**Why.** One dependency, one config and one command, `npm run lint`. It covers the Markdown and YAML files too.

**Cost.** Its check for a forgotten `await` is still experimental and does not recognise Prisma queries, where the mistake would lose points silently. `no-floating-prisma.grit`, a small rule for Biome, covers them. It goes by the names `tx`, `prisma`, `this.prisma` and `service.prisma`, so a client under another name is not checked.

## Beyond the assignment

### 17. What was added on top of the assignment, and why these three?

**Decision.** Once the core worked, three improvements were added. None of them changes the rules, the event contract or the leaderboard response.

1. **CI in GitHub Actions.** Every push to `main` and every pull request runs formatting, lint, types and all tests, and in a second job builds the Docker image and checks the result of the producer's scenario. The image is checked separately because it can break while the tests pass: the first build of this one did not start, as the Prisma client was generated differently inside Docker.
2. **Health checks and metrics.** The service works from a queue, so it can stop scoring while HTTP still answers. Readiness and the event counters make that visible. The details are in decisions 18 and 19.
3. **OpenAPI and a load test.** The document is generated from the code that serves the request, so a client does not have to rely on the README. The load test replaces a guess about capacity with a number that anyone can measure again with `npm run bench`.

### 18. Is the service ready when RabbitMQ is down?

**Decision.** Yes, but `degraded`. Without the database it is not ready.

**Why.** Taking an instance out of rotation helps only if it cannot answer. Without the broker the leaderboard is merely not moving, and removing every instance would turn a delay into an outage. For the same reason the service starts without the broker and subscribes when it appears. Liveness checks nothing external, because a restart does not repair a database.

### 19. Which metrics?

**Decision.** Deliveries by type and outcome, and their duration. Queue depth is left to RabbitMQ's own Prometheus endpoint.

**Why.** These show the three things that go wrong: events that need a person (`parked`), an unstable dependency (`retried`) and slow processing. An unknown event type is recorded as `unknown`, so that a broken producer cannot create endless series. `/metrics` and `/docs` have no authentication, so they should not be exposed by the public gateway.

### 20. What if a total stops matching the ledger?

**Decision.** At startup and then every hour the service compares all totals with the ledger. It reports the number of players that differ as the metric `tournament_drifted_players`, with examples in the log, and does not correct them.

**Why.** One transaction keeps the two equal as long as the code is right. The check covers the other cases: a bug or a manual edit. Correcting the total silently would hide the cause.

**Cost.** It reads the whole ledger: about 0.6 s for 2,000,000 bets on a laptop. Every instance runs it. When that becomes too much, compare only players with recent bets.

### 21. Why is there a test page?

**Decision.** `ui/index.html` is a page for trying the service by hand. It is a development tool, not a part of the service.

**Why.** It publishes to the real exchange and reads the real API, so it shows the same behaviour as a producer and a client would. nginx serves the page, the API and the RabbitMQ management API from one origin, so that neither the service nor the broker has to allow cross-origin requests.

**Cost.** Its rule checks repeat the expected results of decisions 1 to 6 by hand, so a change of a rule or of the EUR rate has to be made there too.
