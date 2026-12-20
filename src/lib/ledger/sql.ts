import { sql } from 'drizzle-orm';
import { schema } from '@/db';
import { COST_FROM, COST_TO, INCOME_FROM, INCOME_TO } from './amounts';

/** The rules in amounts.ts as SQL over fx_voucher_row. */
const r = schema.fxVoucherRow;

export const pnlRow = sql`(${r.account} between ${INCOME_FROM} and ${COST_TO} and not ${r.removed})`;

export const rowKindSql = sql<'income' | 'cost'>`(case when ${r.account} between ${INCOME_FROM} and ${INCOME_TO} then 'income' else 'cost' end)`;

export const signedAmountSql = sql<number>`(case
  when ${r.account} between ${INCOME_FROM} and ${INCOME_TO} then ${r.creditSek} - ${r.debitSek}
  when ${r.account} between ${COST_FROM} and ${COST_TO} then ${r.debitSek} - ${r.creditSek}
  else 0 end)`;
