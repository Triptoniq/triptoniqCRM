import type { Metadata } from "next";
import { PolicyPage } from "@/components/PolicyPage";
import { PRIVACY } from "@/lib/policies";

export const metadata: Metadata = { title: "Privacy Policy — TripToniq" };

export default function PrivacyPage() {
  return <PolicyPage policy={PRIVACY} other={{ href: "/terms", label: "Terms of Booking" }} />;
}
