import { defineCollection, z } from 'astro:content';
import { docsLoader, i18nLoader } from '@astrojs/starlight/loaders';
import { docsSchema, i18nSchema } from '@astrojs/starlight/schema';
import { docSearchI18nSchema } from '@astrojs/starlight-docsearch/schema';

// Tutorial template fields. Only tutorial pages set `tutorial:` — every field is optional for the
// rest of the docs. TutorialSchema and the OG-card endpoint
// read these off the route entry, so an author fills frontmatter once and the page, its meta tags,
// its JSON-LD, and its social card all derive from it.
const tutorial = z
  .object({
    // The bare job phrased as a verb, e.g. "stop Claude committing secrets" — used in HowTo JSON-LD.
    job: z.string(),
    difficulty: z.enum(['beginner', 'intermediate', 'advanced']).default('beginner'),
    // Human read-time / effort, e.g. "5 min".
    time: z.string(),
    // Prerequisites, kept for the HowTo JSON-LD (TutorialSchema); no longer rendered on the page.
    prerequisites: z
      .array(z.union([z.string(), z.object({ text: z.string(), link: z.string(), href: z.string() })]))
      .default([]),
    // Short label on the social card, e.g. "Security" or "Parallel work".
    ogTag: z.string().optional(),
    // Extra target keywords (kept out of the visible copy; used for meta + intent tracking).
    keywords: z.array(z.string()).default([]),
    // Page ids of sibling guides (e.g. development) for the internal-link cluster.
    related: z.array(z.string()).default([]),
  })
  .optional();

const cckitStrings = z.object({
  'cckit.copyPage': z.string(),
  'cckit.copyPage.done': z.string(),
  'cckit.footer.by': z.string(),
  'cckit.footer.cookies': z.string(),
  'cckit.footer.disclaimer': z.string(),
  'cckit.footer.love': z.string(),
  'cckit.footer.made': z.string(),
  'cckit.pipe.bench.done': z.string(),
  'cckit.pipe.bench.wait': z.string(),
  'cckit.pipe.build.done': z.string(),
  'cckit.pipe.build.wait': z.string(),
  'cckit.pipe.caption': z.string(),
  'cckit.pipe.judge.done': z.string(),
  'cckit.pipe.judge.wait': z.string(),
  'cckit.pipe.label.done': z.string(),
  'cckit.pipe.label.wait': z.string(),
  'cckit.pipe.lap': z.string(),
  'cckit.pipe.nextLap': z.string(),
  'cckit.pipe.plan.done': z.string(),
  'cckit.pipe.plan.wait': z.string(),
  'cckit.pipe.ship.done': z.string(),
  'cckit.pipe.ship.wait': z.string(),
  'cckit.pipe.trace.done': z.string(),
  'cckit.pipe.trace.wait': z.string(),
  'cckit.prompt.aria': z.string(),
  'cckit.prompt.copied': z.string(),
  'cckit.prompt.copy': z.string(),
  'cckit.prompt.failed': z.string(),
  'cckit.prompt.label': z.string(),
}).partial();

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    // sourceHash: on a Spanish page (es/), the hash of the English page it translates. The parity
    // test fails when the English page changes and the hash no longer matches (PROMPTS.md § Spanish parity).
    schema: docsSchema({ extend: z.object({ tutorial, sourceHash: z.string().optional() }) }),
  }),
  // UI strings per language (src/content/i18n/en.json, es.json): the search trigger text, the
  // DocSearch modal strings (`docsearch.*` keys) and cckit's own component text (`cckit.*` keys,
  // read with Astro.locals.t). Both files carry the same keys: docs-i18n-parity-test.sh checks it.
  i18n: defineCollection({
    loader: i18nLoader(),
    schema: i18nSchema({ extend: docSearchI18nSchema().merge(cckitStrings) }),
  }),
};
