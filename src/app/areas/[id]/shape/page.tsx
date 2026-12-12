import { redirect } from 'next/navigation';

/** Old outline-editor links: an area is a map feature with the same id. */
export default async function AreaShapePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/map/features/${encodeURIComponent(id)}`);
}
