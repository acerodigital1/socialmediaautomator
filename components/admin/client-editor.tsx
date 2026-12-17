"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { AdminClientData } from "@/lib/admin/client-admin";
import { Field, SaveButton, Section, StatusText, Toggle, api, inputClass, useAction } from "./ui";

type Data = AdminClientData;
type Settings = Data["client"];

export const COMMON_TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  "Europe/London",
  "Asia/Kolkata",
  "Australia/Sydney",
];

/** Time zones for a select: a fixed list first (same on server and browser), the full list after mount. */
export function useTimezones(current: string): string[] {
  const [all, setAll] = useState<string[]>([]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAll(typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []);
  }, []);
  const base = COMMON_TIMEZONES.includes(current) ? COMMON_TIMEZONES : [current, ...COMMON_TIMEZONES];
  return [...base, ...all.filter((t) => !base.includes(t))];
}

/** Admin client setup / edit (§8.3). Each section saves on its own; no deploy needed. */
export function ClientEditor({ initial, setup }: { initial: Data; setup: boolean }) {
  const [data, setData] = useState(initial);
  const c = data.client;
  const patch = async (body: Partial<Settings> & Record<string, unknown>) => {
    const next = await api<Data & { ok: true }>(`/api/admin/clients/${c.id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    setData(next);
  };
  const reload = async () => setData(await api<Data & { ok: true }>(`/api/admin/clients/${c.id}`));
  const done = data.checklist.filter((i) => i.done).length;

  return (
    <div className="grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="Sections" className="hidden lg:block">
        <ul className="sticky top-20 space-y-1 text-sm">
          {[
            ["setup", "Setup checklist"],
            ["basics", "Basics"],
            ["brand", "Brand"],
            ["services", "Services & cities"],
            ["copy", "Copy guidance"],
            ["calendar", "Content calendar"],
            ["workflow", "Workflow"],
            ["platforms", "Platforms & Meta"],
            ["team", "Team"],
            ["templates", "Templates"],
          ].map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="block rounded-md px-3 py-2 hover:bg-white">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">{c.name}</h1>
            <p className="text-sm text-neutral-600">
              Approvers: <code>/c/{c.slug}</code> · Technicians: <code>/t/{c.slug}</code>
            </p>
          </div>
          <div className="flex gap-2 text-sm">
            <Link
              href={`/c/${c.slug}`}
              className="min-h-10 rounded-lg border border-neutral-300 bg-white px-3 py-2 font-medium"
            >
              Open approver view
            </Link>
            <Link
              href={`/admin/posts?client=${c.id}`}
              className="min-h-10 rounded-lg border border-neutral-300 bg-white px-3 py-2 font-medium"
            >
              Posts
            </Link>
          </div>
        </div>

        <Section
          id="setup"
          title={`Setup checklist (${done} of ${data.checklist.length})`}
          description={
            setup ? "Client created. Work through the list; everything saves as you go." : undefined
          }
        >
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {data.checklist.map((i) => (
              <li key={i.key} className="flex items-center gap-2 text-sm">
                <span
                  aria-hidden
                  className={`flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold ${
                    i.done ? "bg-green-600 text-white" : "border-2 border-neutral-300"
                  }`}
                >
                  {i.done ? "✓" : ""}
                </span>
                <span className={i.done ? "text-neutral-500" : "font-medium"}>{i.label}</span>
              </li>
            ))}
          </ul>
        </Section>

        <BasicsSection c={c} patch={patch} />
        <BrandSection c={c} patch={patch} />
        <ServicesSection c={c} patch={patch} />
        <CopySection c={c} patch={patch} />
        <CalendarSection data={data} patch={patch} reload={reload} />
        <WorkflowSection c={c} patch={patch} />
        <PlatformsSection data={data} patch={patch} reload={reload} />
        <TeamSection data={data} reload={reload} />

        <Section
          id="templates"
          title="Templates"
          description="The post designs. Import the Canva SVG exports in the template editor."
        >
          <ul className="space-y-2 text-sm">
            {(["A", "B"] as const).map((l) => (
              <li key={l} className="flex items-center justify-between gap-3">
                <span>
                  Layout {l} {l === "B" && <span className="text-neutral-500">(used after a rejection)</span>}
                  :{" "}
                  <strong>{(l === "A" ? c.has_template_a : c.has_template_b) ? "set" : "not set yet"}</strong>
                </span>
                <Link
                  href={`/admin/clients/${c.id}/template?layout=${l}`}
                  className="min-h-10 rounded-lg border border-neutral-300 px-3 py-2 font-medium"
                >
                  Edit layout {l}
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </div>
  );
}

type SectionProps = { c: Settings; patch: (b: Record<string, unknown>) => Promise<void> };

function BasicsSection({ c, patch }: SectionProps) {
  const [name, setName] = useState(c.name);
  const [timezone, setTimezone] = useState(c.timezone);
  const [active, setActive] = useState(c.active);
  const zones = useTimezones(c.timezone);
  const a = useAction();
  return (
    <Section id="basics" title="Basics">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(() => patch({ name, timezone, active }).then(() => "Basics saved."));
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name" htmlFor="b-name">
            <input
              id="b-name"
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field
            label="Time zone"
            htmlFor="b-tz"
            hint="Used for the days-without-a-post tiles and daily checks."
          >
            <select
              id="b-tz"
              className={inputClass}
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
            >
              {zones.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
        </div>
        <Toggle
          id="b-active"
          label="Active"
          hint="Paused clients can't upload and n8n skips them."
          checked={active}
          onChange={setActive}
        />
        <SaveButton status={a.status} />
      </form>
    </Section>
  );
}

function BrandSection({ c, patch }: SectionProps) {
  const [primary, setPrimary] = useState(c.brand_primary);
  const [secondary, setSecondary] = useState(c.brand_secondary);
  const [phone, setPhone] = useState(c.phone_display ?? "");
  const [website, setWebsite] = useState(c.website ?? "");
  const a = useAction();
  const logo = useAction();
  return (
    <Section
      id="brand"
      title="Brand"
      description="Shown in the app headers, home-screen icons and template slots (phone, website)."
    >
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex h-20 w-48 items-center justify-center rounded-lg border border-dashed border-neutral-300 bg-neutral-50">
          {c.logo_path ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/admin/brand-asset?path=${encodeURIComponent(c.logo_path)}`}
              alt={`${c.name} logo`}
              className="max-h-16 max-w-44 object-contain"
            />
          ) : (
            <span className="text-sm text-neutral-500">No logo yet</span>
          )}
        </div>
        <div className="space-y-1">
          <label className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-neutral-300 px-4 font-medium hover:bg-neutral-50">
            {c.logo_path ? "Replace logo" : "Upload logo"}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              aria-label="Logo file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                void logo.run(async () => {
                  const form = new FormData();
                  form.set("file", file);
                  form.set("kind", "logo");
                  const up = await api<{ path: string }>(`/api/admin/clients/${c.id}/brand-upload`, {
                    method: "POST",
                    body: form,
                  });
                  await patch({ logo_path: up.path });
                  return "Logo saved.";
                });
              }}
            />
          </label>
          <p className="text-xs text-neutral-500">PNG with a transparent background works best.</p>
          <StatusText status={logo.status} />
        </div>
      </div>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(() =>
            patch({
              brand_primary: primary,
              brand_secondary: secondary,
              phone_display: phone.trim() || null,
              website: website.trim() || null,
            }).then(() => "Brand saved."),
          );
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Main colour" htmlFor="br-primary">
            <div className="flex gap-2">
              <input
                type="color"
                aria-label="Pick main colour"
                value={primary}
                onChange={(e) => setPrimary(e.target.value.toUpperCase())}
                className="h-11 w-14 rounded border border-neutral-300"
              />
              <input
                id="br-primary"
                className={inputClass}
                value={primary}
                onChange={(e) => setPrimary(e.target.value)}
              />
            </div>
          </Field>
          <Field label="Accent colour" htmlFor="br-secondary">
            <div className="flex gap-2">
              <input
                type="color"
                aria-label="Pick accent colour"
                value={secondary}
                onChange={(e) => setSecondary(e.target.value.toUpperCase())}
                className="h-11 w-14 rounded border border-neutral-300"
              />
              <input
                id="br-secondary"
                className={inputClass}
                value={secondary}
                onChange={(e) => setSecondary(e.target.value)}
              />
            </div>
          </Field>
          <Field label="Phone (as shown)" htmlFor="br-phone">
            <input
              id="br-phone"
              className={inputClass}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="(214) 308-2287"
            />
          </Field>
          <Field label="Website" htmlFor="br-web">
            <input
              id="br-web"
              className={inputClass}
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="www.example.com"
            />
          </Field>
        </div>
        <SaveButton status={a.status} />
      </form>
    </Section>
  );
}

