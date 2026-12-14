/**
 * Content collections: the single source of truth for projects, experience,
 * skills and site info. Every view reads from these; nothing is copied.
 *
 * Conventions (see CLAUDE.md → Content):
 * - A value you can't fill from a real source is a string starting with "TODO:".
 *   Non-string fields that may be unknown accept a TODO via `orTodo()`.
 * - An entry containing any TODO must have `status: draft`; a `ready` entry with a
 *   TODO fails the build. `npm run content:todo` lists them all.
 * - References (`reference()`) are checked for unknown ids in src/lib/content.ts,
 *   because Astro itself only resolves them to `undefined`.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineCollection, reference } from 'astro:content';
import { file, glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { HOUSE_COLORS } from './lib/palette';

// ── Shared helpers ──────────────────────────────────────────────────────────

const TODO_PREFIX = 'TODO:';
const todo = z.string().startsWith(TODO_PREFIX, 'TODO values start with "TODO:"');

/** A non-string field that may be unknown: either the real value or a "TODO: …" string. */
const orTodo = <T extends z.ZodType>(schema: T) => z.union([schema, todo]);

const kebab = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'kebab-case');
const yearMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'YYYY-MM');
const status = z.enum(['draft', 'ready']);

/** A file in public/, written relative to it (no leading "/"), that must exist. Use withBase() to link it. */
const publicFile = z
  .string()
  .refine((p) => !p.startsWith('/'), 'path is relative to public/ (no leading "/")')
  .refine((p) => existsSync(resolve('public', p)), 'file not found in public/');

/** Paths of every string in `value` that starts with "TODO:". */
function todoPaths(value: unknown, path: (string | number)[] = []): (string | number)[][] {
  if (typeof value === 'string') return value.startsWith(TODO_PREFIX) ? [path] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => todoPaths(v, [...path, i]));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => todoPaths(v, [...path, k]));
  }
  return [];
}

/** A `ready` entry may not contain any TODO. */
function noTodoWhenReady(data: { status: 'draft' | 'ready' }, ctx: z.RefinementCtx) {
  if (data.status !== 'ready') return;
  for (const path of todoPaths(data)) {
    ctx.addIssue({ code: 'custom', path, message: 'status is "ready" but this field is still TODO (set status: draft)' });
  }
}

// ── short panel text ────────────────────────────────────────────────────────
/** A bullet for a panel: at most SHORT_WORDS words (`**…**` marks a key number, shown in the accent). */
const SHORT_WORDS = 18;
const shortLine = z
  .string()
  .min(1)
  .refine((s) => s.replace(/\*\*/g, '').trim().split(/\s+/).length <= SHORT_WORDS, `at most ${SHORT_WORDS} words`);
/**
 * The scannable version a chapter panel or station card shows (round 4, approved 2026-12-14): one summary line and at
 * most 3 bullets, condensed from the entry's own text (never new facts). The full text stays for /list/ and the case
 * study. `card`: a station card's bullets where they differ (CAIR's card shows its stats, so its bullets skip them).
 */
const short = z
  .strictObject({
    summary: z.string().min(1).optional(),
    bullets: z.array(shortLine).max(3).default([]),
    card: z.array(shortLine).max(3).optional(),
  })
  .optional();

/**
 * A teaser's extras (round 5, approved 2026-12-14): one accent stat line, only for a real result from the entry's own
 * text, and up to 4 chips (skills; a project's must be in its stack). The teaser stays calm: nothing else.
 */
const teaser = z
  .strictObject({
    stat: z.string().min(1).max(52).optional(),
    chips: z.array(reference('skills')).max(4).default([]),
  })
  .optional();

// ── projects ────────────────────────────────────────────────────────────────
// One Markdown file per project in src/content/projects/<slug>.md; the body is the write-up.

const projects = defineCollection({
  loader: glob({ base: './src/content/projects', pattern: '**/*.{md,mdx}' }),
  schema: ({ image }) => {
    const imageMedia = z.strictObject({
      kind: z.literal('image'),
      src: image(),
      alt: z.string().min(1),
    });
    const videoMedia = z.strictObject({
      kind: z.literal('video'),
      src: z.strictObject({ mp4: publicFile, webm: publicFile }),
      poster: publicFile,
      /** Describes what the video shows; used as its accessible label. */
      alt: z.string().min(1),
    });

    return z
      .strictObject({
        title: z.string().min(1),
        /** Must equal the file name. It is also the entry id that references use. */
        slug: kebab,
        tagline: z.string().min(1).max(120),
        tier: z.enum(['featured', 'more']),
        /** Position within its tier, 1 = first. Unique per tier. */
        order: z.int().positive(),
        year: orTodo(z.int().min(2015).max(2030)),
        summary: z.string().min(1),
        /** Required for featured projects. */
        problem: z.string().min(1).optional(),
        /** Required for featured projects. */
        role: z.string().min(1).optional(),
        /** At least one for featured projects. */
        highlights: z.array(z.string().min(1)).default([]),
        stack: z.array(reference('skills')).min(1),
        links: z.strictObject({
          repo: z.url().optional(),
          live: z.url().optional(),
          demo: z.url().optional(),
        }),
        media: orTodo(z.array(z.discriminatedUnion('kind', [imageMedia, videoMedia]))),
        architecture: z.strictObject({ src: image(), alt: z.string().min(1) }).optional(),
        award: z.string().min(1).optional(),
        /** The award as a short tag on the teaser, panel, list and case study ("2nd place · NASA Space Apps 2026"): only
         * with `award`, and only words from it. */
        awardTag: z.string().min(1).max(48).optional(),
        short,
        teaser,
        /**
         * The project's house in the 3D harbour. `color` is its jellybean house colour, also its accent on the
         * card and project page (required for featured projects). P4 adds position etc. here.
         */
        scene: z.strictObject({ color: z.enum(HOUSE_COLORS) }).optional(),
        status,
      })
      .superRefine((data, ctx) => {
        if (data.awardTag && !data.award) ctx.addIssue({ code: 'custom', path: ['awardTag'], message: 'needs `award`' });
        if (data.tier !== 'featured') return;
        if (!data.problem) ctx.addIssue({ code: 'custom', path: ['problem'], message: 'required for featured projects' });
        if (!data.role) ctx.addIssue({ code: 'custom', path: ['role'], message: 'required for featured projects' });
        if (!data.scene) ctx.addIssue({ code: 'custom', path: ['scene'], message: 'featured projects need scene.color' });
        if (data.highlights.length === 0) {
          ctx.addIssue({ code: 'custom', path: ['highlights'], message: 'featured projects need at least one highlight' });
        }
      })
      .superRefine(noTodoWhenReady);
  },
});

