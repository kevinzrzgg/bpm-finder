import type { PageContent, SiteConfig } from "../../lib/content";
import { LegalDoc } from "./LegalDoc";

export function CookiesPage({ content, config }: { content: PageContent; config: SiteConfig }) {
  return <LegalDoc route="/cookies/" content={content} config={config} />;
}
