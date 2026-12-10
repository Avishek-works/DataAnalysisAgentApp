import { cookies } from "next/headers";
import { z } from "zod";
import { api, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { DATASET_COOKIE } from "@/lib/shared/constants";

const Body = z.object({ dataset: z.enum(["live", "demo"]) });

export const POST = api(null, async (req, { user }) => {
  const { dataset } = Body.parse(await req.json().catch(() => ({})));
  const jar = await cookies();
  jar.set(DATASET_COOKIE, dataset, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  await audit(user, "dataset.switch", { type: "dataset", id: dataset });
  return json({ ok: true, dataset });
});
