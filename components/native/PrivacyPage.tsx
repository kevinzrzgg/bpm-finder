import type { PageContent, SiteConfig } from "../../lib/content";
import { LegalDoc } from "./LegalDoc";

export function PrivacyPage({ content, config }: { content: PageContent; config: SiteConfig }) {
  return <LegalDoc route="/privacy/" content={content} config={config} />;
}
