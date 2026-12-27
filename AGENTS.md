# AGENTS.md

Betting tournament service: bet events come in from RabbitMQ, a leaderboard goes out over HTTP. NestJS 12, Prisma 7, PostgreSQL, ESM.

Read [DECISIONS.md](DECISIONS.md) before changing a business rule, the event contract or the retry policy. A change to one of them updates its entry in the same commit.

## Checks

A change is done when `npm run check` passes. It needs a running Docker, because the end-to-end tests start their own PostgreSQL and RabbitMQ.

`npm run lint:fix` formats the code and sorts the imports. Keep Prisma clients named `prisma` or `tx`: `no-floating-prisma.grit` finds a missing `await` by these names.

One end-to-end file: `npx vitest run --project e2e delivery`.

## Invariants

- **The ledger and the totals agree.** `bets` and `player_scores` change in one transaction, and for every player `player_scores.points` equals the sum of `points` over their bets that are not rolled back.
- **Handlers commute.** `settle` and `rollback` give the same standings for any order, repetition or parallelism. New state must keep this true; extend `test/concurrency.e2e-spec.ts` with it.
- **Locks go bet first, player second.** The opposite order can deadlock.
- **Money is `Decimal`, points are `bigint`.** `number` appears only in the HTTP response.
- **An event is acknowledged after its effect is durable**: the commit, or the broker's confirm for the dead letter queue.
- **`UnprocessableEventError` means a retry cannot help.** Throw it for a wrong event. Every other error is retried.

## Tests

End-to-end tests publish events and read `GET /leaderboard`, through `Service` in `test/harness.ts`. `Service.handle()` returns once its events are processed, which relies on `prefetch: 1`. With a higher prefetch, poll with `vi.waitFor`.

Pure logic, such as points and schemas, has unit tests next to the code.

## Gotchas

- `useImportType` is off in `biome.json`. NestJS injects by the class it finds at runtime, and `import type` removes it, so the application would not start.
- `src/generated/prisma` is generated. After editing `prisma/schema.prisma` run `npx prisma generate` and add a migration.
- `prisma` and `@prisma/client` stay on 7. The `latest` tag of `prisma` is 8, which has no `migrate deploy`.
- RabbitMQ refuses to redeclare a queue with other arguments. After changing `RETRY_DELAY_MS`, delete `tournament.bets.retry` once it is empty. The same goes for changing the queue arguments in `topology.ts`.
- `tournament.bets` is declared where the consumer subscribes and not in `topology.ts`, so that the consumer can restore it after a broker reset. The subscription does not use `@RabbitSubscribe`, because the decorator blocks the start until the broker answers. `amqplib` cannot encode message headers above 64 KB and the publish then never settles, so cap whatever goes into a header.
- `ui/index.html` has its own list of rule checks with literal results. Update it with a scoring rule or the EUR rate.
- On shutdown the consumer drains in `beforeApplicationShutdown`, and Prisma disconnects later, in `onApplicationShutdown`. Moving Prisma to `onModuleDestroy` breaks events in progress.
