import type { MetadataRoute } from "next";

/*
  Lets the app be added to a phone's home screen: its own icon, and it opens
  full screen without the browser's address bar. Served without sign-in (see
  proxy.ts), since the phone asks for it before anyone has signed in.
*/
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Destinytion Hotel Admin",
    short_name: "Destinytion",
    description: "Quotations, bills and payments.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f4f5f7",
    theme_color: "#fcfcfd",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      // Android crops this one to its own shape (circle, squircle), so its picture sits well inside the edges.
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
