import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { ErrorNote } from "@/components/error-note";
import { NavProgress } from "@/components/nav-progress";

// latin-ext carries the rupee sign.
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin", "latin-ext"],
  axes: ["opsz"],
});

const themeScript = `try{var t=localStorage.getItem("theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t}catch(e){}`;

export const metadata: Metadata = {
  title: "Hotel Admin",
  description: "Bills, clients and room inventory.",
  // A private app: keep it out of search results.
  robots: { index: false, follow: false },
  // On an iPhone, "Add to Home Screen" uses this icon and name, and opens it full screen.
  icons: { apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "Destinytion", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // The colour of the phone's top bar when the app runs from the home screen.
  themeColor: "#fcfcfd",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-theme="light"
      className={`${inter.variable} antialiased`}
      suppressHydrationWarning
    >
      <head>
        {/* Applies the saved theme before the first paint. */}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="font-sans">
        {children}
        {/* A mistake shown below the part on screen is also noted near the bottom, on every page. */}
        <ErrorNote />
        <NavProgress />
      </body>
    </html>
  );
}
