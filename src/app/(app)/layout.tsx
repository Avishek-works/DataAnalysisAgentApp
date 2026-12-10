import { AppShell } from "@/components/shell";
import { requirePageUser } from "@/lib/server/auth";
import { getDataset } from "@/lib/server/dataset";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  const dataset = await getDataset();
  return (
    <AppShell user={{ name: user.name, email: user.email, role: user.role }} dataset={dataset}>
      {children}
    </AppShell>
  );
}
