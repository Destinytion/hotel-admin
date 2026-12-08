"use server";

import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireUser } from "@/lib/session";
import { run } from "@/lib/result";

export type MyDraft = { id: string; client: string; format: string; total: number };

/**
 * The drafts this person last worked on, newest first. The phone's New list
 * offers them as "Continue a draft", so a bill left half typed (it saves
 * itself) is one tap away from where a new one is started.
 */
export async function myDrafts() {
  return run(async (): Promise<MyDraft[]> => {
    const user = await requireUser();
    const found = await db.execute<MyDraft>(sql`
      select b.id, coalesce(nullif(b.data->'billTo'->>'name', ''), c.name) as client, f.name as format, b.total::float8 as total
      from bills b
      join clients c on c.id = b.client_id
      join formats f on f.id = b.format_id
      where b.status = 'draft' and b.updated_by = ${user.id}
      order by b.updated_at desc
      limit 2
    `);
    return found.rows.map((r) => ({ id: r.id, client: r.client, format: r.format, total: Number(r.total) }));
  });
}
