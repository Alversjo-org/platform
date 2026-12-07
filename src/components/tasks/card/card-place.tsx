import { PinPicker, type PointFeatureOption } from '@/components/tasks/card/pin-picker';

/** The task's place and the picker to change it (a map point, or a point dropped on the map). */
export function CardPlace({ taskId, placeLabel, backHref, features }: { taskId: string; placeLabel: string | null; backHref: string; features: PointFeatureOption[] }) {
  return <PinPicker taskId={taskId} backHref={backHref} placeLabel={placeLabel} features={features} />;
}
