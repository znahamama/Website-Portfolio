/**
 * Content access for every view. Pages call getContent(): it loads all
 * collections and checks what Zod can't (references, slugs, ordering), and it
 * throws one error listing every problem, so `astro build` fails on a typo.
 */
import { getCollection, getEntry, type CollectionEntry } from 'astro:content';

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

    const body = p.body?.trim() ?? '';
    if (p.data.tier === 'featured' && body === '') problems.push(`${where}: featured projects need a Markdown write-up`);
    if (p.data.status === 'ready' && body.includes('TODO:')) {
      problems.push(`${where}: status is "ready" but the write-up still contains TODO`);
    }
  }

  for (const e of experienceEntries) {
    const ref = e.data.relatedProject;
    if (ref && !projectIds.has(ref.id)) problems.push(`experience/${e.id}: relatedProject "${ref.id}" is not a project`);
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

  return { site: siteEntry.data, projects, experience, skills };
}
