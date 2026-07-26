import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("host") || "localhost:3000";
  const protocol = host.includes("localhost") ? "http" : "https";
  const image = `${protocol}://${host}/og.png`;
  return {
    title: "Line Market — Stock Price Terminal",
    description: "Explore historical stock prices across flexible time ranges.",
    openGraph: {
      title: "Line Market — Stock Price Terminal",
      description: "See the market. Choose the range.",
      images: [{ url: image, width: 1200, height: 630, alt: "Line Market stock price terminal" }],
    },
    twitter: {
      card: "summary_large_image",
      title: "Line Market — Stock Price Terminal",
      description: "See the market. Choose the range.",
      images: [image],
    },
  };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
