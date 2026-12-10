import { api, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { clearDemo, seedDemo } from "@/lib/server/demo";

/** (Re)generate the clearly-labelled demo dataset. Never touches live data. */
export const POST = api("demo:manage", async (_req, { user }) => {
  const res = await seedDemo(user.id);
  await audit(user, "demo.seed", { type: "dataset", id: "demo" }, res);
  return json({ ok: true, ...res });
});

export const DELETE = api("demo:manage", async (_req, { user }) => {
  await clearDemo();
  await audit(user, "demo.clear", { type: "dataset", id: "demo" });
  return json({ ok: true });
});
