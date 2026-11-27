import type { RenderData } from "./renderer";

/** Sample text sets for the template editor and the text-fit tests (§9.5). */
export const SAMPLE_TEXT: Record<"short" | "long" | "extreme", RenderData> = {
  short: {
    headline: "Leak fixed fast",
    badge: "Leak Repair",
    service: "Leak Repair",
    city: "Plano",
    phone: "(214) 308-2287",
    website: "anytimeplumbing365.com",
    client_name: "Anytime Plumbing 365",
  },
  long: {
    headline: "Brand-new 50-gallon water heater installed and running the same afternoon",
    badge: "Water Heater Installation",
    service: "Tankless Water Heater Installation & Gas Line Upgrade",
    city: "North Richland Hills",
    phone: "(214) 308-2287",
    website: "www.anytimeplumbing365.com",
    client_name: "Anytime Plumbing 365",
  },
  extreme: {
    headline:
      "Supercalifragilisticexpialidocious emergency sewer line replacement completed overnight with zero mess left behind for the homeowner and their very patient neighbours",
    badge: "Emergency Sewer Line Replacement Specialists",
    service: "Emergency Sewer Line Replacement, Hydro-Jetting and Camera Inspection",
    city: "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch",
    phone: "+1 (214) 308-2287 ext. 12345",
    website: "www.anytimeplumbing365-emergency-services.example.com",
    client_name: "Anytime Plumbing 365",
  },
};

export type SampleTextSet = keyof typeof SAMPLE_TEXT;
