/**
 * Content access for every view. Pages call getContent(): it loads all
 * collections and checks what Zod can't (references, slugs, ordering), and it
 * throws one error listing every problem, so `astro build` fails on a typo.
 */
import type { ImageMetadata } from 'astro';
import { getCollection, getEntry, type CollectionEntry } from 'astro:content';
import type { HouseColor } from './palette';
import { NIGHT_SKY, ROUTE } from '../journey/route';

export type Project = CollectionEntry<'projects'>;
export type Experience = CollectionEntry<'experience'>;
export type Skill = CollectionEntry<'skills'>;
export type Site = CollectionEntry<'site'>['data'];

export interface SkillWithProjects {
  skill: Skill;
  /** Derived from projects.stack, in project order. */
  projects: Project[];
}

export interface Content {
  site: Site;
  /** Featured first, then "more"; each tier sorted by `order`. */
  projects: Project[];
  featured: Project[];
  more: Project[];
  experience: Experience[];
  skills: SkillWithProjects[];
}

/**
 * True for a "TODO: …" placeholder. Narrows the `orTodo` unions: in the false
 * branch, `media` is the array and `year` is the number.
 */
export function isTodo(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('TODO:');
}

const TIER_RANK = { featured: 0, more: 1 } as const;
const SKILL_GROUPS = ['Backend', 'Cloud', 'AI', 'Data', 'Frontend'] as const;

function fileStem(filePath: string | undefined): string | undefined {
  return filePath?.split('/').pop()?.replace(/\.[^.]+$/, '');
}

let cached: Promise<Content> | undefined;

export function getContent(): Promise<Content> {
  cached ??= load();
  return cached;
}

