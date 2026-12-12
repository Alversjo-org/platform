import { AppShell } from '@/components/app-shell';
import { FeatureEditor } from '@/components/map/feature-editor';
import { getDb } from '@/db';
import { MAP_LAYERS, type MapLayerId } from '@/lib/map/feature-kinds';
import { listEditorFeatures } from '@/lib/map/features';
import { requireMapper } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function MapFeaturesPage({ searchParams }: { searchParams: Promise<{ layer?: string }> }) {
  const user = await requireMapper();
  const { layer } = await searchParams;
  const openLayer = MAP_LAYERS.find((l) => l.id === layer)?.id as MapLayerId | undefined;
  const all = await listEditorFeatures(await getDb());
  return (
    <AppShell user={user} theme="dark">
      <FeatureEditor feature={null} all={all} openLayer={openLayer} />
    </AppShell>
  );
}
