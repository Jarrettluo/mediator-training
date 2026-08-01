import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "File Manager",
  description: "Cloud storage file manager with grid/list views, file search, storage usage, and quick actions.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
