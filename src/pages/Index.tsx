import SiteLayout from "@/components/SiteLayout";
import SEOHead, { organizationSchema, websiteSchema } from "@/components/SEOHead";
import { HOME_SEO } from "@/lib/site-seo";
import HomepageHero from "@/components/home/HomepageHero";
import TrustBar from "@/components/home/TrustBar";
import AgentToolkit from "@/components/home/AgentToolkit";
import AgentValueProp from "@/components/home/AgentValueProp";
import SecondaryPaths from "@/components/home/SecondaryPaths";
import HomepageCTA from "@/components/home/HomepageCTA";
import StickyMobileCTA from "@/components/home/StickyMobileCTA";

const Index = () => {
  return (
    <SiteLayout>
      <SEOHead
        title={HOME_SEO.title}
        description={HOME_SEO.description}
        ogImage={HOME_SEO.image}
        jsonLd={[organizationSchema, websiteSchema]}
      />
      <HomepageHero />
      <TrustBar />
      <AgentToolkit />
      <AgentValueProp />
      <SecondaryPaths />
      <HomepageCTA />
      <StickyMobileCTA />
    </SiteLayout>
  );
};

export default Index;
