'use client';

import { useRef, useState, useTransition } from 'react';
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from '@/components/ui/combobox';
import type { CategoryOption } from '@/lib/ledger/format';

const CREATE = '__create__';
const CLEAR = '__clear__';

/**
 * Type to find a category; typing a new name offers "Create …". The chosen id goes in a hidden
 * input called `name` ('' when cleared). With submitOnChange the surrounding form is sent at once;
 * onPick gets the id directly.
 */
export function CategoryPicker({ categories, name, defaultValue = null, allowClear = false, onCreate, submitOnChange = false, onPick, placeholder = 'Category', label }: {
  categories: CategoryOption[]; name: string; defaultValue?: string | null; allowClear?: boolean;
  onCreate?: (name: string) => Promise<{ id: string; name: string }>; submitOnChange?: boolean;
  /** Called with the chosen id instead of (or as well as) submitting a form. */
  onPick?: (id: string) => void; placeholder?: string; label: string;
}) {
  const [options, setOptions] = useState(categories);
  const [value, setValue] = useState<CategoryOption | null>(categories.find((c) => c.id === defaultValue) ?? null);
  const [query, setQuery] = useState('');
  const [pending, startTransition] = useTransition();
  const hidden = useRef<HTMLInputElement>(null);

  const typed = query.trim();
  const exact = options.some((o) => o.label.toLowerCase() === typed.toLowerCase());
  const items: CategoryOption[] = [
    ...(allowClear && value ? [{ id: CLEAR, label: 'No category' }] : []),
    ...options,
    ...(onCreate && typed && !exact ? [{ id: CREATE, label: `Create “${typed}”` }] : []),
  ];

  const submit = (id: string) => {
    onPick?.(id);
    if (!hidden.current) return;
    hidden.current.value = id;
    if (submitOnChange) hidden.current.form?.requestSubmit();
  };

  const choose = (item: CategoryOption | null) => {
    if (!item) return;
    if (item.id === CLEAR) { setValue(null); submit(''); return; }
    if (item.id === CREATE && onCreate) {
      startTransition(async () => {
        const created = await onCreate(typed);
        const option = { id: created.id, label: created.name };
        setOptions((o) => (o.some((x) => x.id === option.id) ? o : [...o, option]));
        setValue(option);
        submit(option.id);
      });
      return;
    }
    setValue(item);
    submit(item.id);
  };

  return (
    <>
      <input ref={hidden} type="hidden" name={name} defaultValue={value?.id ?? ''} />
      <Combobox
        items={items}
        value={value}
        onValueChange={(item: CategoryOption | null) => choose(item)}
        onInputValueChange={(q: string) => setQuery(q)}
        itemToStringLabel={(o: CategoryOption) => o.label}
        itemToStringValue={(o: CategoryOption) => o.id}
        isItemEqualToValue={(a: CategoryOption, b: CategoryOption) => a.id === b.id}
        filter={(o: CategoryOption, q: string) => o.id === CREATE || o.id === CLEAR || o.label.toLowerCase().includes(q.trim().toLowerCase())}
        disabled={pending}
      >
        <ComboboxInput placeholder={placeholder} aria-label={label} className="w-full min-w-44" />
        <ComboboxContent>
          <ComboboxEmpty>No category matches.</ComboboxEmpty>
          <ComboboxList>
            {(o: CategoryOption) => <ComboboxItem key={o.id} value={o}>{o.label}</ComboboxItem>}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </>
  );
}
