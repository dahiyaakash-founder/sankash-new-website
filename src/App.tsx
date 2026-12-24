import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import RouteTracker from "./components/RouteTracker";

// Eagerly load homepage (critical path)
import Index from "./pages/Index";

// Lazy-load all other pages
const ForAgents = lazy(() => import("./pages/ForAgents"));
const ForTravelAgents = lazy(() => import("./pages/ForTravelAgents"));
const ForTravelers = lazy(() => import("./pages/ForTravelers"));
const Solutions = lazy(() => import("./pages/Solutions"));
const Lending = lazy(() => import("./pages/Lending"));
const Insurance = lazy(() => import("./pages/Insurance"));
const Payments = lazy(() => import("./pages/Payments"));
const Developers = lazy(() => import("./pages/Developers"));
const About = lazy(() => import("./pages/About"));
const Contact = lazy(() => import("./pages/Contact"));
const Holidays = lazy(() => import("./pages/Holidays"));
const HolidayDestination = lazy(() => import("./pages/HolidayDestination"));
const EmiCalculator = lazy(() => import("./pages/EmiCalculator"));
const Resources = lazy(() => import("./pages/Resources"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const TermsOfService = lazy(() => import("./pages/TermsOfService"));
const Security = lazy(() => import("./pages/Security"));
const NotFound = lazy(() => import("./pages/NotFound"));
const LinkRedirect = lazy(() => import("./pages/LinkRedirect"));

// Ops pages — lazy loaded
const OpsLogin = lazy(() => import("./pages/ops/OpsLogin"));
const OpsWork = lazy(() => import("./pages/ops/OpsWork"));
const WorkProviders = lazy(() => import("./components/ops/work/WorkProviders"));
const OpsDashboard = lazy(() => import("./pages/ops/OpsDashboard"));
const OpsCallback = lazy(() => import("./pages/ops/OpsCallback"));
const OpsHello = lazy(() => import("./pages/ops/OpsHello"));
const OpsLeads = lazy(() => import("./pages/ops/OpsLeads"));
const OpsLeadDetail = lazy(() => import("./pages/ops/OpsLeadDetail"));
const OpsTeamManagement = lazy(() => import("./pages/ops/OpsTeamManagement"));
const OpsAcceptInvite = lazy(() => import("./pages/ops/OpsAcceptInvite"));
const ProtectedOpsRoute = lazy(() => import("./components/ops/ProtectedOpsRoute"));

const Sonner = lazy(() => import("@/components/ui/sonner").then(({ Toaster }) => ({ default: Toaster })));
const OpsAuthProvider = lazy(() => import("@/hooks/use-auth").then(({ AuthProvider }) => ({ default: AuthProvider })));

const LazyFallback = () => (
  <div className="min-h-screen flex items-center justify-center">
    <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
  </div>
);

export const routeElements = (
  <>
    <Route path="/" element={<Index />} />
    <Route path="/for-agents" element={<ForAgents />} />
    <Route path="/for-travel-agents" element={<ForTravelAgents />} />
    <Route path="/solutions" element={<Solutions />} />
    <Route path="/solutions/lending" element={<Lending />} />
    <Route path="/solutions/insurance" element={<Insurance />} />
    <Route path="/solutions/payments" element={<Payments />} />
    <Route path="/developers" element={<Developers />} />
    <Route path="/holidays" element={<Holidays />} />
    <Route path="/holidays/:slug" element={<HolidayDestination />} />
    <Route path="/emi-calculator" element={<EmiCalculator />} />
    <Route path="/resources" element={<Resources />} />
    <Route path="/blog" element={<Resources />} />
    <Route path="/guides" element={<Resources />} />
    <Route path="/about" element={<About />} />
    <Route path="/contact" element={<Contact />} />
    <Route path="/privacy" element={<PrivacyPolicy />} />
    <Route path="/terms" element={<TermsOfService />} />
    <Route path="/security" element={<Security />} />
    <Route path="/link" element={<LinkRedirect />} />
    {/* Legacy .html redirects */}
    <Route path="/contact-us.html" element={<Navigate to="/contact" replace />} />
    <Route path="/contact-us" element={<Navigate to="/contact" replace />} />
    <Route path="/about-us.html" element={<Navigate to="/about" replace />} />
    <Route path="/about-us" element={<Navigate to="/about" replace />} />
    <Route path="/privacy-policy.html" element={<Navigate to="/privacy" replace />} />
    <Route path="/privacy-policy" element={<Navigate to="/privacy" replace />} />
    <Route path="/terms-of-service.html" element={<Navigate to="/terms" replace />} />
    <Route path="/terms-and-conditions.html" element={<Navigate to="/terms" replace />} />
    <Route path="/terms-and-conditions" element={<Navigate to="/terms" replace />} />
    <Route path="/index.html" element={<Navigate to="/" replace />} />
    <Route path="/home.html" element={<Navigate to="/" replace />} />
    <Route path="/solutions.html" element={<Navigate to="/solutions" replace />} />
    <Route path="/developers.html" element={<Navigate to="/developers" replace />} />
    <Route path="/emi-calculator.html" element={<Navigate to="/emi-calculator" replace />} />
    <Route path="/resources.html" element={<Navigate to="/resources" replace />} />
    <Route path="/blog.html" element={<Navigate to="/resources" replace />} />
    <Route path="/insurance.html" element={<Navigate to="/solutions/insurance" replace />} />
    <Route path="/lending.html" element={<Navigate to="/solutions/lending" replace />} />
    <Route path="/payments.html" element={<Navigate to="/solutions/payments" replace />} />
    {/* Legacy app paths — redirect to old app or homepage */}
    <Route path="/customer_check_eligibility/*" element={<LinkRedirect />} />
    <Route path="/cce/*" element={<LinkRedirect />} />
    <Route path="/link/*" element={<LinkRedirect />} />
    <Route path="/qr/*" element={<LinkRedirect />} />
    <Route path="/uat/customer_check_eligibility/*" element={<LinkRedirect />} />
    <Route path="/uat/cce/*" element={<LinkRedirect />} />
    <Route path="/uat/link" element={<LinkRedirect />} />
    <Route path="/uat/link/*" element={<LinkRedirect />} />
    <Route path="/uat/qr/*" element={<LinkRedirect />} />
    <Route path="/dev/customer_check_eligibility/*" element={<LinkRedirect />} />
    <Route path="/dev/cce/*" element={<LinkRedirect />} />
    <Route path="/dev/link" element={<LinkRedirect />} />
    <Route path="/dev/link/*" element={<LinkRedirect />} />
    <Route path="/dev/qr/*" element={<LinkRedirect />} />
    <Route path="/traveler" element={<Navigate to="/for-travelers" replace />} />
    <Route path="/travelers" element={<Navigate to="/for-travelers" replace />} />
    <Route path="/traveler.html" element={<Navigate to="/for-travelers" replace />} />
    <Route path="/dashboard" element={<Navigate to="/ops/login" replace />} />
    <Route path="/agent/*" element={<Navigate to="/" replace />} />
    <Route path="/customer/*" element={<Navigate to="/for-travelers" replace />} />
    <Route element={<><Outlet /><Sonner /></>}>
      <Route path="/for-travelers" element={<ForTravelers />} />
      <Route path="/ops" element={<OpsAuthProvider><WorkProviders><Outlet /></WorkProviders></OpsAuthProvider>}>
        <Route index element={<Navigate to="/ops/dashboard" replace />} />
        <Route path="setup" element={<Navigate to="/ops/login" replace />} />
        <Route path="login" element={<OpsLogin />} />
        <Route path="accept-invite" element={<OpsAcceptInvite />} />
        <Route element={<ProtectedOpsRoute><Outlet /></ProtectedOpsRoute>}>
          <Route path="dashboard" element={<OpsDashboard />} />
          <Route path="work" element={<OpsWork />} />
          <Route path="leads" element={<OpsLeads />} />
          <Route path="hello" element={<OpsHello />} />
          <Route path="hello/:reference" element={<OpsCallback />} />
          <Route path="leads/:id" element={<OpsLeadDetail />} />
          <Route path="team" element={<OpsTeamManagement />} />
        </Route>
      </Route>
    </Route>
    <Route path="*" element={<NotFound />} />
  </>
);

const App = () => (
  <BrowserRouter>
    <RouteTracker />
    <Suspense fallback={<LazyFallback />}>
      <Routes>{routeElements}</Routes>
    </Suspense>
  </BrowserRouter>
);

export default App;
