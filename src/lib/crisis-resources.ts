export interface CrisisLine {
  name: string;
  contact: string;
  detail: string;
}

export interface CountryCrisisResources {
  code: string;
  countryName: string;
  emergencyNumber: string;
  lines: CrisisLine[];
}

export const CRISIS_DIRECTORY: Record<string, CountryCrisisResources> = {
  US: {
    code: "US",
    countryName: "United States",
    emergencyNumber: "911",
    lines: [
      {
        name: "988 Suicide & Crisis Lifeline",
        contact: "Call or text 988",
        detail: "Free, confidential 24/7 support across the US.",
      },
      {
        name: "Crisis Text Line",
        contact: "Text HOME to 741741",
        detail: "24/7 free text support with a trained crisis counselor.",
      },
    ],
  },
  CA: {
    code: "CA",
    countryName: "Canada",
    emergencyNumber: "911",
    lines: [
      {
        name: "Suicide Crisis Helpline",
        contact: "Call or text 988",
        detail: "24/7 bilingual support anywhere in Canada.",
      },
      {
        name: "Kids Help Phone",
        contact: "Text CONNECT to 686868",
        detail: "Confidential crisis support via text.",
      },
    ],
  },
  IN: {
    code: "IN",
    countryName: "India",
    emergencyNumber: "112",
    lines: [
      {
        name: "Tele-MANAS (Govt. of India)",
        contact: "Call 14416 or 1800-891-4416",
        detail: "Free 24/7 mental health support across India.",
      },
      {
        name: "Kiran Mental Health Helpline",
        contact: "Call 1800-599-0019",
        detail: "24/7 toll-free national helpline.",
      },
    ],
  },
  GB: {
    code: "GB",
    countryName: "United Kingdom",
    emergencyNumber: "999",
    lines: [
      {
        name: "Samaritans",
        contact: "Call 116 123",
        detail: "Free 24/7 listening and crisis support.",
      },
      {
        name: "NHS Mental Health Services",
        contact: "Call 111",
        detail: "Urgent mental health advice and local crisis teams.",
      },
    ],
  },
  AU: {
    code: "AU",
    countryName: "Australia",
    emergencyNumber: "000",
    lines: [
      {
        name: "Lifeline Australia",
        contact: "Call 13 11 14 or text 0477 13 11 14",
        detail: "24/7 confidential crisis support.",
      },
      {
        name: "Beyond Blue",
        contact: "Call 1300 22 4636",
        detail: "24/7 mental health counseling.",
      },
    ],
  },
  NZ: {
    code: "NZ",
    countryName: "New Zealand",
    emergencyNumber: "111",
    lines: [
      {
        name: "Need to talk?",
        contact: "Call or text 1737",
        detail: "Free 24/7 support from a trained counselor.",
      },
    ],
  },
  IE: {
    code: "IE",
    countryName: "Ireland",
    emergencyNumber: "112 or 999",
    lines: [
      {
        name: "Samaritans Ireland",
        contact: "Call 116 123",
        detail: "Free 24/7 confidential support.",
      },
      {
        name: "Text About It",
        contact: "Text HELLO to 50808",
        detail: "24/7 anonymous crisis text line.",
      },
    ],
  },
  DE: {
    code: "DE",
    countryName: "Germany",
    emergencyNumber: "112",
    lines: [
      {
        name: "TelefonSeelsorge",
        contact: "Call 0800 111 0 111 or 0800 111 0 222",
        detail: "Free 24/7 confidential support.",
      },
    ],
  },
  FR: {
    code: "FR",
    countryName: "France",
    emergencyNumber: "112",
    lines: [
      {
        name: "Numéro national de prévention du suicide",
        contact: "Call 3114",
        detail: "Free 24/7 national crisis helpline.",
      },
    ],
  },
  SG: {
    code: "SG",
    countryName: "Singapore",
    emergencyNumber: "995",
    lines: [
      {
        name: "Samaritans of Singapore (SOS)",
        contact: "Call 1767 or WhatsApp 9151 1767",
        detail: "24/7 confidential crisis support.",
      },
    ],
  },
  JP: {
    code: "JP",
    countryName: "Japan",
    emergencyNumber: "119",
    lines: [
      {
        name: "TELL Lifeline",
        contact: "Call 03-5774-0992",
        detail: "Confidential English-language support.",
      },
      {
        name: "Yorisoi Hotline",
        contact: "Call 0120-279-338",
        detail: "24/7 multilingual support in Japan.",
      },
    ],
  },
};

export const INTERNATIONAL_FALLBACK: CountryCrisisResources = {
  code: "INTL",
  countryName: "International",
  emergencyNumber: "112 / 911 / 999",
  lines: [
    {
      name: "Find A Helpline",
      contact: "https://findahelpline.com",
      detail: "Free, confidential crisis support directory in 130+ countries.",
    },
    {
      name: "Befrienders Worldwide",
      contact: "https://www.befrienders.org",
      detail: "Global emotional support centers.",
    },
  ],
};

const TIMEZONE_TO_COUNTRY: Record<string, string> = {
  "Asia/Kolkata": "IN",
  "Asia/Calcutta": "IN",
  "Europe/London": "GB",
  "Europe/Dublin": "IE",
  "Europe/Berlin": "DE",
  "Europe/Paris": "FR",
  "Asia/Singapore": "SG",
  "Asia/Tokyo": "JP",
  "Pacific/Auckland": "NZ",
  "Australia/Sydney": "AU",
  "Australia/Melbourne": "AU",
  "Australia/Brisbane": "AU",
  "Australia/Perth": "AU",
  "America/Toronto": "CA",
  "America/Vancouver": "CA",
  "America/Montreal": "CA",
  "America/New_York": "US",
  "America/Chicago": "US",
  "America/Denver": "US",
  "America/Los_Angeles": "US",
};

export function inferCountryCode(opts: {
  headerCountry?: string | null;
  locale?: string | null;
  timezone?: string | null;
}): string {
  const hc = opts.headerCountry?.trim().toUpperCase();
  if (hc && CRISIS_DIRECTORY[hc]) return hc;

  if (opts.locale) {
    const match = opts.locale.match(/[-_]([A-Za-z]{2})\b/);
    const region = match?.[1]?.toUpperCase();
    if (region && CRISIS_DIRECTORY[region]) return region;
  }

  if (opts.timezone) {
    const mapped = TIMEZONE_TO_COUNTRY[opts.timezone];
    if (mapped && CRISIS_DIRECTORY[mapped]) return mapped;
    if (opts.timezone.startsWith("Australia/")) return "AU";
    if (opts.timezone.startsWith("America/")) return "US";
  }

  return "INTL";
}

export function getCrisisResourcesForCountry(
  countryCode?: string | null
): CountryCrisisResources {
  const upper = countryCode?.trim().toUpperCase();
  if (upper && CRISIS_DIRECTORY[upper]) {
    return CRISIS_DIRECTORY[upper];
  }
  return INTERNATIONAL_FALLBACK;
}
