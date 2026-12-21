import type { Metadata, Viewport } from 'next';
import './globals.css';
import { getScenarioPresentation } from '@/lib/presentation';
import { UiProviders } from '@/components/UiProviders';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export const metadata: Metadata = {
  title: getScenarioPresentation().name + ' | Agora',
  description: getScenarioPresentation().summary,
  alternates: { canonical: 'https://recipes.agora.io/recipes/agora-clinic-appointment-assistant-demo' },
  openGraph: {
    type: 'website',
    url: 'https://recipes.agora.io/recipes/agora-clinic-appointment-assistant-demo',
    siteName: 'Agora Recipes',
    title: getScenarioPresentation().name + ' | Agora',
    description: getScenarioPresentation().summary,
    images: [{
      url: 'https://raw.githubusercontent.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo/main/docs/recipe-cover.webp',
      alt: getScenarioPresentation().name,
    }],
  },
  twitter: {
    card: 'summary_large_image',
    title: getScenarioPresentation().name + ' | Agora',
    description: getScenarioPresentation().summary,
    images: ['https://raw.githubusercontent.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo/main/docs/recipe-cover.webp'],
  },
  icons: {
    icon: [
      { url: '/favicon.ico' },
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png' }],
    other: [
      {
        url: '/android-chrome-192x192.png',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        url: '/android-chrome-512x512.png',
        sizes: '512x512',
        type: 'image/png',
      },
    ],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en-US" className="h-full dark agent-ui-root ui-root" data-ui-mode="dark">
      <body className="h-full min-h-screen"><UiProviders>{children}</UiProviders></body>
    </html>
  );
}