function ServicesSection({ c, patch }: SectionProps) {
  const [services, setServices] = useState(c.services.length ? c.services : [{ label: "", short: "" }]);
  const [cities, setCities] = useState(c.cities.join("\n"));
  const a = useAction();
  const update = (i: number, key: "label" | "short", v: string) =>
    setServices((s) => s.map((x, n) => (n === i ? { ...x, [key]: v } : x)));
  return (
    <Section
      id="services"
      title="Services & cities"
      description="What technicians pick when they upload. The short name (3 words max) is the badge."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(() =>
            patch({
              services: services.filter((s) => s.label.trim() || s.short.trim()),
              cities: [
                ...new Set(
                  cities
                    .split(/\n|,/)
                    .map((x) => x.trim())
                    .filter(Boolean),
                ),
              ],
            }).then(() => "Services and cities saved."),
          );
        }}
      >
        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_1fr_auto] gap-2 text-xs font-semibold text-neutral-600">
            <span>Service</span>
            <span>Badge (short)</span>
            <span className="sr-only">Remove</span>
          </div>
          {services.map((s, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2">
              <input
                aria-label={`Service ${i + 1}`}
                className={inputClass}
                value={s.label}
                onChange={(e) => update(i, "label", e.target.value)}
                placeholder="Water Heater Installation"
              />
              <input
                aria-label={`Badge ${i + 1}`}
                className={inputClass}
                value={s.short}
                onChange={(e) => update(i, "short", e.target.value)}
                placeholder="Water Heater"
              />
              <button
                type="button"
                onClick={() => setServices((x) => x.filter((_, n) => n !== i))}
                aria-label={`Remove service ${i + 1}`}
                className="min-h-11 rounded-lg border border-neutral-300 px-3"
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setServices((s) => [...s, { label: "", short: "" }])}
            className="min-h-10 text-sm font-semibold underline"
          >
            + Add a service
          </button>
        </div>
        <Field label="Cities" htmlFor="sv-cities" hint="One per line (or comma-separated).">
          <textarea
            id="sv-cities"
            rows={6}
            className={`${inputClass} py-2`}
            value={cities}
            onChange={(e) => setCities(e.target.value)}
          />
        </Field>
        <SaveButton status={a.status} />
      </form>
    </Section>
  );
}

