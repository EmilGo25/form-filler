import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Form Filler',
  description: 'Import a PDF, auto-detect its blanks, fill them in, export.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
