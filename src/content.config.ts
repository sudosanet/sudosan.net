import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

const localized = z.object({ ja: z.string(), en: z.string() });

const works = defineCollection({
  loader: glob({ pattern: "*.md", base: "./src/content/works" }),
  schema: z.object({
    id: z.string().regex(/^OBJ-\d{3}$/),
    order: z.number().int(),
    name: localized,
    desc: localized,
    stack: z.array(z.string()),
    env: z.array(z.string()),
    url: z.url(),
    repo: z.url().optional(),
    // USER: demo media. Until provided, cards render a "▶ DEMO" placeholder.
    video: z.object({ mp4: z.string(), webm: z.string().optional() }).optional(),
    poster: z.string().optional(),
    /** Animated SVG cover (src/components/covers/) shown when there is no video. */
    cover: z.enum(["ringomate", "web-scouter", "pic2meas"]).optional(),
    published: z.coerce.date().optional(),
  }),
});

export const collections = { works };
