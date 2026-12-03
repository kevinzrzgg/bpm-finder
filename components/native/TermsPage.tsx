import type { PageContent, SiteConfig } from "../../lib/content";
import { LegalDoc } from "./LegalDoc";

export function TermsPage({ content, config }: { content: PageContent; config: SiteConfig }) {
  return <LegalDoc route="/terms/" content={content} config={config} />;
}
