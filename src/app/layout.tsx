import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "ForgeAI — AI App Builder",
  description: "Build and deploy apps with an AI agent."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ru"><body style={{ margin: 0 }}>{children}</body></html>;
}
