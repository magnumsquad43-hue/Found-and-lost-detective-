import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "The Lost & Found Detective | 4-Agent Swarm",
  description:
    "Event-Driven 4-Agent Swarm sharing a Supabase PostgreSQL + pgvector Blackboard",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
        {children}
      </body>
    </html>
  );
}
