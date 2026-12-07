-- CreateTable
CREATE TABLE "tool_costs" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "category" VARCHAR(80) NOT NULL,
    "kind" VARCHAR(20) NOT NULL DEFAULT 'abbonamento',
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'EUR',
    "period" VARCHAR(10) NOT NULL DEFAULT 'mese',
    "renews_on" DATE,
    "provider" VARCHAR(20),
    "url" VARCHAR(500),
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tool_costs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tool_costs_active_category_idx" ON "tool_costs"("active", "category");