async function load(): Promise<Content> {
  const [siteEntry, projectEntries, experienceEntries, skillEntries] = await Promise.all([
    getEntry('site', 'site'),
    getCollection('projects'),
    getCollection('experience'),
    getCollection('skills'),
  ]);

  const problems: string[] = [];
  if (!siteEntry) problems.push('src/content/site.yaml: missing');

  const skillIds = new Set(skillEntries.map((s) => s.id));
  const projectIds = new Set(projectEntries.map((p) => p.id));
  const orders = new Map<string, string>();

  for (const p of projectEntries) {
    const where = `projects/${p.id}`;
    const stem = fileStem(p.filePath);
    if (stem !== p.data.slug) problems.push(`${where}: slug "${p.data.slug}" must equal the file name "${stem}"`);

    const orderKey = `${p.data.tier}#${p.data.order}`;
    const clash = orders.get(orderKey);
    if (clash) problems.push(`${where}: order ${p.data.order} in tier "${p.data.tier}" is already used by ${clash}`);
    orders.set(orderKey, p.id);

    for (const ref of p.data.stack) {
      if (!skillIds.has(ref.id)) problems.push(`${where}: stack has unknown skill "${ref.id}"`);
    }
    for (const ref of p.data.teaser?.chips ?? []) {
      if (!p.data.stack.some((s) => s.id === ref.id)) problems.push(`${where}: teaser chip "${ref.id}" is not in its stack`);
    }

    const body = p.body?.trim() ?? '';
    if (p.data.tier === 'featured' && body === '') problems.push(`${where}: featured projects need a Markdown write-up`);
    if (p.data.status === 'ready' && body.includes('TODO:')) {
      problems.push(`${where}: status is "ready" but the write-up still contains TODO`);
    }
  }

  const colours = new Map<string, string>();
  for (const p of projectEntries) {
    const colour = p.data.scene?.color;
    if (!colour || p.data.tier !== 'featured') continue;
    const clash = colours.get(colour);
    if (clash) problems.push(`projects/${p.id}: scene.color "${colour}" is already used by ${clash}`);
    colours.set(colour, p.id);
  }

  for (const e of experienceEntries) {
    for (const r of e.data.teaser?.chips ?? []) if (!skillIds.has(r.id)) problems.push(`experience/${e.id}: teaser chip has unknown skill "${r.id}"`);
    const ref = e.data.relatedProject;
    if (ref && !projectIds.has(ref.id)) problems.push(`experience/${e.id}: relatedProject "${ref.id}" is not a project`);
  }

  // The journey (src/journey/route.ts) opens content by id: every one must exist.
  const experienceIds = new Set(experienceEntries.map((e) => e.id));
  for (const r of ROUTE) {
    const c = r.content;
    if (c.kind === 'project' && !projectIds.has(c.slug)) problems.push(`journey/route.ts: ${r.id} opens unknown project "${c.slug}"`);
    if (c.kind === 'experience')
      for (const id of c.ids) if (!experienceIds.has(id)) problems.push(`journey/route.ts: ${r.id} opens unknown experience "${id}"`);
    // Its stations (Memorial's) each open one of the stop's own entries.
    for (const st of (r.kind === 'stop' ? r.stations : undefined) ?? [])
      if (c.kind !== 'experience' || !c.ids.includes(st.content)) problems.push(`journey/route.ts: ${r.id} station "${st.id}" opens "${st.content}", not one of the stop's entries`);
  }

  // The night sky's years (route.ts NIGHT_SKY, the HUD's line) are the project's own: its tagline states them.
  const sky = ROUTE.find((r) => r.id === 'night-sky');
  if (sky?.content.kind === 'project') {
    const slug = sky.content.slug;
    const tagline = projectEntries.find((p) => p.id === slug)?.data.tagline ?? '';
    const [y0, y1] = NIGHT_SKY.years;
    if (!tagline.includes(`${y0}–${y1}`)) problems.push(`journey/route.ts: NIGHT_SKY.years ${y0}–${y1} is not the range in projects/${slug}'s tagline`);
  }

  if (problems.length > 0 || !siteEntry) {
    throw new Error(`Content check failed:\n  - ${problems.join('\n  - ')}`);
  }

  const projects = [...projectEntries].sort(
    (a, b) => TIER_RANK[a.data.tier] - TIER_RANK[b.data.tier] || a.data.order - b.data.order,
  );

  const skills = [...skillEntries]
    .sort((a, b) => SKILL_GROUPS.indexOf(a.data.group) - SKILL_GROUPS.indexOf(b.data.group))
    .map((skill) => ({
      skill,
      projects: projects.filter((p) => p.data.stack.some((ref) => ref.id === skill.id)),
    }));

  // Most recent first, by end date (or start date when there's no end); undated entries go last.
  const sortKey = ({ data }: Experience) =>
    [data.end, data.start].find((d): d is string => typeof d === 'string' && !isTodo(d)) ?? '';
  const experience = [...experienceEntries].sort((a, b) => sortKey(b).localeCompare(sortKey(a)));

  return {
    site: siteEntry.data,
    projects,
    featured: projects.filter((p) => p.data.tier === 'featured'),
    more: projects.filter((p) => p.data.tier === 'more'),
    experience,
    skills,
  };
}

// ── View helpers ────────────────────────────────────────────────────────────

/** URL path (without base) of a featured project's page. Use with withBase(). */
export function projectPath(p: Project): string {
  return `projects/${p.data.slug}/`;
}

/**
 * A project's outside links, worded and ordered the same everywhere (the chapter panel, /list/, the case study):
 * "Live demo", "Demo video", "GitHub". The case study link (internal) is the caller's.
 */
export function projectLinks(p: Project): { href: string; label: string }[] {
  const l = p.data.links;
  return [
    l.live && { href: l.live, label: 'Live demo' },
    l.demo && { href: l.demo, label: 'Demo video' },
    l.repo && { href: l.repo, label: 'GitHub' },
  ].filter((x): x is { href: string; label: string } => Boolean(x));
}

/** The project's house colour, or undefined for "more" projects. */
export function houseColor(p: Project): HouseColor | undefined {
  return p.data.scene?.color;
}

