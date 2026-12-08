import { eq, ilike, or } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Role, User } from '@/db/schema';
import { DIRECTORY_PAGE_SIZE } from './directory-size';

export type DirectoryMember = Pick<User, 'id' | 'name' | 'nickname' | 'email'>;
export type DirectoryFilter = { q: string } | { role: Role };
export type DirectoryPage = { members: DirectoryMember[]; hasNext: boolean };

const { user, userRole } = schema;
const identity = { id: user.id, name: user.name, nickname: user.nickname, email: user.email };

export async function listRoleDirectory(db: Db, filter: DirectoryFilter, page: number): Promise<DirectoryPage> {
  const q = 'q' in filter ? filter.q.trim() : undefined;
  if (q === '') return { members: [], hasNext: false };

  const base = db.select(identity).from(user);
  const pattern = '%' + (q ?? '').replace(/[\\%_]/g, '\\$&') + '%';
  const query = 'role' in filter
    ? base.innerJoin(userRole, eq(userRole.userId, user.id)).where(eq(userRole.role, filter.role))
    : base.where(or(ilike(user.name, pattern), ilike(user.nickname, pattern), ilike(user.email, pattern)));
  const rows = await query.orderBy(user.name, user.email, user.id)
    .offset((page - 1) * DIRECTORY_PAGE_SIZE).limit(DIRECTORY_PAGE_SIZE + 1);
  return { members: rows.slice(0, DIRECTORY_PAGE_SIZE), hasNext: rows.length > DIRECTORY_PAGE_SIZE };
}

export async function getRoleDirectoryMember(db: Db, id: string): Promise<DirectoryMember | undefined> {
  const [member] = await db.select(identity).from(user).where(eq(user.id, id));
  return member;
}
