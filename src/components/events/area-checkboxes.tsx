import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import type { Area } from '@/db/schema';

export function AreaCheckboxes({ areas, defaultCheckedAreaIds = [] }: { areas: Area[]; defaultCheckedAreaIds?: string[] }) {
  return (
    <fieldset className="space-y-2">
      <Label>Areas</Label>
      {areas.map((area) => (
        <div key={area.id} className="flex min-h-11 items-center gap-3">
          <Checkbox id={`area-${area.id}`} name="areaIds" value={area.id} defaultChecked={defaultCheckedAreaIds.includes(area.id)} />
          <Label htmlFor={`area-${area.id}`} className="min-h-11 flex-1">{area.name}</Label>
        </div>
      ))}
    </fieldset>
  );
}
