import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Credit Card Tracker",
  description: "Track all your credit card spends from Gmail",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
