import { Link } from "react-router-dom";
import sankashMark from "@/assets/sankash-mark.png";
import WhatsAppSupportLink from "@/components/WhatsAppSupportLink";

const footerSections = [
  {
    title: "For Agents",
    links: [
      { label: "For Travel Agents", href: "/for-travel-agents" },
      { label: "EMI Calculator", href: "/emi-calculator" },
      { label: "Lending", href: "/solutions/lending" },
      { label: "Insurance", href: "/solutions/insurance" },
      { label: "Payments", href: "/solutions/payments" },
    ],
  },
  {
    title: "More",
    links: [
      { label: "For Travelers", href: "/for-travelers" },
      { label: "Holidays by Budget", href: "/holidays" },
      { label: "Integrations", href: "/developers" },
    ],
  },
  {
    title: "Company",
    links: [
      { label: "About Us", href: "/about" },
      { label: "Contact", href: "/contact" },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Privacy Policy", href: "/privacy" },
      { label: "Terms of Service", href: "/terms" },
      { label: "Security", href: "/security" },
    ],
  },
];

const SiteFooter = () => {
  return (
    <footer className="bg-brand-deep">
      <div className="container py-8 md:py-14">
        <div className="grid grid-cols-2 gap-5 md:grid-cols-5 md:gap-8">
          <div className="col-span-2 md:col-span-1 space-y-3">
            <Link to="/" className="flex items-center" aria-label="SanKash home">
              <img src={sankashMark} alt="SanKash logo" className="h-12 w-auto object-contain" />
            </Link>
            <p className="text-[13px] text-primary-foreground/50 leading-relaxed">
              Lending. Insurance. Payments.<br />Built for travel growth.
            </p>
            <WhatsAppSupportLink sourcePage="footer" onDark />
          </div>

          {footerSections.map((section) => (
            <div key={section.title}>
              <h4 className="font-heading font-semibold text-primary-foreground/80 text-[13px] mb-3">{section.title}</h4>
              <ul className="space-y-1.5">
                {section.links.map((link) => (
                  <li key={link.label}>
                    <Link
                      to={link.href}
                      className="text-[13px] text-primary-foreground/35 hover:text-primary-foreground/60 transition-colors"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="border-t border-primary-foreground/8 mt-8 pt-4 flex flex-col sm:flex-row justify-between items-center gap-2">
          <p className="text-[11px] text-primary-foreground/25">© {new Date().getFullYear()} SanKash. All rights reserved.</p>
          <p className="text-[11px] text-primary-foreground/25">Made in India 🇮🇳</p>
        </div>
      </div>
    </footer>
  );
};

export default SiteFooter;