/** Inline style that sets --accent to the project's house colour (for .link, prose markers, cards). */
export function accentStyle(p: Project): string | undefined {
  const c = houseColor(p);
  return c ? `--accent: var(--color-${c})` : undefined;
}

export interface Cover {
  src: ImageMetadata;
  alt: string;
}

/** The image a card and the project header lead with: the first screenshot, else the architecture diagram. */
export function coverOf(p: Project): Cover | undefined {
  if (!isTodo(p.data.media)) {
    const first = p.data.media.find((m) => m.kind === 'image');
    if (first?.kind === 'image') return { src: first.src, alt: first.alt };
  }
  return p.data.architecture;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-03" → "Mar 2026". TODO strings come back empty. */
export function formatMonth(ym: string | undefined): string {
  if (!ym || ym.startsWith('TODO:')) return '';
  const [y, m] = ym.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

/** Previous and next featured project, wrapping around. */
export function neighbours(featured: Project[], p: Project): { prev: Project; next: Project } {
  const i = featured.findIndex((f) => f.id === p.id);
  const n = featured.length;
  return { prev: featured[(i - 1 + n) % n]!, next: featured[(i + 1) % n]! };
}

export type MediaShape = 'phone' | 'tall' | 'wide';

/** Layout class of an image, from its intrinsic size: a phone screenshot, a tall web page, or wide. */
export function shapeOf(img: ImageMetadata): MediaShape {
  const ratio = img.height / img.width;
  if (ratio > 1.6 && img.width < 800) return 'phone';
  if (ratio > 1.05) return 'tall';
  return 'wide';
}

/** Images (not videos) in a project's media list. */
export function imagesOf(p: Project): Cover[] {
  if (isTodo(p.data.media)) return [];
  return p.data.media.flatMap((m) => (m.kind === 'image' ? [{ src: m.src, alt: m.alt }] : []));
}

/** "Solo project. Built …" → "Solo project". */
export function roleSummary(role: string | undefined): string | undefined {
  return role?.split(/[.,]/)[0]?.trim();
}

/** The part of an org or title before its first comma ("CAIR, Memorial University of Newfoundland" → "CAIR"). */
const head = (s: string) => s.split(',')[0]!.trim();
/** A title's code in brackets ("… (SAA-C03)" → "SAA-C03"), and the title without it. */
const code = (s: string) => /\(([^)]+)\)\s*$/.exec(s)?.[1];
const withoutCode = (s: string) => s.replace(/\s*\([^)]+\)\s*$/, '');

/**
 * An experience's dates as the panel and the list show them: "Sep 2021 – May 2025", "Dec 2025" (a certification, no
 * end), "Mar 2026 – Dec 2026" (a role), "Mar 2026 – present" (an internship or volunteer role with no end date).
 */
export function experienceDates(e: Experience['data']): string {
  const start = isTodo(e.start) ? '' : formatMonth(e.start);
  const end = e.end && !isTodo(e.end) ? formatMonth(e.end) : undefined;
  if (end) return `${start} – ${end}`;
  return e.kind === 'internship' || e.kind === 'volunteer' ? `${start} – present` : start;
}

/**
 * The teaser line of an experience stop, built only from the entries' titles, in the route's order (as the map and the
 * chapter panel: "Intern, CAIR · BSc · AWS", N1 2026-12-14): an education and a certification by their title (a
 * certification without its exam code), any other role by its title and the org's short name ("Software Developer
 * Intern, CAIR").
 */
export function experienceLine(items: Experience[]): string[] {
  return items.map(({ data: e }) => (e.kind === 'education' ? e.title : e.kind === 'certification' ? withoutCode(e.title) : `${e.title}, ${head(e.org)}`));
}

/**
 * The latest role (an internship or volunteer role, by start; awards, certifications and education aside) and its one
 * line for the opening's name beat: "Software Developer Intern, CAIR · Memorial University" (title, then the yaml's
 * `orgShort`, else the org). Undefined when there is none.
 */
