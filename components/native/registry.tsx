import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import { HomePage } from "./HomePage";
import { AccountPage } from "./AccountPage";
import { BpmCalculatorPage } from "./BpmCalculatorPage";
import { ComparePage } from "./ComparePage";
import { BpmKeyFinderPage } from "./BpmKeyFinderPage";
import { ContactPage } from "./ContactPage";
import { CookiePolicyPage } from "./CookiePolicyPage";
import { CookiesPage } from "./CookiesPage";
import { GuidePage } from "./GuidePage";
import { PricingPage } from "./PricingPage";
import { PrivacyPage } from "./PrivacyPage";
import { RefundPolicyPage } from "./RefundPolicyPage";
import { RefundPage } from "./RefundPage";
import { SongKeyFinderPage } from "./SongKeyFinderPage";
import { TapTempoPage } from "./TapTempoPage";
import { TempoCalculatorPage } from "./TempoCalculatorPage";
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
  "/account/": AccountPage,
  "/bpm-calculator/": BpmCalculatorPage,
  "/bpm-finder-vs-tunebat/": ComparePage,
  "/bpm-key-finder/": BpmKeyFinderPage,
  "/contact/": ContactPage,
  "/cookie-policy/": CookiePolicyPage,
  "/cookies/": CookiesPage,
  "/how-to-find-the-bpm-of-a-song/": GuidePage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/refund-policy/": RefundPolicyPage,
  "/refund/": RefundPage,
  "/song-key-finder/": SongKeyFinderPage,
  "/tap-tempo/": TapTempoPage,
  "/tempo-calculator/": TempoCalculatorPage,
  "/terms/": TermsPage,
};

