import "server-only";
import { cookies } from "next/headers";
import { DATASET_COOKIE, type Dataset } from "@/lib/shared/constants";

/** Which dataset the current user is looking at. Live data is the default. */
export async function getDataset(): Promise<Dataset> {
  const jar = await cookies();
  return jar.get(DATASET_COOKIE)?.value === "demo" ? "demo" : "live";
}