// ── experience ──────────────────────────────────────────────────────────────
// One YAML file per entry in src/content/experience/.

const experience = defineCollection({
  loader: glob({ base: './src/content/experience', pattern: '*.yaml' }),
  schema: z
    .strictObject({
      title: z.string().min(1),
      org: z.string().min(1),
      /** The org as one short line ("CAIR · Memorial University"): the opening's "Latest:" line, for the latest role. */
      orgShort: z.string().min(1).optional(),
      kind: z.enum(['internship', 'volunteer', 'award', 'certification', 'education']),
      start: orTodo(yearMonth),
      /** Omit for ongoing roles and single-date entries (awards, certifications). */
      end: orTodo(yearMonth).optional(),
      summary: z.string().min(1),
      bullets: z.array(z.string().min(1)).default([]),
      short,
      teaser,
      /** One standout line, shown apart from the bullets. */
      highlight: z.string().min(1).optional(),
      /** Courses with their grades (education; Memorial's library station pops them up one by one). */
      courses: z
        .array(z.strictObject({ code: z.string().min(1), title: z.string().min(1), grade: z.string().min(1), mark: z.number().int().min(0).max(100) }))
        .optional(),
      /** Real counts the source gives (CAIR's card animates them). */
      stats: z
        .strictObject({
          prsMerged: z.int().nonnegative(),
          testsWritten: z.int().nonnegative(),
          testsFrom: z.int().nonnegative(),
          testsTo: z.int().nonnegative(),
          verificationTests: z.int().nonnegative(),
        })
        .partial()
        .optional(),
      /** A public link for the entry, e.g. a credential page. */
      link: z.url().optional(),
      /** The credential's badge image exactly as issued (a file in public/) and its alt text: shown on its card and, for
       * the AWS certification, on Memorial's banner. Never redrawn, recoloured, cropped or stretched. */
      badge: z.strictObject({ src: publicFile, alt: z.string().min(1) }).optional(),
      relatedProject: reference('projects').optional(),
      status,
    })
    .superRefine(noTodoWhenReady),
});

// ── skills ──────────────────────────────────────────────────────────────────
// One YAML list. Which projects use a skill is derived from projects.stack, never stored here.

const skills = defineCollection({
  loader: file('src/content/skills.yaml'),
  schema: z.strictObject({
    id: kebab,
    name: z.string().min(1),
    /** A short name for a teaser's chip, where `name` is too long for it ("Claude API" for "LLM integration (Claude API)"). */
    chip: z.string().min(1).max(16).optional(),
    group: z.enum(['Backend', 'Cloud', 'AI', 'Data', 'Frontend']),
  }),
});

// ── site ────────────────────────────────────────────────────────────────────
// A single entry (id "site") from src/content/site.yaml.

const site = defineCollection({
  loader: glob({ base: './src/content', pattern: 'site.yaml' }),
  schema: ({ image }) =>
    z.strictObject({
      name: z.string().min(1),
      headline: z.string().min(1),
      /** One sentence under the headline in the hero. */
      intro: z.string().min(1).max(200),
      /** The pages' meta description (search results cut at ~155 characters): the headline and the intro, short. */
      description: z.string().min(1).max(155),
      /** Paragraphs. */
      bio: z.array(z.string().min(1)).min(1),
      location: z.literal("St. John's, NL"),
      /** What Ziad is looking for, shown with the location on the journey's tower beat and the list page. */
      availability: z.string().min(1).max(60),
      /** Headshot in src/assets/site/, relative to site.yaml. */
      /** A portrait (none on the site for now: N6, 2026-12-14; src/assets/site/headshot.jpg, alt in git history). */
      photo: z.strictObject({ src: image(), alt: z.string().min(1) }).optional(),
      socials: z.strictObject({
        github: z.url(),
        linkedin: z.url(),
        email: z.email(),
      }),
      /** An external URL, or a file in public/ (link it with withBase()). */
      resume: z.union([z.url(), publicFile]),
    }),
});

export const collections = { projects, experience, skills, site };
