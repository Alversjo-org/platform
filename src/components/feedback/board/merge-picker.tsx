'use client';

import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from '@/components/ui/combobox';

export type MergeOption = { id: string; label: string };

const matches = (o: MergeOption, query: string) => o.label.toLowerCase().includes(query.trim().toLowerCase());

/** Picks the item to keep; submits its id as `name` (mergeFeedbackAction reads `intoId`). */
export function MergePicker({ id, name, options }: { id: string; name: string; options: MergeOption[] }) {
  return (
    <Combobox
      items={options}
      name={name}
      required
      itemToStringLabel={(o: MergeOption) => o.label}
      itemToStringValue={(o: MergeOption) => o.id}
      isItemEqualToValue={(a: MergeOption, b: MergeOption) => a.id === b.id}
      filter={matches}
    >
      <ComboboxInput id={id} placeholder="Search open feedback" className="w-full" />
      <ComboboxContent>
        <ComboboxEmpty>No open feedback matches.</ComboboxEmpty>
        <ComboboxList>
          {(o: MergeOption) => <ComboboxItem key={o.id} value={o}>{o.label}</ComboboxItem>}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
