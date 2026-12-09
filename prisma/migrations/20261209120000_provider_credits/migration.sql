-- CreateTable
CREATE TABLE "provider_credits" (
    "provider" VARCHAR(20) NOT NULL,
    "amount_usd" DECIMAL(10,2) NOT NULL,
    "as_of" DATE NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "provider_credits_pkey" PRIMARY KEY ("provider")
);
