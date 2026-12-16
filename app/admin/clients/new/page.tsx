import type { Metadata } from "next";
import Link from "next/link";
import { NewClientForm } from "@/components/admin/new-client-form";

export const metadata: Metadata = { title: "New client · ACERO Posting Tool admin" };

export default function NewClientPage() {
  return (
    <div className="space-y-4">
      <nav className="text-sm text-neutral-500">
        <Link href="/admin" className="hover:underline">
          Clients
        </Link>{" "}
        / New client
      </nav>
      <div>
        <h1 className="text-2xl font-bold">New client</h1>
        <p className="text-neutral-600">
          Start with the basics. Next you&apos;ll add the brand, services, cities, team, templates and Meta
          connection. No code or deploy needed.
        </p>
      </div>
      <NewClientForm />
    </div>
  );
}