function CopySection({ c, patch }: SectionProps) {
  const [btype, setBtype] = useState(c.business_type ?? "");
  const [voice, setVoice] = useState(c.brand_voice ?? "");
  const [keywords, setKeywords] = useState(c.seo_keywords.join(", "));
  const [hashtags, setHashtags] = useState(c.base_hashtags.join(" "));
  const [instructions, setInstructions] = useState(c.caption_instructions ?? "");
  const [examples, setExamples] = useState<string[]>(c.caption_examples.length ? c.caption_examples : [""]);
  const [learn, setLearn] = useState(c.learn_from_approved);
  const a = useAction();
  return (
    <Section
      id="copy"
      title="Caption writing (AI)"
      description="How the AI writes this client's captions. The general rules for every client are in Settings."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(() =>
            patch({
              business_type: btype.trim() || null,
              brand_voice: voice.trim() || null,
              seo_keywords: keywords
                .split(",")
                .map((k) => k.trim())
                .filter(Boolean),
              base_hashtags: hashtags
                .split(/[\s,]+/)
                .map((h) => h.trim())
                .filter(Boolean)
                .map((h) => (h.startsWith("#") ? h : `#${h}`)),
              caption_instructions: instructions.trim() || null,
              caption_examples: examples.map((x) => x.trim()).filter(Boolean),
              learn_from_approved: learn,
            }).then(() => "Caption writing saved. The next AI post uses it."),
          );
        }}
      >
        <Field
          label="Type of business"
          htmlFor="cp-btype"
          hint='How the AI describes this client. Leave empty for "home-services business" (plumbers, restoration and so on).'
        >
          <input
            id="cp-btype"
            maxLength={120}
            className={inputClass}
            value={btype}
            onChange={(e) => setBtype(e.target.value)}
            placeholder="self storage and RV, boat & vehicle parking facility"
          />
        </Field>
        <Field label="Brand voice" htmlFor="cp-voice">
          <textarea
            id="cp-voice"
            rows={3}
            className={`${inputClass} py-2`}
            value={voice}
            onChange={(e) => setVoice(e.target.value)}
            placeholder="Friendly, local and straightforward. No hype."
          />
        </Field>
        <Field
          label="Instructions for the AI"
          htmlFor="cp-instr"
          hint="Anything this client wants or never wants. These win over the general rules."
        >
          <textarea
            id="cp-instr"
            rows={4}
            maxLength={2000}
            className={`${inputClass} py-2`}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder={
              'Always mention we\'re open 24/7.\nNever use the word "cheap".\nSay "our team", not "our technician".'
            }
          />
        </Field>
        <fieldset className="space-y-2">
          <legend className="font-medium">Example captions the client likes</legend>
          <p className="text-xs text-neutral-500">
            Up to 5. The AI copies their style and length, not their words.
          </p>
          {examples.map((ex, i) => (
            <div key={i} className="flex items-start gap-2">
              <textarea
                aria-label={`Example caption ${i + 1}`}
                rows={3}
                maxLength={700}
                className={`${inputClass} py-2`}
                value={ex}
                onChange={(e) => setExamples((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))}
              />
              <button
                type="button"
                aria-label={`Remove example ${i + 1}`}
                onClick={() => setExamples((xs) => (xs.length > 1 ? xs.filter((_, j) => j !== i) : [""]))}
                className="min-h-11 px-2 text-sm font-semibold text-red-700 underline"
              >
                Remove
              </button>
            </div>
          ))}
          {examples.length < 5 && (
            <button
              type="button"
              onClick={() => setExamples((xs) => [...xs, ""])}
              className="min-h-10 text-sm font-semibold underline"
            >
              + Add an example
            </button>
          )}
        </fieldset>
        <Toggle
          id="cp-learn"
          label="Learn from approved posts"
          hint="The AI also sees this client's 5 most recently approved captions, including the approver's edits, so it picks up their style over time."
          checked={learn}
          onChange={setLearn}
        />
        <Field label="SEO keywords" htmlFor="cp-kw" hint="Comma-separated.">
          <input
            id="cp-kw"
            className={inputClass}
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
          />
        </Field>
        <Field
          label="Hashtags on every post"
          htmlFor="cp-tags"
          hint="Space-separated, e.g. #plumbing #plumber"
        >
          <input
            id="cp-tags"
            className={inputClass}
            value={hashtags}
            onChange={(e) => setHashtags(e.target.value)}
          />
        </Field>
        <SaveButton status={a.status} />
      </form>
      <PromptPreview clientId={c.id} />
    </Section>
  );
}

