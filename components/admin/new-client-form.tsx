"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTimezones } from "./client-editor";
import { Field, SaveButton, api, inputClass, useAction } from "./ui";

const toSlug = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/** Wizard step 1: name, web address and time zone. Everything else is on the client page. */
export function NewClientForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [timezone, setTimezone] = useState("America/Chicago");
  const a = useAction();
  const zones = useTimezones(timezone);

  return (
    <form
      className="max-w-xl space-y-4 rounded-2xl border border-neutral-200 bg-white p-5"
      onSubmit={(e) => {
        e.preventDefault();
        void a.run(async () => {
          const r = await api<{ id: string }>("/api/admin/clients", {
            method: "POST",
            body: JSON.stringify({ name, slug, timezone }),
          });
          router.push(`/admin/clients/${r.id}?setup=1`);
          return "Created. Opening setup…";
        });
      }}
    >
      <Field label="Business name" htmlFor="nc-name">
        <input
          id="nc-name"
          className={inputClass}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (!slugTouched) setSlug(toSlug(e.target.value));
          }}
          placeholder="Anytime Plumbing 365"
          required
        />
      </Field>
      <Field
        label="Web address"
        htmlFor="nc-slug"
        hint={`Technicians use /t/${slug || "…"} and approvers /c/${slug || "…"}. It can't be changed later.`}
      >
        <input
          id="nc-slug"
          className={`${inputClass} font-mono`}
          value={slug}
          onChange={(e) => {
            setSlugTouched(true);
            setSlug(
              e.target.value
                .toLowerCase()
                .replace(/[^a-z0-9-]/g, "-")
                .slice(0, 40),
            );
          }}
          placeholder="anytime-plumbing"
          required
        />
      </Field>
      <Field label="Time zone" htmlFor="nc-tz">
        <select
          id="nc-tz"
          className={inputClass}
          value={timezone}
          onChange={(e) => setTimezone(e.target.value)}
        >
          {zones.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </Field>
      <SaveButton status={a.status} disabled={!name.trim() || slug.length < 2}>
        Create client
      </SaveButton>
    </form>
  );
}
