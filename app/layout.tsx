import type { Metadata, Viewport } from 'next';
import './globals.css';
import { getScenarioPresentation } from '@/lib/presentation';
import { UiProviders } from '@/components/UiProviders';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

const recipeUrl = process.env.NEXT_PUBLIC_RECIPE_URL;
const recipeCoverUrl = 'https://raw.githubusercontent.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo/main/docs/recipe-cover.webp';
const presentation = getScenarioPresentation();

export const metadata: Metadata = {
  title: presentation.name + ' | Agora',
  description: presentation.summary,
  ...(recipeUrl ? { alternates: { canonical: recipeUrl } } : {}),
  openGraph: {
    type: 'website',
    ...(recipeUrl ? { url: recipeUrl, siteName: 'Agora Recipes' } : {}),
    title: presentation.name + ' | Agora',
    description: presentation.summary,
    images: [{
      url: recipeCoverUrl,
      alt: presentation.name,
    }],
  },
  twitter: {
    card: 'summary_large_image',
    title: presentation.name + ' | Agora',
    description: presentation.summary,
    images: [recipeCoverUrl],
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
    <html lang="en-US" className="h-full dark agent-ui-root ui-root" data-ui-mode="dark" suppressHydrationWarning>
      <body className="h-full min-h-screen">
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{if(new URLSearchParams(location.search).get('embed')==='true')" +
              "document.documentElement.setAttribute('data-recipe-embed','true')}catch(_){}",
          }}
        />
        <UiProviders>{children}</UiProviders>
      </body>
    </html>
  );
}
