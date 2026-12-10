import type { Metadata, Viewport } from "next";
import { Manrope } from "next/font/google";
import { ServiceWorker } from "@/components/service-worker";
import "./globals.css";

const font = Manrope({ subsets: ["latin", "cyrillic"], variable: "--font-app", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Health", template: "%s · Health" },
  description: "Ваши данные о здоровье, готовность к нагрузке и советы на каждый день.",
  applicationName: "Health",
  appleWebApp: { capable: true, title: "Health", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "dark",
  themeColor: "#07080b",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ru" className={`${font.variable} h-full antialiased`}>
      <body className="min-h-full">
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
