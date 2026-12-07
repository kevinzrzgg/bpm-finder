import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import { HomePage } from "./HomePage";
import { ComparePage } from "./ComparePage";
import { GuidePage } from "./GuidePage";
import { ContactPage } from "./ContactPage";
import { AccountPage } from "./AccountPage";
import { CookiePolicyPage } from "./CookiePolicyPage";
import { PricingPage } from "./PricingPage";
import { TapTempoPage } from "./TapTempoPage";
import { PrivacyPage } from "./PrivacyPage";
import { RefundPolicyPage } from "./RefundPolicyPage";
import { TermsPage } from "./TermsPage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/bpm-finder-vs-tunebat/": ComparePage,
  "/bpm-key-finder/": GuidePage,
  "/how-to-find-the-bpm-of-a-song/": GuidePage,
  "/contact/": ContactPage,
  "/account/": AccountPage,
  "/cookie-policy/": CookiePolicyPage,
  "/pricing/": PricingPage,
  "/tap-tempo/": TapTempoPage,
  "/privacy/": PrivacyPage,
  "/refund-policy/": RefundPolicyPage,
  "/terms/": TermsPage,
};

