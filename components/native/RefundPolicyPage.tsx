import type { PageContent, SiteConfig } from "../../lib/content";
import { LegalDoc } from "./LegalDoc";

export function RefundPolicyPage({ content, config }: { content: PageContent; config: SiteConfig }) {
  return <LegalDoc route="/refund-policy/" content={content} config={config} />;
}
