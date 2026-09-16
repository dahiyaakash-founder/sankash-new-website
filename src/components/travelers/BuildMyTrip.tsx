import TravelerBuildTripFlow from "@/components/travelers/TravelerBuildTripFlow";
import { trackTravelerPathClick } from "@/lib/analytics";

function scrollToTarget(id: string) {
  if (typeof document === "undefined") return;
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export default function BuildMyTrip() {
  return (
    <TravelerBuildTripFlow
      onGoToQuoteReview={() => {
        trackTravelerPathClick({ traveler_path: "review_quote", cta_location: "build_trip_flow" });
        scrollToTarget("quote-upload-section");
      }}
      onGoToEmi={() => {
        trackTravelerPathClick({ traveler_path: "check_emi", cta_location: "build_trip_flow" });
        scrollToTarget("emi-section");
      }}
    />
  );
}
