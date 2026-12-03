import type { PageContent, SiteConfig } from "../../lib/content";
import { LegalDoc } from "./LegalDoc";

export function CookiePolicyPage({ content, config }: { content: PageContent; config: SiteConfig }) {
  return <LegalDoc route="/cookie-policy/" content={content} config={config} />;
}
