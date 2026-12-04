import type { Metadata } from "next";

import { SiteHeader, SiteFooter } from "../../components/site/SiteChrome";
import { AccountPage } from "../../components/native/AccountPage";
import { recipeStyles } from "../../components/native/recipe-styles";
import { staticAssetHref } from "../../lib/static-assets";
import { siteConfig } from "../../lib/site-config";
import { defaultStrings } from "../../lib/ui-strings";

export const metadata: Metadata = {
  title: "Your account | BPM Finder",
  description: "The Google account signed in on this device, and a way to sign out.",
  robots: { index: false, follow: true },
};

export default function Page() {
  const config = siteConfig;
  const strings = defaultStrings;
  const recipeStylesHref = staticAssetHref(recipeStyles);
  return (
    <html lang="en">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        {recipeStyles ? (
          recipeStylesHref ? (
            <link rel="stylesheet" href={recipeStylesHref} />
          ) : (
            <style data-shipsite-sheet="recipe" dangerouslySetInnerHTML={{ __html: recipeStyles }} />
          )
        ) : null}
      </head>
      <body>
        <SiteHeader config={config} strings={strings} />
        <main id="main">
          <AccountPage />
        </main>
        <SiteFooter config={config} strings={strings} />
      </body>
    </html>
  );
}
