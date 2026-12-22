import { db } from '@/server/db';
import { CATEGORIES } from '@/server/fhir';
import { ApiError, route } from '@/server/http';
import { recordJson } from '@/server/presenters';
import { countRecords, findRecords } from '@/server/records';

const PAGE_SIZE = 20;

export const GET = route(async (context) => {
  const { patient } = await context.requirePatient();
  const category = context.url.searchParams.get('category') ?? '';
  if (category && !CATEGORIES.some((known) => known === category)) throw new ApiError(400, 'Unknown category.');
  const page = Number(context.url.searchParams.get('page') ?? 1);

  const where = `r.listed and ($2 = '' or r.category = $2)`;
  const count = await countRecords(db, patient.id, where, [category]);
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  if (!Number.isInteger(page) || page < 1 || page > pages) throw new ApiError(404, 'There is no such page.');
  const records = await findRecords(db, patient.id, {
    where,
    values: [category],
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  return { count, has_more: page < pages, results: records.map(recordJson) };
});
