"use client";

import Link from "next/link";
import { useState } from "react";
import { Section, StatusText, api, inputClass, useAction } from "./ui";

export function AdminTools({
  clients,
  people,
  mockOn,
}: {
  clients: { id: string; name: string; slug: string }[];
  people: { user_id: string; label: string; devices: number; slug: string | null }[];
  mockOn: boolean;
}) {
  const [person, setPerson] = useState(
    people.find((p) => p.devices > 0)?.user_id ?? people[0]?.user_id ?? "",
  );
  const [clientId, setClientId] = useState(clients[0]?.id ?? "");
  const [photo, setPhoto] = useState<"landscape" | "portrait">("landscape");
  const [lastPost, setLastPost] = useState<string | null>(null);
  const push = useAction();
  const post = useAction();
  const chosen = people.find((p) => p.user_id === person);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Test tools</h1>
        <p className="text-neutral-600">
          For checking a client end to end without real technicians or approvers.
        </p>
      </div>

      <Section
        id="tool-push"
        title="Send a test push"
        description="Goes to every device where this person turned on notifications."
      >
        {people.length === 0 ? (
          <p className="text-sm text-neutral-500">No approvers yet.</p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Person"
              className={`${inputClass} max-w-md`}
              value={person}
              onChange={(e) => setPerson(e.target.value)}
            >
              {people.map((p) => (
                <option key={p.user_id} value={p.user_id}>
                  {p.label}: {p.devices} device{p.devices === 1 ? "" : "s"}
                </option>
              ))}
            </select>
            <button
              onClick={() =>
                void push.run(async () => {
                  const r = await api<{ delivered: number; failed: number }>("/api/admin/tools/push", {
                    method: "POST",
                    body: JSON.stringify({ user_id: person, client_slug: chosen?.slug ?? undefined }),
                  });
                  return `Delivered to ${r.delivered}, failed ${r.failed}.`;
                })
              }
              disabled={!person || push.status.kind === "busy"}
              className="min-h-11 rounded-lg bg-neutral-900 px-4 font-semibold text-white disabled:opacity-50"
            >
              Send test push
            </button>
            <StatusText status={push.status} />
          </div>
        )}
      </Section>

      <Section
        id="tool-post"
        title="Create a test post"
        description='Uploads a sample photo as the client&apos;s "Test Tech" and queues it, exactly like a real upload.'
      >
        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Client"
            className={`${inputClass} max-w-xs`}
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
          >
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Photo"
            className={`${inputClass} max-w-44`}
            value={photo}
            onChange={(e) => setPhoto(e.target.value as typeof photo)}
          >
            <option value="landscape">Landscape photo</option>
            <option value="portrait">Portrait photo</option>
          </select>
          <button
            onClick={() =>
              void post.run(async () => {
                const r = await api<{ post_id: string; service: string; city: string }>(
                  "/api/admin/tools/test-post",
                  {
                    method: "POST",
                    body: JSON.stringify({ client_id: clientId, photo }),
                  },
                );
                setLastPost(r.post_id);
                return `Queued: ${r.service} in ${r.city}.${mockOn ? " The mock designs it in a few seconds." : ""}`;
              })
            }
            disabled={!clientId || post.status.kind === "busy"}
            className="min-h-11 rounded-lg bg-neutral-900 px-4 font-semibold text-white disabled:opacity-50"
          >
            Create test post
          </button>
          <StatusText status={post.status} />
          {lastPost && (
            <Link href={`/admin/posts/${lastPost}`} className="text-sm font-semibold underline">
              Open it
            </Link>
          )}
        </div>
      </Section>

      <Section
        id="tool-sim"
        title="Simulate n8n"
        description={mockOn ? "Mock mode is on." : "Mock mode is off: the real n8n is in charge."}
      >
        <ul className="flex flex-wrap gap-2 text-sm">
          {clients.map((c) => (
            <li key={c.id}>
              <Link
                href={`/admin/clients/${c.id}/simulate`}
                className="inline-flex min-h-10 items-center rounded-lg border border-neutral-300 px-3 font-medium"
              >
                {c.name}
              </Link>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
