import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Rule Book",
    short_name: "Rule Book",
    description:
      "A personal ruled-paper notebook for honest daily rules and gentle accountability.",
    start_url: "/",
    display: "standalone",
    background_color: "#fcf8ee",
    theme_color: "#fcf8ee",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
