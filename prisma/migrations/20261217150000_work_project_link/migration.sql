-- AlterTable: link esterno al sito o alla demo del progetto (facoltativo)
ALTER TABLE "works" ADD COLUMN "link_url" VARCHAR(500),
ADD COLUMN "link_label_it" VARCHAR(120),
ADD COLUMN "link_label_en" VARCHAR(120);

-- Dato: Kandinsky Lab ha il suo sito. Se il lavoro non esiste ancora, non fa nulla (ci pensa il seed).
UPDATE "works" SET "link_url" = 'https://kandinsky.kansei-studio.com'
WHERE "slug" = 'kandinsky-lab' AND "link_url" IS NULL;
