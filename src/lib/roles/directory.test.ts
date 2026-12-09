import { beforeAll, expect, it, vi } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import { getRoleDirectoryMember, listRoleDirectory } from './directory';

let db: Db;
const people = Array.from({ length: 26 }, (_, n) => {
  const id = 'mapper-' + String(n).padStart(2, '0');
  return { id, email: id + '@example.org', name: 'Shared Name' };
});
const special = { id: 'other', email: 'OTHER@example.org', name: 'Björk', nickname: '100%_\\ok' };
beforeAll(async () => {
  db = await createDb('pglite://memory');
  await db.insert(schema.user).values([...people, special]);
  await db.insert(schema.userRole).values(people.map(({ id }) => ({ userId: id, role: 'mapper' as const })));
  await db.insert(schema.userRole).values([{ userId: people[0].id, role: 'treasurer' }, { userId: special.id, role: 'admin' }]);
});

it('pages explicit holders in stable order, including unpaid members', async () => {
  const first = await listRoleDirectory(db, { role: 'mapper' }, 1);
  const last = await listRoleDirectory(db, { role: 'mapper' }, 2);
  expect([first.members.length, last.members.length]).toEqual([25, 1]);
  expect([first.hasNext, last.hasNext]).toEqual([true, false]);
  expect([...first.members, ...last.members].map(m => m.id)).toEqual(people.map(m => m.id));
  expect(await listRoleDirectory(db, { role: 'wiki-editor' }, 1)).toEqual({ members: [], hasNext: false });
});
it('searches names, nicknames and email using literal, trimmed substrings', async () => {
  for (const q of [' Jörk ', '100%', '_', '\\', 'other@']) {
    expect((await listRoleDirectory(db, { q }, 1)).members).toEqual([special]);
  }
  expect((await listRoleDirectory(db, { q: 'sHaReD' }, 2)).members).toHaveLength(1);
});
it('skips blank reads and projects only identity fields for details', async () => {
  const select = vi.spyOn(db, 'select');
  try {
    expect((await listRoleDirectory(db, { q: '   ' }, 1)).members).toEqual([]);
    expect(select).not.toHaveBeenCalled();
  } finally { select.mockRestore(); }
  expect(await getRoleDirectoryMember(db, special.id)).toEqual(special);
  expect(await getRoleDirectoryMember(db, 'absent')).toBeUndefined();
});
