import { redirect } from "next/navigation";
import { auth } from "../../../auth";
import StudioClient from "./studio-client";

export default async function StudioPage() {
  const session = await auth();
  if (!session?.user) redirect("/");
  return <StudioClient />;
}
