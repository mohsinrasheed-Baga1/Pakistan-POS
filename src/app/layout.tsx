import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as SonnerToaster } from "@/components/ui/sonner";
import { ThemeProvider } from "@/components/theme-provider";
import { Providers } from "@/components/providers";
import { LicenseGate } from "@/components/license/license-gate";
// v2.10.162: brand color theme (whole-software palette) — see src/lib/brand-theme.tsx
import { BrandThemeProvider } from "@/lib/brand-theme";

// v2.10.20: Force dynamic rendering on Vercel to prevent prerendering errors
export const dynamic = "force-dynamic";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Pakistan POS — Shop Management System",
  description: "Pakistan POS — Point of Sale system with barcode scanner, products and sales management",
  viewport: "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const isVercel = process.env.VERCEL === "1" || process.env.NEXT_PUBLIC_IS_VERCEL === "true";

  return (
    <html lang="en" suppressHydrationWarning dir="ltr">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        {/* v2.10.162: apply the saved brand theme BEFORE first paint so the
            app never flashes the default green when another theme is saved.
            (Blocking inline script at the top of <body> — same technique
            next-themes uses for the light/dark class.) */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var t=localStorage.getItem('pos-brand-theme');if(t)document.documentElement.setAttribute('data-theme',t);}catch(e){}",
          }}
        />
        {/* v2.10.162: display modes — light / dark / midnight (OLED) / system.
            "midnight" maps to a single .midnight class (dark styles + pure-black
            surfaces, see globals.css); "light" maps to harmless .light-mode. */}
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          enableSystem
          themes={["light", "dark", "midnight"]}
          value={{ light: "light-mode", dark: "dark", midnight: "midnight" }}
          enableColorScheme={false}
          disableTransitionOnChange
        >
          <BrandThemeProvider>
            <Providers>
            {/* v2.10.20: Skip LicenseGate on Vercel — web portal doesn't need license check */}
            {isVercel ? (
              children
            ) : (
              <LicenseGate showBanner={false}>
                {children}
              </LicenseGate>
            )}
            <Toaster />
            <SonnerToaster position="top-center" richColors />
            </Providers>
          </BrandThemeProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