function formatHour(h: number): string {
  if (h === 0) return "12:00 AM (midnight)";
  if (h === 12) return "12:00 PM (noon)";
  return h < 12 ? `${h}:00 AM` : `${h - 12}:00 PM`;
}

const WEEKDAYS = [
  [1, "Mon"],
  [2, "Tue"],
  [3, "Wed"],
  [4, "Thu"],
  [5, "Fri"],
  [6, "Sat"],
  [7, "Sun"],
] as const;

const CALENDAR_STATUS: Record<string, string> = {
  generating: "being planned",
  pending_approval: "waiting for approval",
  approved: "approved",
  failed: "failed",
};

function CalendarSection({
  data,
  patch,
  reload,
}: {
  data: Data;
  patch: SectionProps["patch"];
  reload: () => Promise<void>;
}) {
  const c = data.client;
  const [enabled, setEnabled] = useState(c.calendar_enabled);
  const [days, setDays] = useState<number[]>(c.calendar_days);
  const [hour, setHour] = useState(c.calendar_hour);
  const [remind, setRemind] = useState(c.calendar_reminder_hours);
  const [competitors, setCompetitors] = useState(c.competitors.join("\n"));
  const [imgInstr, setImgInstr] = useState(c.image_instructions ?? "");
  const [style, setStyle] = useState(c.visual_style ?? "");
  const a = useAction();
  const gen = useAction();
  const learn = useAction();
  const plan = (month: "this" | "next") =>
    void gen.run(async () => {
      const r = await api<{ month: string }>(`/api/admin/clients/${c.id}/calendar`, {
        method: "POST",
        body: JSON.stringify({ month }),
      });
      await reload();
      return `Planning ${r.month}. The approvers get a notification when the plan is ready (a few minutes).`;
    });
  return (
    <Section
      id="calendar"
      title="Content calendar (AI)"
      description="On the 1st of each month the AI researches the business, its website and competitors and plans posts on the days below. Approvers approve the plan (reminded until they do); then the AI makes each picture and caption a few days before its date and sends it for approval. These posts don't count toward the daily limit."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(() =>
            patch({
              calendar_enabled: enabled,
              calendar_days: days,
              calendar_hour: hour,
              calendar_reminder_hours: remind,
              competitors: competitors
                .split(/\n|,/)
                .map((x) => x.trim())
                .filter(Boolean),
              image_instructions: imgInstr.trim() || null,
              visual_style: style.trim() || null,
            }).then(() => "Content calendar settings saved."),
          );
        }}
      >
        <Toggle
          id="cal-on"
          label="Make a content calendar every month"
          hint="Uses OpenAI (web search and image generation): roughly $1–2 per client per month."
          checked={enabled}
          onChange={setEnabled}
        />
        <fieldset className="space-y-2">
          <legend className="font-medium">Posting days</legend>
          <div className="flex flex-wrap gap-2">
            {WEEKDAYS.map(([n, label]) => {
              const on = days.includes(n);
              return (
                <button
                  key={n}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setDays((d) => (on ? d.filter((x) => x !== n) : [...d, n].sort()))}
                  className={`min-h-10 rounded-lg border px-3 text-sm font-semibold ${on ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300 bg-white"}`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-neutral-500">
            {days.length} post{days.length === 1 ? "" : "s"} a week.
          </p>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Posting time" htmlFor="cal-hour" hint={`In the client's time zone (${c.timezone}).`}>
            <select
              id="cal-hour"
              className={inputClass}
              value={hour}
              onChange={(e) => setHour(Number(e.target.value))}
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {formatHour(h)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Remind approvers every" htmlFor="cal-remind" hint="Until the calendar is approved.">
            <select
              id="cal-remind"
              className={inputClass}
              value={remind}
              onChange={(e) => setRemind(Number(e.target.value))}
            >
              {[2, 3, 4, 6, 8, 12, 24].map((h) => (
                <option key={h} value={h}>
                  {h} hours
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field
          label="Competitors"
          htmlFor="cal-comp"
          hint="Their websites or Facebook pages, one per line (3 to 5 is plenty). The AI looks at what they post about."
        >
          <textarea
            id="cal-comp"
            rows={4}
            className={`${inputClass} py-2`}
            value={competitors}
            onChange={(e) => setCompetitors(e.target.value)}
            placeholder={"https://competitor-one.com\nhttps://www.facebook.com/competitortwo"}
          />
        </Field>
        <fieldset className="space-y-3 rounded-lg border border-neutral-200 p-3">
          <legend className="px-1 font-medium">AI pictures</legend>
          <p className="text-xs text-neutral-500">
            Every picture uses this client&apos;s brand colours ({c.brand_primary}, {c.brand_secondary}) as
            accents in the scene. The real logo, headline and phone number are added by the client&apos;s
            template, never drawn by the AI. Pictures also avoid what approvers asked to change on earlier AI
            pictures.
          </p>
          <Field
            label="Picture instructions"
            htmlFor="cal-img"
            hint="What the pictures should or shouldn't show. These win over the learned style."
          >
            <textarea
              id="cal-img"
              rows={3}
              maxLength={1500}
              className={`${inputClass} py-2`}
              value={imgInstr}
              onChange={(e) => setImgInstr(e.target.value)}
              placeholder={
                "Brick homes typical of Dallas suburbs.\nShow a technician in a navy work shirt from behind, never a face.\nNo snow scenes."
              }
            />
          </Field>
          <Field
            label="Learned picture style"
            htmlFor="cal-style"
            hint={
              c.visual_style_at
                ? `Learned ${new Date(c.visual_style_at).toLocaleDateString()} from ${c.visual_style_sources.instagram ?? 0} Instagram, ${c.visual_style_sources.facebook ?? 0} Facebook and ${c.visual_style_sources.approved ?? 0} approved posts (most-liked first). Relearned every month; you can edit it.`
                : "Not learned yet. It's learned from the client's Facebook/Instagram posts (most-liked first) and approved posts, every month."
            }
          >
            <textarea
              id="cal-style"
              rows={5}
              maxLength={2000}
              className={`${inputClass} py-2`}
              value={style}
              onChange={(e) => setStyle(e.target.value)}
            />
          </Field>
          {c.visual_style_sources.notes && (
            <p className="text-xs text-neutral-600">
              What their most-liked posts share: {c.visual_style_sources.notes}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={learn.status.kind === "busy"}
              onClick={() =>
                void learn.run(async () => {
                  await api(`/api/admin/clients/${c.id}/style`, { method: "POST" });
                  return "Learning from the latest posts. Reload this page in a minute to see the new style.";
                })
              }
              className="min-h-10 rounded-lg border border-neutral-300 px-3 text-sm font-semibold disabled:opacity-50"
            >
              Learn the style again now
            </button>
            <StatusText status={learn.status} />
          </div>
        </fieldset>
        <SaveButton status={a.status} disabled={days.length === 0} />
      </form>

      <div className="space-y-2 border-t border-neutral-100 pt-4">
        <p className="font-medium">Calendars</p>
        {data.calendars.length === 0 ? (
          <p className="text-sm text-neutral-600">None yet.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {data.calendars.map((cal) => (
              <li key={cal.id}>
                <strong>{monthTitle(cal.month)}</strong>: {CALENDAR_STATUS[cal.status] ?? cal.status}
                {cal.posts ? ` · ${cal.posts} posts` : ""}
                {cal.status === "failed" && cal.error && <span className="text-red-700"> ({cal.error})</span>}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={gen.status.kind === "busy"}
            onClick={() => plan("this")}
            className="min-h-10 rounded-lg border border-neutral-300 px-3 text-sm font-semibold disabled:opacity-50"
          >
            Plan this month now
          </button>
          <button
            type="button"
            disabled={gen.status.kind === "busy"}
            onClick={() => plan("next")}
            className="min-h-10 rounded-lg border border-neutral-300 px-3 text-sm font-semibold disabled:opacity-50"
          >
            Plan next month now
          </button>
          <Link href={`/c/${c.slug}/calendar`} className="text-sm font-semibold underline">
            Open the approver&apos;s calendar
          </Link>
        </div>
        <StatusText status={gen.status} />
      </div>
    </Section>
  );
}

function monthTitle(month: string) {
  const [y, m] = month.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function WorkflowSection({ c, patch }: SectionProps) {
  const [v, setV] = useState({
    max_pending: c.max_pending,
    max_attempts: c.max_attempts,
    reminder_hours: c.reminder_hours,
    auto_scrap_hours: c.auto_scrap_hours,
    amber_days: c.amber_days,
    red_days: c.red_days,
    nudge_audience: c.nudge_audience,
    show_raw_photo: c.show_raw_photo,
    max_posts_per_day: c.max_posts_per_day,
    publish_from_hour: c.publish_from_hour,
  });
  const a = useAction();
  const num = (key: keyof typeof v, label: string, hint: string, min = 1) => (
    <Field label={label} htmlFor={`wf-${key}`} hint={hint}>
      <input
        id={`wf-${key}`}
        type="number"
        min={min}
        className={inputClass}
        value={v[key] as number}
        onChange={(e) => setV((x) => ({ ...x, [key]: Number(e.target.value) }))}
      />
    </Field>
  );
  return (
    <Section
      id="workflow"
      title="Workflow"
      description="Defaults from the brief (§13); change them per client."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(() => patch(v).then(() => "Workflow saved."));
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {num("max_pending", "Posts awaiting approval at once", "Default 3")}
          {num("max_attempts", "Versions before scrapping", "Default 2 (v1 + one redesign)")}
          {num("reminder_hours", "Reminder after (hours)", "Default 24")}
          {num("auto_scrap_hours", "Auto-scrap after (hours)", "Default 72")}
          {num("amber_days", "Tile turns amber at (days)", "Default 3")}
          {num("red_days", "Tile turns red at (days)", "Default 7")}
          <Field label="Nudge when there's a posting gap" htmlFor="wf-nudge">
            <select
              id="wf-nudge"
              className={inputClass}
              value={v.nudge_audience}
              onChange={(e) =>
                setV((x) => ({ ...x, nudge_audience: e.target.value as typeof x.nudge_audience }))
              }
            >
              <option value="both">Approvers and technicians</option>
              <option value="approvers">Approvers only</option>
              <option value="techs">Technicians only</option>
            </select>
          </Field>
        </div>
        <div className="grid gap-4 border-t border-neutral-100 pt-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field
            label="Posts per day"
            htmlFor="wf-per-day"
            hint="Approved posts beyond this wait and go out on the next days, oldest first."
          >
            <select
              id="wf-per-day"
              className={inputClass}
              value={v.max_posts_per_day ?? ""}
              onChange={(e) =>
                setV((x) => ({ ...x, max_posts_per_day: e.target.value ? Number(e.target.value) : null }))
              }
            >
              <option value="">No limit</option>
              {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
                <option key={n} value={n}>
                  {n} a day
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Held posts go out at"
            htmlFor="wf-hour"
            hint={`In the client's time zone (${c.timezone}).`}
          >
            <select
              id="wf-hour"
              className={inputClass}
              disabled={v.max_posts_per_day === null}
              value={v.publish_from_hour}
              onChange={(e) => setV((x) => ({ ...x, publish_from_hour: Number(e.target.value) }))}
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {formatHour(h)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Toggle
          id="wf-raw"
          label="Approvers can view the original photo"
          checked={v.show_raw_photo}
          onChange={(b) => setV((x) => ({ ...x, show_raw_photo: b }))}
        />
        <SaveButton status={a.status} />
      </form>
    </Section>
  );
}

function PlatformsSection({
  data,
  patch,
  reload,
}: {
  data: Data;
  patch: SectionProps["patch"];
  reload: () => Promise<void>;
}) {
  const c = data.client;
  const m = data.meta;
  const [pageId, setPageId] = useState(m.fb_page_id ?? "");
  const [token, setToken] = useState("");
  const toggles = useAction();
  const meta = useAction();
  return (
    <Section
      id="platforms"
      title="Platforms & Meta"
      description="Where approved posts go. Publishing needs a verified Meta connection."
    >
      <div className="grid gap-1 sm:grid-cols-3">
        <Toggle
          id="pl-fb"
          label="Facebook"
          checked={c.post_to_fb}
          onChange={(b) => void toggles.run(() => patch({ post_to_fb: b }).then(() => "Saved."))}
        />
        <Toggle
          id="pl-ig"
          label="Instagram"
          checked={c.post_to_ig}
          onChange={(b) => void toggles.run(() => patch({ post_to_ig: b }).then(() => "Saved."))}
        />
        <Toggle
          id="pl-gbp"
          label="Google Business"
          hint="Tile only; posting comes later."
          checked={c.gbp_enabled}
          onChange={(b) => void toggles.run(() => patch({ gbp_enabled: b }).then(() => "Saved."))}
        />
      </div>
      <StatusText status={toggles.status} />

      <div
        className={`rounded-xl border p-4 ${m.connected ? "border-green-300 bg-green-50" : "border-neutral-200 bg-neutral-50"}`}
      >
        {m.connected ? (
          <div className="space-y-1 text-sm">
            <p className="font-semibold text-green-900">Connected to {m.page_name}</p>
            <p>
              Instagram: {m.ig_username ? `@${m.ig_username}` : <strong>no business account linked</strong>} ·
              Page ID {m.fb_page_id}
            </p>
            <p className="text-neutral-600">
              Token {m.token_hint} · verified {m.verified_at ? new Date(m.verified_at).toLocaleString() : ""}
            </p>
          </div>
        ) : (
          <p className="text-sm text-neutral-700">
            Not connected. Paste the Page ID and a system-user token, then verify.
          </p>
        )}
      </div>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void meta.run(async () => {
            const r = await api<{ warning: string | null }>(`/api/admin/clients/${c.id}/meta`, {
              method: "PUT",
              body: JSON.stringify({ fb_page_id: pageId, token }),
            });
            setToken("");
            await reload();
            return r.warning ?? "Verified and saved.";
          });
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Facebook Page ID" htmlFor="mt-page">
            <input
              id="mt-page"
              inputMode="numeric"
              className={inputClass}
              value={pageId}
              onChange={(e) => setPageId(e.target.value)}
            />
          </Field>
          <Field
            label="System-user access token"
            htmlFor="mt-token"
            hint="Saved securely and never shown again."
          >
            <input
              id="mt-token"
              type="password"
              autoComplete="off"
              className={inputClass}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={m.token_hint ?? ""}
            />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SaveButton status={meta.status} disabled={!pageId || token.length < 20}>
            Verify and save
          </SaveButton>
          {m.connected && (
            <button
              type="button"
              onClick={() =>
                void meta.run(async () => {
                  if (!confirm("Disconnect Meta? Publishing stops until it's connected again."))
                    return "Cancelled.";
                  await api(`/api/admin/clients/${c.id}/meta`, { method: "DELETE" });
                  await reload();
                  return "Disconnected.";
                })
              }
              className="min-h-11 text-sm font-semibold text-red-700 underline"
            >
              Disconnect
            </button>
          )}
        </div>
      </form>
    </Section>
  );
}

function TeamSection({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const c = data.client;
  const router = useRouter();
  const [techName, setTechName] = useState("");
  const [techPin, setTechPin] = useState("");
  const [invite, setInvite] = useState({ display_name: "", email: "", role: "approver" });
  const techA = useAction();
  const inviteA = useAction();
  const rowA = useAction();
  return (
    <Section
      id="team"
      title="Team"
      description="Each technician logs in with their name and their own PIN, and only sees this client. Approvers log in by email."
    >
      <div className="space-y-2">
        <h3 className="font-semibold">Technicians</h3>
        {data.techs.length === 0 && <p className="text-sm text-neutral-500">No technicians yet.</p>}
        <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200">
          {data.techs.map((t) => (
            <TechRow key={t.id} tech={t} reload={reload} />
          ))}
        </ul>
        <form
          className="flex flex-wrap items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void techA.run(async () => {
              await api(`/api/admin/clients/${c.id}/techs`, {
                method: "POST",
                body: JSON.stringify({ name: techName, pin: techPin }),
              });
              setTechName("");
              setTechPin("");
              await reload();
              return "Technician added. Give them their PIN.";
            });
          }}
        >
          <input
            aria-label="New technician name"
            className={`${inputClass} max-w-64`}
            value={techName}
            onChange={(e) => setTechName(e.target.value)}
            placeholder="Jose Ramirez"
          />
          <input
            aria-label="New technician PIN"
            inputMode="numeric"
            autoComplete="off"
            maxLength={8}
            className={`${inputClass} max-w-36`}
            value={techPin}
            onChange={(e) => setTechPin(e.target.value.replace(/\D/g, ""))}
            placeholder="PIN (4–8 digits)"
          />
          <SaveButton status={techA.status} disabled={!techName.trim() || techPin.length < 4}>
            Add
          </SaveButton>
        </form>
      </div>

      <div className="space-y-2">
        <h3 className="font-semibold">Approvers</h3>
        {data.members.length === 0 && (
          <p className="text-sm text-neutral-500">No approvers yet. Invite someone below.</p>
        )}
        <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200">
          {data.members.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
              <span>
                <strong>{m.display_name ?? m.email}</strong>{" "}
                <span className="text-neutral-500">{m.email}</span>{" "}
                {m.role === "admin" && (
                  <span className="rounded bg-neutral-100 px-1.5 text-xs">client admin</span>
                )}
              </span>
              <span className="flex items-center gap-3">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={m.notify_email_fallback}
                    onChange={(e) =>
                      void rowA.run(async () => {
                        await api(`/api/admin/members/${m.id}`, {
                          method: "PATCH",
                          body: JSON.stringify({ notify_email_fallback: e.target.checked }),
                        });
                        await reload();
                      })
                    }
                  />
                  Email if no push
                </label>
                <button
                  type="button"
                  onClick={() =>
                    void rowA.run(async () => {
                      if (!confirm(`Remove ${m.display_name ?? m.email}'s access to ${c.name}?`))
                        return "Cancelled.";
                      await api(`/api/admin/members/${m.id}`, { method: "DELETE" });
                      await reload();
                      router.refresh();
                      return "Access removed.";
                    })
                  }
                  className="min-h-10 font-semibold text-red-700 underline"
                >
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
        <StatusText status={rowA.status} />
        <form
          className="grid gap-2 sm:grid-cols-[1fr_1fr_auto_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            void inviteA.run(async () => {
              const r = await api<{ invited: boolean }>(`/api/admin/clients/${c.id}/members`, {
                method: "POST",
                body: JSON.stringify(invite),
              });
              setInvite({ display_name: "", email: "", role: "approver" });
              await reload();
              return r.invited ? "Invite email sent." : "They already had an account; access added.";
            });
          }}
        >
          <input
            aria-label="Approver name"
            className={inputClass}
            value={invite.display_name}
            onChange={(e) => setInvite((x) => ({ ...x, display_name: e.target.value }))}
            placeholder="Name"
          />
          <input
            aria-label="Approver email"
            type="email"
            className={inputClass}
            value={invite.email}
            onChange={(e) => setInvite((x) => ({ ...x, email: e.target.value }))}
            placeholder="owner@business.com"
          />
          <select
            aria-label="Role"
            className={inputClass}
            value={invite.role}
            onChange={(e) => setInvite((x) => ({ ...x, role: e.target.value }))}
          >
            <option value="approver">Approver</option>
            <option value="admin">Client admin</option>
          </select>
          <SaveButton status={inviteA.status} disabled={!invite.email || !invite.display_name}>
            Invite
          </SaveButton>
        </form>
      </div>
    </Section>
  );
}

const PIN_LABEL = {
  personal: { text: "Own PIN", cls: "bg-green-50 text-green-800" },
  team: { text: "Old team PIN: set their own", cls: "bg-amber-50 text-amber-900" },
  none: { text: "No PIN: can't log in", cls: "bg-red-50 text-red-800" },
} as const;

/** One technician: PIN status, set/change their PIN, (de)activate (D87). */
function TechRow({ tech: t, reload }: { tech: Data["techs"][number]; reload: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [pin, setPin] = useState("");
  const pinA = useAction();
  const rowA = useAction();
  const label = PIN_LABEL[t.pin];
  return (
    <li className="space-y-2 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex flex-wrap items-center gap-2">
          <span className={t.active ? "" : "text-neutral-400 line-through"}>{t.name}</span>
          {t.active && (
            <span className={`rounded px-1.5 text-xs font-medium ${label.cls}`}>{label.text}</span>
          )}
        </span>
        <span className="flex items-center gap-4">
          {t.active && (
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className="min-h-10 text-sm font-semibold underline"
            >
              {t.pin === "personal" ? "Change PIN" : "Set PIN"}
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              void rowA.run(async () => {
                await api(`/api/admin/techs/${t.id}`, {
                  method: "PATCH",
                  body: JSON.stringify({ active: !t.active }),
                });
                await reload();
                return t.active ? `${t.name} deactivated.` : `${t.name} reactivated.`;
              })
            }
            className="min-h-10 text-sm font-semibold underline"
          >
            {t.active ? "Deactivate" : "Reactivate"}
          </button>
        </span>
      </div>
      <StatusText status={rowA.status} />
      {editing && (
        <form
          className="flex flex-wrap items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void pinA.run(async () => {
              await api(`/api/admin/techs/${t.id}/pin`, { method: "POST", body: JSON.stringify({ pin }) });
              setPin("");
              setEditing(false);
              await reload();
              return `PIN saved. Give ${t.name} the new PIN; they'll need to log in again.`;
            });
          }}
        >
          <input
            aria-label={`New PIN for ${t.name}`}
            inputMode="numeric"
            autoComplete="off"
            maxLength={8}
            className={`${inputClass} max-w-36`}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
            placeholder="4–8 digits"
          />
          <SaveButton status={pinA.status} disabled={pin.length < 4}>
            Save PIN
          </SaveButton>
        </form>
      )}
      {!editing && <StatusText status={pinA.status} />}
    </li>
  );
}

/** Shows the exact prompt the AI gets for this client's next photo (D89). Nothing is sent. */
function PromptPreview({ clientId }: { clientId: string }) {
  const [prompt, setPrompt] = useState<{ system: string; user: string; approved_examples: number } | null>(
    null,
  );
  const a = useAction();
  return (
    <div className="space-y-2 border-t border-neutral-100 pt-4">
      <button
        type="button"
        onClick={() =>
          void a.run(async () => {
            setPrompt(
              await api<{ system: string; user: string; approved_examples: number }>(
                `/api/admin/clients/${clientId}/prompt-preview`,
              ),
            );
            return "Preview ready. Save first to see unsaved changes.";
          })
        }
        className="min-h-10 text-sm font-semibold underline"
      >
        {prompt ? "Refresh the AI prompt preview" : "Preview what the AI is told"}
      </button>
      <StatusText status={a.status} />
      {prompt && (
        <div className="space-y-2 text-xs">
          <p className="text-neutral-600">
            For this client&apos;s first service and city. Recently approved captions included:{" "}
            {prompt.approved_examples}.
          </p>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-neutral-50 p-3">
            {prompt.system}
            {"\n\n— — —\n\n"}
            {prompt.user}
          </pre>
        </div>
      )}
    </div>
  );
}
