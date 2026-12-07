import { Suspense } from "react";
import { requireUser } from "@/lib/session";
import { ListSkeleton, PageHeader } from "@/components/ui";
import { ImportClient } from "./import-client";
import { inventoryScreen } from "@/lib/features";

export const metadata = { title: "Import | Hotel Admin" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function ImportContent({ searchParams }: { searchParams: SearchParams }) {
  await requireUser();
  const params = await searchParams;
  // Rooms go into Inventory, which is hidden for now.
  const rooms = inventoryScreen();
  return <ImportClient initialKind={rooms && params.what === "rooms" ? "rooms" : "clients"} rooms={rooms} />;
}

export default function ImportPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <PageHeader
        title="Import from a spreadsheet"
        description="Add clients from a spreadsheet."
      />
      <Suspense fallback={<ListSkeleton />}>
        <ImportContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}
