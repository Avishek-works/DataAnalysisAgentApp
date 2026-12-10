import "server-only";
import type { Dataset } from "@/lib/shared/constants";
import { recompute } from "./engine/recompute";
import { withLock } from "./lock";

/** Re-derive segments/scores after a manual change, serialised with imports. */
export function refresh(dataset: Dataset) {
  return withLock(`dataset:${dataset}`, () => recompute(dataset));
}

export async function readJson<T>(req: Request, parse: (v: unknown) => T): Promise<T> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  return parse(body);
}
