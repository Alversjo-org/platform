import { AppShell } from '@/components/app-shell';
import { FeatureEditor } from '@/components/map/feature-editor';
import { getDb } from '@/db';
import type { ShapeFamily } from '@/lib/map/feature-kinds';
import { listEditorFeatures } from '@/lib/map/features';
import { requireMapper } from '@/lib/session';

export const dynamic = 'force-dynamic';

/** `?shape=point|line|polygon`, or `?kind=area` for a new area (a polygon). */
export default async function NewMapFeaturePage({ searchParams }: { searchParams: Promise<{ shape?: string; kind?: string }> }) {
  const user = await requireMapper();
  const { shape: raw, kind } = await searchParams;
  const newArea = kind === 'area';
  const shape: ShapeFamily = newArea ? 'polygon' : raw === 'line' || raw === 'polygon' ? raw : 'point';
  const all = await listEditorFeatures(await getDb());
  return (
    <AppShell user={user} theme="dark">
      <FeatureEditor key={newArea ? 'area' : shape} feature={null} newShape={shape} newKind={newArea ? 'area' : undefined} all={all} />
    </AppShell>
  );
}
