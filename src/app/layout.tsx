import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { ToastProvider, Toaster } from "@/hooks/useToast";
import "./globals.css";

const cinzel = localFont({
  variable: "--font-cinzel",
  src: "./fonts/cinzel-latin.woff2",
  weight: "400 900",
  display: "swap",
});

const ibmPlexMono = localFont({
  variable: "--font-ibm-plex-mono",
  src: [
    { path: "./fonts/ibm-plex-mono-latin-400.woff2", weight: "400" },
    { path: "./fonts/ibm-plex-mono-latin-500.woff2", weight: "500" },
    { path: "./fonts/ibm-plex-mono-latin-600.woff2", weight: "600" },
  ],
  display: "swap",
  adjustFontFallback: false,
  fallback: ["monospace"],
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  title: "战锤托盘生成器 | Tray Creator",
  description: "战锤微缩模型移动托盘参数化建模工具，支持实时 3D 预览和 STL 导出",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" className="dark" suppressHydrationWarning>
      <body
        className={`${cinzel.variable} ${ibmPlexMono.variable} font-sans antialiased`}
      >
        <ToastProvider>
          {children}
          <Toaster />
        </ToastProvider>
      </body>
    </html>
  );
}
