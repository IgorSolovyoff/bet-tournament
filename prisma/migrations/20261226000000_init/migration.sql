-- CreateTable
CREATE TABLE "bets" (
    "id" TEXT NOT NULL,
    "player_id" TEXT,
    "currency" TEXT,
    "stake" DECIMAL(38,18),
    "win_amount" DECIMAL(38,18),
    "settled_at" TIMESTAMPTZ(3),
    "usd_rate" DECIMAL(38,18),
    "points" BIGINT NOT NULL DEFAULT 0,
    "rolled_back_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "player_scores" (
    "player_id" TEXT NOT NULL,
    "points" BIGINT NOT NULL,
    "last_scored_at" TIMESTAMPTZ(3),

    CONSTRAINT "player_scores_pkey" PRIMARY KEY ("player_id")
);

-- CreateIndex
CREATE INDEX "bets_player_id_settled_at_idx" ON "bets"("player_id", "settled_at");

-- CreateIndex
CREATE INDEX "player_scores_points_last_scored_at_player_id_idx" ON "player_scores"("points" DESC, "last_scored_at", "player_id");

