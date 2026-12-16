"use client";

import { useState } from "react";
import { LIMITS } from "@/lib/n8n/copy-prompt";
import { Field, SaveButton, Section, api, inputClass, useAction } from "./ui";

/** Admin → Settings: the master caption-writing rules every client's AI prompt starts with (D89). */
export function AdminSettings({ rules, defaultRules }: { rules: string; defaultRules: string }) {
  const [value, setValue] = useState(rules);
  const a = useAction();
  const isDefault = value.trim() === defaultRules.trim();
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="text-neutral-600">Applies to every client.</p>
      </div>
      <Section
        id="caption-rules"
        title="How the AI writes captions"
        description="The general writing rules for every client. Each client can add its own instructions and example captions (client → Caption writing), and the AI also learns from each client's approved posts."
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void a.run(async () => {
              await api("/api/admin/settings", {
                method: "PUT",
                body: JSON.stringify({ caption_rules: value }),
              });
              return "Saved. The next AI post uses these rules.";
            });
          }}
        >
          <Field
            label="Writing rules"
            htmlFor="st-rules"
            hint="One rule per line works best. Plain English is fine."
          >
            <textarea
              id="st-rules"
              rows={12}
              maxLength={8000}
              className={`${inputClass} py-2 font-mono text-sm`}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
          <div className="rounded-lg bg-neutral-50 p-3 text-sm text-neutral-700">
            <p className="font-semibold">
              Always added after your rules (the app needs these to read the answer):
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              <li>
                Headline up to {LIMITS.headline} characters; caption 2–4 sentences, up to {LIMITS.caption}{" "}
                characters, mentioning the city and ending with a call to action with the phone number.
              </li>
              <li>
                6–{LIMITS.hashtags} hashtags including the city and service (the client&apos;s own hashtags
                are added automatically).
              </li>
              <li>A short image description for screen readers, and the answer as JSON.</li>
            </ul>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <SaveButton status={a.status} />
            {!isDefault && (
              <button
                type="button"
                onClick={() => setValue(defaultRules)}
                className="min-h-10 text-sm font-semibold underline"
              >
                Put back the original rules
              </button>
            )}
          </div>
        </form>
      </Section>
    </div>
  );
}
