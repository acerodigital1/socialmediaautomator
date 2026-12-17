import { describe, expect, test } from "vitest";
import { buildImagePrompt, businessPhrase } from "@/lib/calendar/plan";
import { buildCopyPrompt, type CopyContext } from "@/lib/n8n/copy-prompt";

const ctx: CopyContext = {
  clientName: "Self Storage 214",
  phone: null,
  website: null,
  brandVoice: null,
  seoKeywords: [],
  baseHashtags: [],
  serviceLabel: "RV Parking",
  serviceShort: "RV Parking",
  city: "Crowley",
  attempt: 1,
  rejectNote: null,
  rejected: [],
};

describe("business type (D92)", () => {
  test("defaults to home services, else uses the client's type", () => {
    expect(businessPhrase(null)).toBe("a local home-services business");
    expect(businessPhrase("  ")).toBe("a local home-services business");
    expect(businessPhrase("a self storage facility")).toBe("a local self storage facility");
    expect(businessPhrase("Local self storage facility")).toBe("a local self storage facility");
  });

  test("captions describe the business and don't assume a technician's job", () => {
    const home = buildCopyPrompt(ctx).system;
    expect(home).toContain("home-services business");
    expect(home).toContain("technician");
    const storage = buildCopyPrompt({ ...ctx, businessType: "self storage facility" }).system;
    expect(storage).toContain("Self Storage 214, a local self storage facility.");
    expect(storage).not.toContain("technician");
    expect(storage).not.toContain("home-services");
    const cal = buildCopyPrompt({
      ...ctx,
      businessType: "self storage facility",
      calendar: { topic: "Winter RV storage", kind: "tip", notes: null, headline: null },
    }).system;
    expect(cal).toContain("useful advice for local customers");
  });

  test("pictures aren't set in a home for other businesses", () => {
    const p = buildImagePrompt({
      clientName: "Self Storage 214",
      businessType: "self storage facility",
      services: ["RV Parking"],
      imageBrief: "Rows of drive-up units",
      topic: "Drive-up access",
      city: "Crowley",
    });
    expect(p).toContain("a local self storage facility");
    expect(p).toContain("Setting: in or around Crowley, USA.");
    expect(p).not.toContain("ordinary home");
  });
});