export function latestRole(experience: Experience[]): { id: string; line: string } | undefined {
  const roles = experience.filter(({ data: e }) => (e.kind === 'internship' || e.kind === 'volunteer') && !isTodo(e.start));
  const e = roles.sort((a, b) => String(b.data.start).localeCompare(String(a.data.start)))[0];
  return e && { id: e.id, line: `${e.data.title}, ${e.data.orgShort ?? e.data.org}` };
}

/** A dated marker on an experience stop's timeline (Memorial University): "SEP 2021" over "BSc". */
export interface TimelineMark {
  /** The experience entry, and which of its dates this marks. */
  id: string;
  which: 'start' | 'end';
  date: string;
  label: string;
  /** No end date: still going (its marker pulses). */
  ongoing: boolean;
  /** The entry's title (a certification's without its exam code): the AWS banner's text. */
  title: string;
  /** The credential's badge as issued (a file in public/: link it with withBase()), for the AWS banner. */
  badge?: string;
  /** The entry's real counts (the yaml's `stats`): the CAIR laptop's counters. */
  stats?: { prsMerged?: number; testsFrom?: number; testsTo?: number };
}

/** The terms from an education's start to its end, four months a step (SEP, JAN, MAY): "SEP 2021" … "MAY 2025". */
export function termDates(start: string, end: string): string[] {
  const out: string[] = [];
  let [y, m] = start.split('-').map(Number) as [number, number];
  const [ey, em] = end.split('-').map(Number) as [number, number];
  while (y < ey || (y === ey && m <= em)) {
    out.push(formatMonth(`${y}-${String(m).padStart(2, '0')}`).toUpperCase());
    m += 4;
    if (m > 12) {
      m -= 12;
      y++;
    }
  }
  return out;
}

/** A course's grade as the site shows it: "A · 95". */
export const courseGrade = (c: { grade: string; mark: number }) => `${c.grade} · ${c.mark}`;

/**
 * The timeline's markers, oldest first, from the entries' dates and titles: an education's start and end (its title's
 * short form, "BSc", then "BSc COMPLETE"); a certification's date ("AWS SAA-C03": its title's first word and exam
 * code); any other role's start, or its start and end ("MAR 2026 – DEC 2026") once it has one (the org's short name,
 * "CAIR"), ongoing without an end date.
 */
export function experienceMarks(items: Experience[]): TimelineMark[] {
  const up = (ym: string) => formatMonth(ym).toUpperCase();
  const marks: (TimelineMark & { at: string })[] = [];
  for (const { id, data: e } of items) {
    if (isTodo(e.start)) continue;
    const end = e.end && !isTodo(e.end) ? e.end : undefined;
    if (e.kind === 'education') {
      marks.push({ id, which: 'start', at: e.start, date: up(e.start), label: head(e.title), ongoing: false, title: e.title });
      if (end) marks.push({ id, which: 'end', at: end, date: up(end), label: `${head(e.title)} COMPLETE`, ongoing: false, title: e.title });
    } else if (e.kind === 'certification') {
      const c = code(e.title);
      const first = e.title.split(/\s+/)[0]!;
      marks.push({ id, which: 'start', at: e.start, date: up(e.start), label: c ? `${first} ${c}` : withoutCode(e.title), ongoing: false, title: withoutCode(e.title), ...(e.badge ? { badge: e.badge.src } : {}) });
    } else marks.push({ id, which: 'start', at: e.start, date: end ? `${up(e.start)} – ${up(end)}` : up(e.start), label: head(e.org), ongoing: !end, title: e.title, ...(e.stats ? { stats: { prsMerged: e.stats.prsMerged, testsFrom: e.stats.testsFrom, testsTo: e.stats.testsTo } } : {}) });
  }
  return marks.sort((a, b) => a.at.localeCompare(b.at)).map(({ at: _, ...m }) => m);
}
