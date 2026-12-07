import { notFound } from 'next/navigation';
import type { getDb } from '@/db';
import { getProjectBySlug } from '@/lib/projects/service';

/** Loads a project by slug for an event action; anything that is missing or not an event is a 404. */
export async function loadEventOrNotFound(db: Awaited<ReturnType<typeof getDb>>, slug: string) {
  const project = await getProjectBySlug(db, slug);
  if (!project || project.kind !== 'event') notFound();
  return project;
}
