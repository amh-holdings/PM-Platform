import { guardCapability } from "@/lib/roles-server";

export default async function EngagementsLayout({ children }: { children: React.ReactNode }) {
  await guardCapability("transferBdToProject");
  return children;
}
